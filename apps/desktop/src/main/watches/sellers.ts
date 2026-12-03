// Rung 3: the same product at other sellers, where the watched page is gone or out of stock. A switch to another product,
// a used one or a wrong price would break the user's trust, so the watch moves by itself only on an equal GTIN
// under strict terms; anything less is asked, with every reason, and a "back in stock" watch never moves.

import type { ChatModel } from "@vunemi/agent-core";
import { checkNavigation, searchUrl } from "@vunemi/browser";
import { t, type MessageKey } from "@vunemi/i18n";
import { askSame } from "./ask.js";
import { currencyOf, sameDay } from "./check.js";
import { brandKey, foldName, gtinKey, labelledCodes, mpnKey, nameWords, sameGtin } from "./codes.js";
import { judgePrice } from "./conditions.js";
import { findPrices } from "./money.js";
import { cents } from "./place.js";
import { foldChars, isThreshold } from "./roles.js";
import { readPrice } from "./price.js";
import { mainOffer, sameProduct, type Offer, type PageData } from "./product.js";
import type { PageReader } from "./reader.js";
import { mainText } from "./reading.js";
import { priceEvent, priceText, readingText, shown } from "./say.js";
import { pageKey } from "./structured.js";
import type { Candidate, Found, Identity, PriceReading, Source, Watch, WatchEvent, Why } from "./types.js";

export interface SellerDeps {
  read: PageReader["read"];
  /** Null where there is none: a name alone then decides nothing. */
  model: ChatModel | null;
  /** Whether the model may be started now; asked before each call. */
  free(): boolean;
  blocked(host: string): boolean;
  now: number;
  signal: AbortSignal;
}

const MAX_RESULTS = 6;
const MAX_ASKED = 3; // model calls in one search
const WEEK_MS = 7 * 24 * 3_600_000;
const MAX_QUERY = 200;
const MAX_REFUSED = 200;
const BLOCK_CHARS = 1_200; // of the product's text, from its name on
const NONE: Found = { none: true };

type Priced = Watch & { spec: { kind: "price" } };
type Elsewhere = Offer & { url: string };

// ---- Addresses ----

// Second-level labels under a two-letter country code that are not a seller's own ("shop.co.uk", "shop.com.tr").
const SECOND_LEVEL = new Set("co com net org ac gov edu or ne go gob nic".split(" "));
// Hosts where each subdomain is another owner's shop.
const SHARED = ["myshopify.com", "github.io", "gitlab.io", "blogspot.com", "wixsite.com", "square.site", "netlify.app", "vercel.app", "pages.dev", "web.app", "firebaseapp.com", "herokuapp.com", "wordpress.com", "bigcartel.com", "webflow.io", "weebly.com", "tumblr.com", "appspot.com", "azurewebsites.net"];

/** The part of a host a seller owns, as the user sees it: "www2.hm.com" is "hm.com", "shop.co.uk" stays, as does "s1.myshopify.com". */
export function sellerOf(url: string): string {
  let host: string;
  try { host = new URL(url).hostname.toLowerCase().replace(/\.$/, "").replace(/^www\d*\./, ""); } catch { return ""; }
  if (/^[\d.]+$/.test(host) || host.includes(":")) return host;
  const labels = host.split(".");
  const shared = SHARED.find((s) => host.endsWith(`.${s}`));
  if (shared) return labels.slice(-(shared.split(".").length + 1)).join(".");
  const n = labels.length;
  const country = n >= 3 && (labels[n - 1] as string).length === 2 && SECOND_LEVEL.has(labels[n - 2] as string);
  return labels.slice(country ? -3 : -2).join(".");
}

const hostname = (url: string) => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; } };
const secure = (url: string) => { try { return new URL(url).protocol === "https:"; } catch { return false; } };

/** An advert, or the redirect it goes through: never a result. */
function isAdvert(url: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return true; }
  const host = u.hostname.toLowerCase();
  const under = (d: string) => host === d || host.endsWith(`.${d}`);
  return ["doubleclick.net", "googleadservices.com", "googlesyndication.com", "adservice.google.com"].some(under) ||
    (under("bing.com") && /^\/aclick/.test(u.pathname)) || (under("duckduckgo.com") && /^\/y\.js/.test(u.pathname));
}

