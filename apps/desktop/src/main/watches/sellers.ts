// Rung 3: the same product at other sellers, where the watched page is gone or out of stock. A switch to another product,
// a used one or a wrong price would break the user's trust, so the watch moves by itself only on an exact product code
// under strict terms; anything less is asked, and a "back in stock" watch never moves.

import type { ChatModel } from "@vunemi/agent-core";
import { checkNavigation, searchUrl } from "@vunemi/browser";
import { t, type MessageKey } from "@vunemi/i18n";
import { askSame } from "./ask.js";
import { sameDay } from "./check.js";
import { brandKey, gtinKey, labelledCodes, mpnKey, sameGtin } from "./codes.js";
import { judgePrice } from "./conditions.js";
import { cents } from "./place.js";
import { readPrice } from "./price.js";
import { mainOffer, sameProduct, type Offer, type PageData } from "./product.js";
import type { PageReader } from "./reader.js";
import { priceEvent, priceText, readingText, shown } from "./say.js";
import { pageKey } from "./structured.js";
import type { Candidate, Found, Identity, PriceReading, Source, Watch, WatchEvent } from "./types.js";

export interface SellerDeps {
  read: PageReader["read"];
  /** Null where there is none, or it may not be started now: a name alone then decides nothing. */
  model: ChatModel | null;
  blocked(host: string): boolean;
  now: number;
  signal: AbortSignal;
}

const MAX_RESULTS = 6;
const WEEK_MS = 7 * 24 * 3_600_000;
const MAX_QUERY = 200;
const MAX_REFUSED = 200;
const NONE: Found = { none: true };

type Priced = Watch & { spec: { kind: "price" } };
type Elsewhere = Offer & { url: string };

// ---- Addresses ----

/**
 * The part of a host a seller owns, without a list of public suffixes: the last two labels, three where the second to
 * last is a short one such as "co" or "com" ("shop.co.uk"). Also the seller's name, as the user sees it.
 */
export function sellerOf(url: string): string {
  let host: string;
  try { host = new URL(url).hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, ""); } catch { return ""; }
  if (/^[\d.]+$/.test(host) || host.includes(":")) return host;
  const labels = host.split(".");
  if (labels.length <= 2) return host;
  return labels.slice((labels[labels.length - 2] as string).length <= 3 ? -3 : -2).join(".");
}

const hostname = (url: string) => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; } };
const secure = (url: string) => { try { return new URL(url).protocol === "https:"; } catch { return false; } };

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

/** The results to open: other sellers' pages, one for each, in the order the search gave them. */
export function resultsOf(page: PageData, w: Watch, blocked: (host: string) => boolean): string[] {
  const search = new Set([sellerOf(searchUrl("x")), sellerOf(page.url)]);
  const taken = new Set([sellerOf(addressOf(w)), ...w.sources.map((s) => sellerOf(s.url))]);
  const out: string[] = [];
  for (const link of page.links) {
    const url = unwrapped(link.href);
    if (url === null) continue;
    const seller = sellerOf(url);
    if (seller === "" || search.has(seller) || taken.has(seller)) continue;
    if (isRefused(w, url) || blocked(hostname(url)) || checkNavigation(url) !== null) continue;
    taken.add(seller);
    out.push(url);
    if (out.length >= MAX_RESULTS) break;
  }
  return out;
}

const addressOf = (w: Watch) => (w.spec.kind === "mail" ? "" : w.spec.url);

// ---- Looking ----

/** What is known of the product on another seller's page: where it was told among one shop's variants, and the shop's own code, mean nothing there. */
function abroad(identity: Identity): Identity {
  const { at: _at, told: _told, sku: _sku, ...rest } = identity;
  return rest;
}

/** What is searched for: the GTIN, else brand and manufacturer number, else the name. It goes to an outside search site. */
function queryOf(identity: Identity): string {
  const gtin = gtinKey(identity.gtin);
  if (gtin !== undefined) return (identity.gtin as string).trim();
  if (brandKey(identity.brand) !== undefined && mpnKey(identity.mpn) !== undefined) return shown(`${identity.brand} ${identity.mpn}`, MAX_QUERY);
  return shown(identity.name, MAX_QUERY);
}

const currencyOf = (w: Watch) => w.known?.currency || w.identity?.currency || w.last?.currency || "";

/**
 * Other sellers of the watched product, once its page is gone or out of stock: one search, at most six results, each
 * judged by what its page states. The first result that is worth anything, in the search's order, is the answer; price
 * never chooses among them.
 */