/** A search result's own address: DuckDuckGo hands out its links through a redirect of its own. */
function unwrapped(href: string): string | null {
  let u: URL;
  try { u = new URL(href); } catch { return null; }
  if (sellerOf(u.href) === "duckduckgo.com" && /^\/l\/?$/.test(u.pathname)) {
    const to = u.searchParams.get("uddg");
    if (to === null) return null;
    try { u = new URL(to); } catch { return null; }
  }
  return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
}

const isRefused = (w: Watch, url: string) => w.refused.some((r) => r === url || (pageKey(r) !== undefined && pageKey(r) === pageKey(url)));
const addressOf = (w: Watch) => (w.spec.kind === "mail" ? "" : w.spec.url);

/** The results to open: other sellers' pages, one for each, those in the page's main part first, each part in the search's order. */
export function resultsOf(page: PageData, w: Watch, blocked: (host: string) => boolean): string[] {
  const search = new Set([sellerOf(searchUrl("x")), sellerOf(page.url)]);
  const taken = new Set([sellerOf(addressOf(w)), ...w.sources.map((s) => sellerOf(s.url))]);
  const out: string[] = [];
  for (const link of [...page.links.filter((l) => l.main), ...page.links.filter((l) => !l.main)]) {
    if (isAdvert(link.href)) continue;
    const url = unwrapped(link.href);
    if (url === null || isAdvert(url)) continue;
    // Only https is ever switched to; a host ending in a dot is one written to look like another.
    if (!secure(url) || hostname(url).endsWith(".")) continue;
    const seller = sellerOf(url);
    if (seller === "" || search.has(seller) || taken.has(seller)) continue;
    if (isRefused(w, url) || blocked(hostname(url)) || checkNavigation(url) !== null) continue;
    taken.add(seller);
    out.push(url);
    if (out.length >= MAX_RESULTS) break;
  }
  return out;
}

// ---- Looking ----

/** What is known of the product on another seller's page: where it was told among one shop's variants, and the shop's own code, mean nothing there. */
function abroad(identity: Identity): Identity {
  const { at: _at, told: _told, sku: _sku, ...rest } = identity;
  return rest;
}

/** What is searched for: the GTIN, else brand and manufacturer number, else the name. It goes to an outside search site. */
function queryOf(identity: Identity): string {
  if (gtinKey(identity.gtin) !== undefined) return (identity.gtin as string).trim();
  if (brandKey(identity.brand) !== undefined && mpnKey(identity.mpn) !== undefined) return shown(`${identity.brand} ${identity.mpn}`, MAX_QUERY);
  return shown(identity.name, MAX_QUERY);
}

/**
 * Other sellers of the watched product, once its page is gone or out of stock: one search, at most six results, each
 * judged by what its page states. The first result that is worth anything, in the search's order, is the answer; price
 * never chooses among them. `later`: the model was needed while it may not be started; the search is to be made again.
 */
export async function findSellers(w: Watch, d: SellerDeps): Promise<Found> {
  if (w.spec.kind !== "price" || !w.identity) return NONE;
  const identity = abroad(w.identity);
  const query = queryOf(identity);
  if (query === "") return NONE;
  // A wall or anything else that is not a reading ends the try for the day.
  const search = await d.read(searchUrl(query), d.signal);
  if (d.signal.aborted || "unread" in search) return NONE;
  const asks = { left: MAX_ASKED };
  for (const url of resultsOf(search.page, w, d.blocked)) {
    const r = await d.read(url, d.signal);
    if (d.signal.aborted) return NONE;
    if ("unread" in r) continue;
    const found = await judged(w as Priced, identity, url, r.page, d, asks);
    if (d.signal.aborted) return NONE;
    if (found) return found;
  }
  return NONE;
}

/**
 * The product as one result's page states it: the watch's by its codes or name, else the page's own, under whatever name
 * that seller gives it (sameness is judged after); among variants, only the one with the watch's GTIN.
 */
function productOf(page: PageData, identity: Identity, url: string): Offer | null {
  const gtin = gtinKey(identity.gtin);
  const main = mainOffer(page, identity, url) ?? mainOffer(page, undefined, url);
  if (!main) return null;
  if (!("variants" in main)) {
    // A page whose text labels only other codes is of another product, whatever its structured data leaves out.
    const labelled = labelledCodes(page.whole).map(gtinKey);
    return gtin !== undefined && labelled.length > 0 && !labelled.includes(gtin) && gtinKey(main.identity.gtin) !== gtin ? null : main;
  }
  const same = gtin === undefined ? [] : main.variants.filter((v) => gtinKey(v.identity.gtin) === gtin);
  return same.length === 1 ? (same[0] as Offer) : null;
}

/** More than one GTIN for it on the page: which one it is, the user says. */
function twoCodes(page: PageData, identity: Identity, offer: Offer): boolean {
  const all = [identity.gtin, offer.identity.gtin, ...labelledCodes(page.whole)].map(gtinKey).filter((g) => g !== undefined);
  return new Set(all).size > 1;
}

/** A brand on one side that the other's brand, or else its name, does not hold. */
function brandsClash(a: Identity, b: Identity): boolean {
  const clash = (x: Identity, y: Identity) => {
    const own = brandKey(x.brand);
    if (own === undefined) return false;
    const other = brandKey(y.brand);
    return other !== undefined ? !own.includes(other) && !other.includes(own) : !foldName(y.name).includes(own);
  };
  return clash(a, b) || clash(b, a);
}

/** Names with no word in common are of two things, whatever a code says; where one has no words there is nothing to tell. */
function shareNoWord(a: string, b: string): boolean {
  const [x, y] = [nameWords(a), nameWords(b)];
  return x.length > 0 && y.length > 0 && !x.some((w) => y.includes(w));
}

const AROUND = "(?<![\\p{L}\\p{N}])";
const AFTER = "(?![\\p{L}\\p{N}])";
// What says a product is not new, in the 11 languages; plain "used" (and its likes) only in a name, where it is not "used for".
const NOT_NEW = "refurb\\p{L}*|renewed|reconditioned|open[- ]box|pre[- ]?owned|second[- ]hand|ex[- ]display|b[- ]ware|generalüberholt\\p{L}*|gebraucht\\p{L}*|reconditionn\\p{L}*|d['’]occasion|reacondicionad[oa]s?|seminuev[oa]s?|ricondizionat[oa]|recondicionad[oa]s?|seminov[oa]s?|ikinci el|yenilenmiş|б/у|восстановленн\\p{L}*|подержанн\\p{L}*|уценённ\\p{L}*";
const ASIAN = "中古|整備済|リファービッシュ|중고|리퍼|二手|翻新|官翻";
// Plain "used" and its likes, only where they stand as a condition: "(Used)", "Used -", "- used", "Condition: used".
const PLAIN = "used|usad[oa]|usat[oa]|occasion|kullanılmış|gebraucht";
const CONDITION = "condition|zustand|état|estado|condizione|condição|durum|состояние|状態|상태|成色";
const AS_CONDITION = `(?:^|[(\\[,;|/–—-])\\s*(?:${PLAIN})\\s*(?:$|[)\\],;|/:–—-])|${AROUND}(?:${CONDITION})\\s*[:：-]\\s*(?:${PLAIN}|grade [abc])${AFTER}`;
// "Used in good condition", "usato in buone condizioni": used, with the state it is in.
const STATE = "condition|shape|state|order|zustand|[ée]tat|estado|condizion[ei]|condi[çc][ãa]o|condi[çc][õo]es|stato|durumda";
const USED_IN = `${AROUND}(?:${PLAIN})\\s+(?:in|en|em|im)\\s+(?:\\p{L}+\\s+){0,3}(?:${STATE})${AFTER}`;
const USED_TEXT = new RegExp(`${AROUND}(?:${NOT_NEW})${AFTER}|${ASIAN}|${AS_CONDITION}|${USED_IN}`, "imu");
// A name is short and about the product: there "used" counts unless it is "used for" (to, in, with, by), and a grade alone does.
const NOT_CONDITION = "for|to|in|with|by|für|zum|zur|mit|von|pour|avec|par|dans|para|con|por|en|per|da|com|em|için|ile|для|с|в";
const USED_NAME = new RegExp(`${AROUND}(?:${NOT_NEW}|grade [abc])${AFTER}|${ASIAN}|${AROUND}(?:${PLAIN})${AFTER}(?!\\s+(?:${NOT_CONDITION})${AFTER})|${AS_CONDITION}|${USED_IN}`, "imu");