export async function findSellers(w: Watch, d: SellerDeps): Promise<Found> {
  if (w.spec.kind !== "price" || !w.identity) return NONE;
  const identity = abroad(w.identity);
  const query = queryOf(identity);
  if (query === "") return NONE;
  // A wall or anything else that is not a reading ends the try for the day.
  const search = await d.read(searchUrl(query), d.signal);
  if (d.signal.aborted || "unread" in search) return NONE;
  for (const url of resultsOf(search.page, w, d.blocked)) {
    const r = await d.read(url, d.signal);
    if (d.signal.aborted) return NONE;
    if ("unread" in r) continue;
    const found = await judged(w as Priced, identity, url, r.page, d);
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

async function judged(w: Priced, identity: Identity, url: string, page: PageData, d: SellerDeps): Promise<Found | null> {
  const at = page.url || url;
  // Where the page ended up counts: not the watch's own seller, nor one it left, nor what the user said no to.
  const seller = sellerOf(at);
  if (seller === "" || seller === sellerOf(w.spec.url) || w.sources.some((s) => sellerOf(s.url) === seller)) return null;
  if (isRefused(w, at) || isRefused(w, url) || d.blocked(hostname(at)) || checkNavigation(at) !== null || !secure(at)) return null;
  const offer = productOf(page, identity, at);
  if (!offer || offer.price === null || offer.price <= 0 || offer.stock !== "in" || !offer.currency || offer.currency !== currencyOf(w)) return null;
  const same = sameProduct(identity, offer.identity);
  if (same === "no") return null;
  let why: Candidate["why"] | undefined;
  let differs = "";
  if (!sameGtin(identity, offer.identity)) {
    // One manufacturer number may cover several colours, and a name proves nothing: the model is asked what differs.
    if (same === "name" && !d.model) return null;
    const asked = d.model ? await askSame({ model: d.model, signal: d.signal }, identity, offer.identity) : { same: "unsure" as const, differs: "" };
    if (d.signal.aborted || asked.same === "different") return null;
    if (same === "name" || asked.same !== "same") { why = "name"; differs = asked.differs; }
  }
  const known = w.known && w.known.currency === offer.currency ? w.known.price : undefined;
  why ??= twoCodes(page, identity, offer) ? "codes"
    : offer.condition === "used" ? "used"
      : offer.condition === "unstated" ? "unstated"
        : known === undefined || cents(offer.price) * 2 < cents(known) ? "cheap"
          : w.switchedAt !== undefined && d.now - w.switchedAt < WEEK_MS ? "recent"
            : undefined;
  const found: Elsewhere = { ...offer, identity: withoutPlace(offer.identity), url: at };
  // It waits for its own page: an exact match elsewhere is only told.
  if (w.spec.condition.when === "back") return why === undefined || why === "recent" ? { report: found } : null;
  if (why === undefined) return { switch: found };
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

/** The question a candidate puts to the user. */
export function candidateEvent(c: Candidate, now: number): WatchEvent {
  const why = t(`watches.event.why.${c.why}` satisfies MessageKey);
  const differs = c.differs ? ` ${t("watches.event.why.differs", { differs: shown(c.differs) })}` : "";
  const price = priceText(c.price, c.currency);
  return { at: now, kind: "candidate", text: t("watches.event.candidate", { seller: sellerOf(c.url), now: price, why: `${why}${differs}` }), now: price, url: c.url };
}

const readingOf = (o: Offer): PriceReading => ({ price: o.price, currency: o.currency ?? "", stock: o.stock });

/** Whatever was learnt of the old page's text and doubts is no use on another seller's page. */
function fresh(w: Watch): void {
  for (const k of ["place", "rung2", "rung2Missed", "moved", "toldDoubt", "toldGone", "doubtful", "unjudged"] as const) delete w[k];
  w.outStreak = 0;
}

/** The watch moves to another seller; where it was is kept, to undo the move and to be looked at once a day. */
export function applySwitch(w: Watch, to: Elsewhere, now: number): void {
  if (w.spec.kind !== "price") return;
  const was: Source = {
    url: w.spec.url, seller: sellerOf(w.spec.url), identity: w.identity ?? { name: "" }, checkedAt: now,
    ...(w.last && { last: w.last }), ...(w.known && { known: w.known }), ...(w.lastReported && { lastReported: w.lastReported }), ...(w.met !== undefined && { met: w.met }),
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

/** Back to the seller it moved away from, the latest time; the other is not offered again. The event, or null where there is nothing to undo. */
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
  const event: WatchEvent = { at: now, kind: "undo", text: t("watches.event.undo", { seller: sellerOf(back.url), other: sellerOf(other) }), url: back.url };
  w.events.push(event);
  return event;
}

const withRefused = (w: Watch, url: string) => [...w.refused.filter((u) => u !== url), url].slice(-MAX_REFUSED);

/** "Watch this one": the candidate the user saw becomes the watched page, the week's limit aside. Null where it is not the one waiting. */
export function acceptCandidate(w: Watch, url: string, now: number): WatchEvent | null {
  const c = w.candidate;
  if (w.spec.kind !== "price" || !c || c.url !== url) return null;
  const condition: Offer["condition"] = c.why === "used" ? "used" : c.why === "unstated" ? "unstated" : "new";
  const to: Elsewhere = { identity: c.identity ?? { name: c.name }, price: c.price, currency: c.currency, stock: "in", condition, source: "ld", url: c.url };
  const from = sellerOf(w.spec.url);
  const price = priceText(c.price, c.currency);
  const was = w.known ? priceText(w.known.price, w.known.currency) : "";
  applySwitch(w, to, now);
  const event: WatchEvent = { at: now, kind: "switch", text: t("watches.event.chosen", { seller: sellerOf(c.url), now: price, from }), ...(was !== "" && { was }), now: price, url: c.url };
  w.events.push(event);
  return event;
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
export async function lookAtSource(w: Watch, s: Source, d: Omit<SellerDeps, "model">): Promise<SourceLook | null> {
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