/** The product's own text: from the first line with its name or GTIN on; none where neither is to be found. */
function blockOf(page: PageData, offer: Offer): string {
  const text = mainText(page);
  const name = foldName(offer.identity.name);
  const gtin = offer.identity.gtin;
  let i = 0;
  for (const line of text.split("\n")) {
    if ((name !== "" && foldName(line).includes(name)) || (gtin !== undefined && line.includes(gtin))) return text.slice(i, i + BLOCK_CHARS);
    i += line.length + 1;
  }
  return "";
}

/** Whether the offer's name or description, the product's, or its own text says it is not new, whatever its condition says. */
function saysUsed(page: PageData, offer: Offer, block: string): boolean {
  return USED_NAME.test(offer.identity.name) || descriptionsOf(page, offer).some((d) => USED_NAME.test(d)) || USED_TEXT.test(block);
}

/**
 * A price near the product in another currency: the page may sell it in that one, whatever its structured data says.
 * Only an amount whose own words right before it make it the order a free delivery takes ("Free EU delivery over €50",
 * "shipping from $20") is not the product's; a delivery word further back ("Delivery 2 days · €599,00") is not.
 */
function otherCurrency(block: string, offer: Offer): boolean {
  return block.split("\n").some((line) => findPrices(line).some((s, i, all) =>
    s.price !== "doubt" && s.price.currency !== "" && s.price.currency !== offer.currency && !isThreshold(clean(line.slice(i > 0 ? all[i - 1]!.end : 0, s.start)))));
}
const clean = (s: string) => foldChars(s).replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

const MAX_LD = 2_000_000; // characters of structured data looked through
const MAX_NODES = 20_000;
const MAX_DESCRIPTION = 5_000;
const GTIN_KEYS = ["gtin", "gtin8", "gtin12", "gtin13", "gtin14", "ean", "upc"];
type Node = Record<string, unknown>;
const isNode = (x: unknown): x is Node => typeof x === "object" && x !== null && !Array.isArray(x);
const many = (x: unknown): unknown[] => (Array.isArray(x) ? x : x === undefined || x === null ? [] : [x]);
const typed = (n: Node, re: RegExp) => many(n["@type"]).some((t) => typeof t === "string" && re.test(t.replace(/^.*[/:]/, "")));

/** The descriptions the page's structured data gives this product and its offers; another product's say nothing of it. */
function descriptionsOf(page: PageData, offer: Offer): string[] {
  const name = foldName(offer.identity.name);
  const gtin = gtinKey(offer.identity.gtin);
  const out: string[] = [];
  let left = MAX_LD;
  let nodes = MAX_NODES;
  const text = (x: unknown) => many(x).filter((d): d is string => typeof d === "string").map((d) => d.slice(0, MAX_DESCRIPTION));
  const isOurs = (n: Node) => (gtin !== undefined && GTIN_KEYS.some((k) => many(n[k]).some((v) => gtinKey(String(v)) === gtin))) || (name !== "" && many(n["name"]).some((v) => foldName(v) === name));
  const walk = (x: unknown, depth: number): void => {
    if (depth > 40 || --nodes < 0) return;
    if (Array.isArray(x)) { for (const y of x) walk(y, depth + 1); return; }
    if (!isNode(x)) return;
    if (typed(x, /^(?:Product|ProductModel|IndividualProduct)$/i) && isOurs(x)) {
      out.push(...text(x["description"]));
      for (const o of many(x["offers"])) if (isNode(o)) out.push(...text(o["description"]));
    }
    for (const v of Object.values(x)) if (typeof v === "object") walk(v, depth + 1);
  };
  for (const block of page.ld) {
    if (typeof block !== "string" || (left -= block.length) < 0) break;
    try { walk(JSON.parse(block), 0); } catch { /* not JSON: nothing said */ }
  }
  return out;
}

async function judged(w: Priced, identity: Identity, url: string, page: PageData, d: SellerDeps, asks: { left: number }): Promise<Found | null> {
  const at = page.url || url;
  // Where the page ended up counts: not the watch's own seller, nor one it left, nor what the user said no to.
  const seller = sellerOf(at);
  if (seller === "" || seller === sellerOf(w.spec.url) || w.sources.some((s) => sellerOf(s.url) === seller)) return null;
  if (isRefused(w, at) || isRefused(w, url) || d.blocked(hostname(at)) || checkNavigation(at) !== null || !secure(at)) return null;
  const offer = productOf(page, identity, at);
  if (!offer || offer.price === null || offer.price <= 0 || offer.stock !== "in" || !offer.currency || offer.currency !== currencyOf(w)) return null;
  const same = sameProduct(identity, offer.identity);
  if (same === "no") return null;
  const back = w.spec.condition.when === "back";
  const why: Why[] = [];
  let differs = "";
  const unlike = brandsClash(identity, offer.identity) || shareNoWord(identity.name, offer.identity.name);
  if (sameGtin(identity, offer.identity)) {
    // A code another product was given by mistake, or a bundle under it: the names and brands tell, with no model.
    if (unlike) why.push("differs");
  } else {
    const byName = same === "name";
    if (back || (byName && unlike)) return null;
    if (unlike) why.push("differs");
    // One manufacturer number may cover several colours, and a name proves nothing: without an equal GTIN it is always
    // the user's choice (R54). The model only rules out what is plainly another product, and says what differs.
    const model = !unlike && asks.left > 0 ? d.model : null;
    if (model) {
      if (!d.free()) return { later: true };
      asks.left--;
      const asked = await askSame({ model, signal: d.signal }, identity, offer.identity);
      if (d.signal.aborted || asked.same === "different") return null;
      why.push(byName ? "name" : "mpn");
      differs = asked.differs;
    } else if (byName) return null;
    else why.push("mpn");
  }
  const block = blockOf(page, offer);
  // Its page shows prices in another currency than it states: which one it is sold in, the user says.
  if (!why.includes("differs") && otherCurrency(block, offer)) why.push("differs");
  if (twoCodes(page, identity, offer)) why.push("codes");
  if (offer.condition === "used" || saysUsed(page, offer, block)) why.push("used");
  else if (offer.condition === "unstated") why.push("unstated");
  const known = w.known && w.known.currency === offer.currency ? cents(w.known.price) : undefined;
  if (known === undefined || cents(offer.price) * 2 < known) why.push("cheap");
  else if (cents(offer.price) * 2 > known * 3) why.push("dear");
  if (w.switchedAt !== undefined && d.now - w.switchedAt < WEEK_MS) why.push("recent");
  const found: Elsewhere = { ...offer, identity: withoutPlace(offer.identity), url: at };
  // It waits for its own page: an exact match elsewhere is only told.
  if (back) return why.every((r) => r === "recent") ? { report: found } : null;
  if (why.length === 0) return { switch: found };
  return {
    candidate: {
      url: at, name: shown(offer.identity.name), price: offer.price, currency: offer.currency, why,
      ...(differs !== "" && { differs: shown(differs) }), identity: found.identity,
    },
  };
}

function withoutPlace(identity: Identity): Identity {
  const { at: _at, told: _told, ...rest } = identity;
  return rest;
}

// ---- Moving ----

/** The report of a switch it made by itself: both sellers, both prices. */
export function switchEvent(w: Watch, to: Elsewhere, now: number): WatchEvent {
  const from = sellerOf(addressOf(w));
  const seller = sellerOf(to.url);
  const price = priceText(to.price ?? 0, to.currency ?? "");
  const was = w.known ? priceText(w.known.price, w.known.currency) : "";
  const text = was === "" ? t("watches.event.switchBare", { seller, now: price, from }) : t("watches.event.switch", { seller, now: price, from, was });
  return { at: now, kind: "switch", text, ...(was !== "" && { was }), now: readingText(readingOf(to)), url: to.url };
}

/** A candidate's reasons; one written before they were a list is one. */
export const reasonsOf = (c: Candidate): Why[] => (Array.isArray(c.why) ? c.why : [c.why as unknown as Why]);

/** Every reason, in the user's words, and what the model said differs. */
export function reasonsText(c: Candidate): string {
  const all = reasonsOf(c).map((r) => t(`watches.event.why.${r}` satisfies MessageKey));
  if (c.differs) all.push(t("watches.event.modelDiffers", { differs: shown(c.differs) }));
  return all.join(" ");
}

/** The question a candidate puts to the user. */
export function candidateEvent(c: Candidate, now: number): WatchEvent {
  const price = priceText(c.price, c.currency);
  return { at: now, kind: "candidate", text: t("watches.event.candidate", { seller: sellerOf(c.url), now: price, why: reasonsText(c) }), now: price, url: c.url };
}

const readingOf = (o: Offer): PriceReading => ({ price: o.price, currency: o.currency ?? "", stock: o.stock });

/** Whatever was learnt of the old page's text and doubts is no use on another seller's page. */
function fresh(w: Watch): void {
  for (const k of ["place", "rung2", "rung2Missed", "moved", "toldDoubt", "toldGone", "doubtful", "unjudged", "rung3Owed"] as const) delete w[k];
  w.outStreak = 0;
}

/** The watch moves to another seller; where it was is kept, to undo the move and to be looked at once a day. */
export function applySwitch(w: Watch, to: Elsewhere, now: number): void {
  if (w.spec.kind !== "price") return;
  const was: Source = {
    url: w.spec.url, seller: sellerOf(w.spec.url), identity: w.identity ?? { name: "" }, checkedAt: now,
    ...(w.last && { last: w.last }), ...(w.known && { known: w.known }), ...(w.lastReported && { lastReported: w.lastReported }),
    ...(w.met !== undefined && { met: w.met }), ...(w.toldGone && { toldGone: true }),
  };
  w.sources = [...w.sources.filter((s) => s.url !== to.url && s.url !== was.url), was];
  const reading = readingOf(to);
  w.spec = { ...w.spec, url: to.url };
  w.identity = { ...withoutPlace(to.identity), ...(to.currency && { currency: to.currency }) };
  w.last = reading;
  // The condition goes on from here: the switch tells this price.
  w.lastReported = reading;
  if (reading.price !== null) w.known = { price: reading.price, currency: reading.currency };
  else delete w.known;
  w.met = judgePrice(w.spec.condition, reading, {}).met;
  w.switchedAt = now;
  w.switchedTo = to.url;
  delete w.candidate;
  fresh(w);
}

/**
 * Back to the seller it moved away from, the latest time; the other is not offered again. What is restored is that
 * seller as its daily looks last left it, not as it was at the switch. The event for the caller to write and tell, or
 * null where there is nothing to undo.
 */
export function undoSwitch(w: Watch, now: number): WatchEvent | null {
  const back = w.sources.at(-1);
  if (w.spec.kind !== "price" || !back || w.switchedTo === undefined || w.switchedTo !== w.spec.url) return null;
  const other = w.spec.url;
  w.sources = w.sources.slice(0, -1);
  w.spec = { ...w.spec, url: back.url };
  w.identity = back.identity;
  const restore = <K extends "last" | "known" | "lastReported" | "met">(k: K) => { if (back[k] === undefined) delete w[k]; else w[k] = back[k] as Watch[K]; };
  for (const k of ["last", "known", "lastReported", "met"] as const) restore(k);
  w.refused = withRefused(w, other);
  delete w.switchedTo;
  fresh(w);
  // That its page was gone was told: it is not told again.
  if (back.toldGone) w.toldGone = true;
  return { at: now, kind: "undo", text: t("watches.event.undo", { seller: sellerOf(back.url), other: sellerOf(other) }), url: back.url };
}

const withRefused = (w: Watch, url: string) => [...w.refused.filter((u) => u !== url), url].slice(-MAX_REFUSED);

/**
 * "Watch this one": the candidate the user saw becomes the watched page, the week's limit aside; its reasons stay in
 * what is told. The event for the caller to write and tell, or null where it is not the one waiting.
 */
export function acceptCandidate(w: Watch, url: string, now: number): WatchEvent | null {
  const c = w.candidate;
  if (w.spec.kind !== "price" || !c || c.url !== url) return null;
  const reasons = reasonsOf(c);
  // A condition that is not among its reasons was stated new.
  const condition: Offer["condition"] = reasons.includes("used") ? "used" : reasons.includes("unstated") ? "unstated" : "new";
  const to: Elsewhere = { identity: c.identity ?? { name: c.name }, price: c.price, currency: c.currency, stock: "in", condition, source: "ld", url: c.url };
  const from = sellerOf(w.spec.url);
  const price = priceText(c.price, c.currency);
  const was = w.known ? priceText(w.known.price, w.known.currency) : "";
  const why = reasonsText(c);
  applySwitch(w, to, now);
  return { at: now, kind: "switch", text: t("watches.event.chosen", { seller: sellerOf(c.url), now: price, from, why }), ...(was !== "" && { was }), now: price, url: c.url };
}

/** "No": the candidate goes, and its address is never offered again. False where it is not the one waiting. */
export function refuseCandidate(w: Watch, url: string): boolean {
  const c = w.candidate;
  if (!c || c.url !== url) return false;
  delete w.candidate;
  w.refused = withRefused(w, url);
  return true;
}

// ---- Where it was before ----

/** What a look at a seller the watch moved away from came to: its source's new state, and a report where it meets the condition. */
export interface SourceLook { source: Partial<Source>; event?: WatchEvent }

/**
 * An earlier seller, once a local day: told when it meets the watch's condition there, as the watch itself would be, so
 * one value is told once. It is never moved back to by itself. Null where it is not due, or the look was stopped.
 */
export async function lookAtSource(w: Watch, s: Source, d: Pick<SellerDeps, "read" | "blocked" | "now" | "signal">): Promise<SourceLook | null> {
  if (w.spec.kind !== "price" || sameDay(s.checkedAt, d.now)) return null;
  const checked: SourceLook = { source: { checkedAt: d.now } };
  if (d.blocked(hostname(s.url))) return checked;
  const r = await d.read(s.url, d.signal);
  if (d.signal.aborted) return null;
  if ("unread" in r) return checked;
  const result = readPrice(r.page, { identity: s.identity, last: s.last, known: s.known, home: s.url, stockOnly: w.spec.condition.when === "back" });
  if ("doubt" in result) return checked;
  const { reading } = result;
  const verdict = judgePrice(w.spec.condition, reading, { last: s.last, lastReported: s.lastReported, met: s.met });
  const source: Partial<Source> = {
    checkedAt: d.now, last: reading, met: verdict.met,
    ...(reading.price !== null && { known: { price: reading.price, currency: reading.currency } }),
    ...((verdict.report || verdict.baseline || !s.lastReported) && { lastReported: reading }),
  };
  if (!verdict.report) return { source };
  const told = priceEvent({ ...w, spec: { ...w.spec, url: s.url }, lastReported: s.lastReported }, w.spec.condition, reading, d.now);
  return { source, event: { ...told, text: t("watches.event.earlier", { seller: s.seller || sellerOf(s.url), text: told.text }), url: s.url } };
}
