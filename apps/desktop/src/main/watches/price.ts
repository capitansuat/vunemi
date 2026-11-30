// Rung 1: the watched product's price, in code. What the page states of it, else the number at the saved place in its
// text. A silent wrong number is the worst outcome, so whatever is not plain is doubt and goes to the model.

import { foldName, gtinKey, labelledCode, mpnKey, sameGtin, sameName, sameSku } from "./codes.js";
import { findPrices, parsePrice, type Price } from "./money.js";
import { mainOffer, offers } from "./product.js";
import { mainText } from "./reading.js";
import { pageKey, readPage, type Offer, type PageData } from "./structured.js";
import type { Identity, PriceReading, Watch } from "./types.js";

export type Doubt = "none" | "identity" | "currency" | "move" | "two";
export type PriceResult = { reading: PriceReading; identity: Identity } | { doubt: Doubt };

const MOVE_TENTHS = 4; // 40%
const cents = (n: number) => Math.round(n * 100);

/** `home`: the watch's address, where its identity was read (a sku means nothing elsewhere). Without an identity it is the first reading. */
export function readPrice(original: PageData, w: Pick<Watch, "identity" | "place" | "last" | "known"> & { home?: string }): PriceResult {
  const before = w.known ?? (w.last && w.last.price !== null ? { price: w.last.price, currency: w.last.currency } : undefined);
  const known = w.identity?.currency || before?.currency || w.last?.currency || undefined;
  const lent = known !== undefined && sameHost(w.home, original.url) ? known : undefined;
  const page = lent === undefined ? original : withCurrency(original, lent);

  const settle = (price: Price, stock: Offer["stock"], identity: Identity): PriceResult => {
    if (known !== undefined && price.currency !== known) return { doubt: "currency" };
    if (price.amount <= 0) return { doubt: "move" };
    if (before && before.price > 0) {
      if (before.currency && before.currency !== price.currency) return { doubt: "currency" };
      const [now, then] = [cents(price.amount), cents(before.price)];
      if (Math.abs(now - then) * 10 >= then * MOVE_TENTHS) return { doubt: "move" };
    }
    return { reading: { price: price.amount, currency: price.currency, stock }, identity: { ...identity, currency: price.currency } };
  };

  const all = offers(page);
  const { reads, nested } = readPage(page);
  const main = mainOffer(page, w.identity, w.home);
  const offer = main && !("variants" in main) ? main : onlyTag(page, all, w);
  if (!offer) {
    if (all.length > 0 && (!nested || !w.identity)) return { doubt: "identity" };
    const id = w.identity;
    // Nothing stated of the page's own product. A variant that only its address or its stated codes tell from the others is not told by text.
    if (!id) return { doubt: w.place ? "identity" : "none" };
    if (id.at !== undefined || id.told !== undefined || !onPage(id, page)) return { doubt: "identity" };
    const found = priceAt(page, w.place, id, lent);
    return typeof found === "string" ? { doubt: found } : settle(found, "unknown", id);
  }

  const identity = keep(w.identity, offer, page, all.length === 1);
  const variants = reads.some((r) => r.variant || r.group);
  const tags = tagPrices(page, gtinKey(identity.gtin), variants, all.length === 1);
  const stock = offer.stock === "unknown" && offer.source === "ld" ? tagStock(page, gtinKey(identity.gtin), variants, all.length === 1) : offer.stock;
  // The text of a page with variants may show another one's price.
  const placed = () => (variants ? "none" : priceAt(page, w.place, identity, lent));
  const price = offer.price === null ? null : { amount: offer.price, currency: offer.currency ?? "" };

  if (stock === "out") {
    const settled = price && !tags.some((t) => differ(t.price, price)) ? settle(price, "out", identity) : undefined;
    return settled && "reading" in settled ? settled : { reading: { price: null, currency: known ?? offer.currency ?? "", stock: "out" }, identity };
  }
  if (price) {
    if (tags.some((t) => differ(t.price, price))) return { doubt: "two" };
    if (offer.source !== "ld" && differ(placed(), price)) return { doubt: "two" };
    return settle(price, stock, identity);
  }
  // No one price. Everything the page states of it must agree, before anything else is asked.
  const stated = [...(offer.source === "ld" ? ldPrices(page, offer.identity) : []), ...tags.map((t) => t.price)];
  const place = placed();
  if (place === "two" || stated.some((x) => stated.some((y) => differ(x, y)) || differ(x, place))) return { doubt: "two" };
  if (stated.includes("unclear")) return { doubt: "none" };
  const tag = tags.find((t) => t.its && typeof t.price !== "string" && t.price.currency !== "" && (offer.currency === null || t.price.currency === offer.currency))?.price;
  const found = typeof place !== "string" ? place : tag;
  return found === undefined || typeof found === "string" ? { doubt: "none" } : settle(found, stock, identity);
}

const hostOf = (url: unknown) => { try { return new URL(String(url)).hostname.replace(/^www\./, ""); } catch { return undefined; } };
const sameHost = (a: unknown, b: unknown) => hostOf(a) !== undefined && hostOf(a) === hostOf(b);

/** Two prices that are not one; a word in the place of either is no price. */
function differ(a: Price | string, b: Price | string): boolean {
  if (typeof a === "string" || typeof b === "string") return false;
  return cents(a.amount) !== cents(b.amount) || (a.currency !== "" && b.currency !== "" && a.currency !== b.currency);
}

/** What was known of it stays; a later reading only adds what was not known. */
function keep(stored: Identity | undefined, offer: Offer, page: PageData, single: boolean): Identity {
  const id: Identity = { ...offer.identity };
  if (stored) {
    for (const [k, v] of Object.entries(stored)) if (v !== undefined && v !== "") Object.assign(id, { [k]: v });
    if (!stored.currency) delete id.currency; // set by the price that is accepted
    return id;
  }
  if (offer.source !== "ld" && id.name === tidy(page.title)) id.name = nameOf(page) || id.name;
  const labelled = single ? labelledCode(page.whole) : null;
  if (labelled !== null && gtinKey(id.gtin) === undefined) id.gtin = labelled;
  return id;
}

/** The page's one tag, where it is all that is stated: the title it is named after changes with the price, so the page's words say whose it is. */
function onlyTag(page: PageData, all: Offer[], w: { identity?: Identity; home?: string }): Offer | null {
  const [tag, ...others] = all;
  const id = w.identity;
  if (!tag || others.length > 0 || tag.source === "ld" || !id || id.at !== undefined || id.told !== undefined) return null;
  const without = readPage({ ...page, micro: [], meta: {} });
  if (without.reads.length > 0 && !without.nested) return null; // JSON-LD names the product
  const [mine, its] = [gtinKey(id.gtin), gtinKey(tag.identity.gtin)];
  if (mine !== undefined && its !== undefined && mine !== its) return null;
  // At another address its name may be there as another product's neighbour only.
  const key = pageKey(w.home);
  const home = key !== undefined && key === pageKey(page.url);
  return onPage(id, page) && (home || (mine !== undefined && mine === its) || [page.title, nameOf(page)].some(namedIn(id))) ? tag : null;
}

// ---- What the page states ----

const blank = (x: unknown) => x === undefined || x === null || x === "";
type Node = Record<string, unknown>;
const isNode = (x: unknown): x is Node => typeof x === "object" && x !== null && !Array.isArray(x);
const listOf = (x: unknown): unknown[] => (Array.isArray(x) ? x : blank(x) ? [] : [x]);

/** "GBP", "gbp", "£" → "GBP"; "" where none is stated. */
function currencyIn(x: unknown): string {
  if (typeof x !== "string" || x.length > 20) return "";
  const p = parsePrice(`1 ${x}`);
  return p && p !== "doubt" ? p.currency : x.trim().toUpperCase();
}

/** As structured.ts reads a block: also wrapped in a comment or HTML-escaped. */
function parseBlock(block: string, each?: (key: string, x: unknown) => unknown): unknown {
  const bare = block.replace(/^\s*(?:\/\/\s*)?(?:<!--|<!\[CDATA\[)/, "").replace(/(?:\/\/\s*)?(?:-->|\]\]>)\s*$/, "");
  for (const s of [bare, bare.replace(/&quot;|&#34;/g, '"').replace(/&amp;/g, "&")]) {
    try { return JSON.parse(s, each); } catch { /* the next */ }
  }
  return undefined;
}

/** The page with this currency where it states a price without one; as it is where it, or a price in its text, names another, or its text names none. */
function withCurrency(page: PageData, currency: string): PageData {
  let other = false;
  let missing = false;
  const check = (x: unknown) => { if (!blank(x) && currencyIn(x) !== currency) other = true; };
  const fill = (_key: string, x: unknown): unknown => {
    if (!isNode(x)) return x;
    check(x["priceCurrency"]);
    if (blank(x["priceCurrency"]) && ["price", "lowPrice", "priceSpecification"].some((k) => !blank(x[k]))) { missing = true; x["priceCurrency"] = currency; }
    return x;
  };
  try {
    const ld = page.ld.map((block) => {
      const x = parseBlock(block, fill);
      if (x === undefined && /priceCurrency/i.test(block)) other = true; // it cannot be told which
      return x === undefined ? block : JSON.stringify(x);
    });
    for (const m of [...page.micro, page.meta]) { check(m.currency); if (!blank(m.price) && blank(m.currency)) missing = true; }
    if (other || !missing || !textIn(page, currency)) return page;
    const lend = <T extends { price?: string; currency?: string }>(m: T): T => (blank(m.price) || !blank(m.currency) ? m : { ...m, currency });
    return { ...page, ld, micro: page.micro.map(lend), meta: lend(page.meta) };
  } catch { return page; }
}

/** Whether the prices in the page's text are in this currency: one at least, and none in another. */
function textIn(page: PageData, currency: string): boolean {
  let some = false;
  for (const line of new Set([...page.whole.split("\n"), ...page.markdown.split("\n")])) {
    for (const span of spansOf(line)) {
      const mark = line.slice(span.start, span.end).replace(/\p{Nd}(?:[\p{Nd}.,'’\s]*\p{Nd})?(?:[.,][-–—]+)?/u, " ");
      const p = parsePrice(`1 ${mark}`, { currency });
      if (!p || p === "doubt" || p.currency !== currency) return false;
      some = true;
    }
  }
  return some;
}

/** A price as structured data writes it; "unclear" where it names one that cannot be read. The currency is "" where none is stated. */
function readStated(x: unknown, stated: unknown): Price | "unclear" {
  const currency = currencyIn(stated);
  const s = typeof x === "number" ? String(x) : typeof x === "string" ? x.trim() : "";
  if (/^(?:0|[1-9]\d{0,8})(?:\.(?:\d{1,2}|\d{2}0{2,8}))?$/.test(s)) return Number(s) > 0 ? { amount: Number(s), currency } : "unclear";
  const p = parsePrice(s, currency ? { currency } : {});
  return p && p !== "doubt" && (currency === "" || p.currency === currency) ? p : "unclear";
}

const tagCode = (x: unknown) => (typeof x === "string" ? gtinKey(x.replace(/[\s\p{Pd}]/gu, "")) : undefined);

/** Every price microdata and the price tags name for the product. Tags without its code are its only on a page without variants; `its`: also its own for sure. */
function tagPrices(page: PageData, gtin: string | undefined, variants: boolean, single: boolean): { price: Price | "unclear"; its: boolean }[] {
  const groups = new Set(page.micro.map((m) => tagCode(m.gtin))).size;
  const out: { price: Price | "unclear"; its: boolean }[] = [];
  const add = (m: { price?: string; currency?: string }, code: string | undefined, alone: boolean) => {
    const same = code !== undefined && code === gtin;
    if (blank(m.price) || (code !== undefined && gtin !== undefined ? !same : variants || !alone)) return;
    out.push({ price: readStated(m.price, m.currency), its: same || single });
  };
  for (const m of page.micro) add(m, tagCode(m.gtin), groups <= 1);
  add(page.meta, undefined, true);
  return out;
}

/** The stock microdata states for the product. */
function tagStock(page: PageData, gtin: string | undefined, variants: boolean, single: boolean): Offer["stock"] {
  const all = offers({ ...page, ld: [] });
  const its = all.filter((o) => { const code = gtinKey(o.identity.gtin); return code !== undefined && gtin !== undefined ? code === gtin : !variants && single && all.length === 1; });
  return its.length === 1 ? (its[0] as Offer).stock : "unknown";
}

const ASIDE = ["referenceQuantity", "unitCode", "unitText", "billingDuration", "billingIncrement", "numberOfPayments", "eligibleQuantity", "validForMemberTier", "priceComponentType"];
const isAside = (s: Node) => ASIDE.some((k) => !blank(s[k])) || listOf(s["priceType"]).some((t) => /list|strikethrough|srp|minimum/i.test(String(t)));

/** Every price JSON-LD names for the product, ranges and old offers too: they say why it has no one price. */
function ldPrices(page: PageData, id: Identity): (Price | "unclear")[] {
  const byId = new Map<string, Node[]>();
  const products: Node[] = [];
  const href = (x: unknown) => { try { return new URL(String(x), page.url).href; } catch { return String(x); } };
  const see = (_key: string, x: unknown): unknown => {
    if (!isNode(x)) return x;
    if (!blank(x["@id"]) && Object.keys(x).some((k) => !/^@(?:id|type|context)$/.test(k))) byId.set(href(x["@id"]), [...(byId.get(href(x["@id"])) ?? []).slice(0, 10), x]);
    if (!blank(x["offers"]) && !listOf(x["@type"]).some((t) => /offer/i.test(String(t)))) products.push(x);
    return x;
  };
  for (const block of page.ld) parseBlock(block, see);
  const text = (x: unknown) => (typeof x === "string" || typeof x === "number" ? String(x) : undefined);
  const isIt = (n: Node) => {
    const its: Identity = { name: text(n["name"]) ?? "", sku: text(n["sku"]) };
    const codes = ["gtin", "gtin8", "gtin12", "gtin13", "gtin14", "ean", "upc"].map((k) => text(n[k]));
    return sameName(its, id) || sameSku(its, id) || codes.some((gtin) => sameGtin({ name: "", gtin }, id));
  };
  const mine = products.filter(isIt);
  const out: (Price | "unclear")[] = [];
  const add = (x: unknown, currency: unknown, depth: number): void => {
    for (const ref of listOf(x)) {
      if (!isNode(ref) || depth > 3 || out.length > 200) continue;
      for (const o of blank(ref["@id"]) || Object.keys(ref).some((k) => !k.startsWith("@")) ? [ref] : (byId.get(href(ref["@id"])) ?? [])) {
        const own = blank(o["priceCurrency"]) ? currency : o["priceCurrency"];
        for (const k of ["price", "lowPrice", "highPrice"]) for (const p of listOf(o[k])) out.push(readStated(p, own));
        add(o["offers"], own, depth + 1);
        add(listOf(o["priceSpecification"]).filter((s) => !isNode(s) || !isAside(s)), own, depth + 1);
      }
    }
  };
  for (const n of mine.length > 0 ? mine : products) add(n["offers"], undefined, 0);
  return out;
}

// ---- The saved place ----

const MAX_LINE = 400; // a line longer than this is no place
const MAX_NEIGHBOUR = 200;
const NEAR = 600; // characters from the product's name or code to its price
const tidy = (s: string) => s.replace(/[\u200b-\u200d\ufeff]/g, "").replace(/\s+/g, " ").trim();
const letters = (s: string) => s.match(/\p{L}/gu)?.length ?? 0;
const spansOf = (line: string, currency?: string) => (/\p{Nd}/u.test(line) ? findPrices(line, { currency }) : []);
const without = (line: string, span: { start: number; end: number }) => tidy(`${line.slice(0, span.start)}#${line.slice(span.end)}`);
/** A line beside the price: its own prices may move too. */
function neighbour(line: string | undefined): string {
  if (line === undefined) return "";
  let out = "";
  let from = 0;
  for (const s of spansOf(line)) { out += `${line.slice(from, s.start)}#`; from = s.end; }
  return tidy(out + line.slice(from)).slice(0, MAX_NEIGHBOUR);
}
/** Compared without their digits: "4.5 by 120" may be "4.6 by 121" tomorrow. */
const digitsOut = (s: string) => s.replace(/\p{Nd}+(?:[.,]\p{Nd}+)*/gu, "0");

/**
 * The place of the price at `offset`: the line before, its line with that price as `#`, the line after; empty lines aside.
 * "" where no number with a currency mark stands there: it could not be read again.
 */
export function placeOf(text: string, offset: number): string {
  if (!(offset >= 0 && offset < text.length)) return "";
  const start = text.lastIndexOf("\n", offset - 1) + 1;
  const nextBreak = text.indexOf("\n", start);
  const end = nextBreak < 0 ? text.length : nextBreak;
  const line = text.slice(start, end);
  const span = line.length > MAX_LINE ? undefined : spansOf(line).find((s) => start + s.start <= offset && offset < start + s.end);
  if (!span) return "";
  const before = text.slice(0, start).split("\n").findLast((l) => tidy(l) !== "");
  const after = text.slice(end).split("\n").find((l) => tidy(l) !== "");
  return [neighbour(before), without(line, span), neighbour(after)].join("\n");
}

const SOLD = new RegExp(
  "(?<!\\p{L})(?:sold out|out of stock|unavailable|not available|no longer available|ausverkauft|vergriffen|nicht (?:verfügbar|lieferbar|auf lager|vorrätig)|épuisée?|indisponible|rupture|agotado|no disponible|sin (?:stock|existencias)|" +
    "esaurito|non disponibile|esgotado|indisponível|fora de estoque|tükendi|stokta yok|stok(?:ta)? kalmadı|temin edilemiyor|нет в наличии|распродано?|закончил(?:ся|ось|ась))(?!\\p{L})|売り切れ|売切|品切れ|在庫切れ|在庫なし|품절|매진|재고 ?없음|售罄|缺货|无货",
  "giu",
);

/**
 * The one price at the place. Both lines beside it are as they were, or its own line names the product. And it is the
 * product's: one of these lines says so, or its name or code stands a little before, with no other price, no other
 * product and nothing about being sold out between.
 */
function priceAt(page: PageData, place: string | undefined, id: Identity, currency: string | undefined): Price | "none" | "two" {
  const [before, middle, after, ...more] = (place ?? "").split("\n");
  if (before === undefined || !middle || after === undefined || more.length > 0) return "none";
  const names = namedIn(id);
  const lines = mainText(page).split("\n").filter((l) => tidy(l) !== "");
  const here = pageKey(page.url);
  const elsewhere = (href: string) => pageKey(href) !== here;
  const links = new Set(page.links.filter((l) => elsewhere(l.href)).map((l) => tidy(l.text)));
  const otherThing = (line: string) =>
    /^\s*#{1,6}\s/.test(line) || links.has(tidy(line)) || line.search(SOLD) >= 0 || [...line.matchAll(/\]\((\S{1,2000}?)\)/g)].some((m) => elsewhere(m[1] as string));
  /** A little before line `i`; `upTo`: where the number begins on it. */
  const namedBefore = (i: number, upTo: number): boolean => {
    let far = upTo;
    if (spansOf((lines[i] as string).slice(0, upTo)).length > 0) return false;
    for (let j = i - 1; j >= 0 && far <= NEAR; j--) {
      const line = lines[j] as string;
      if (names(line)) return spansOf(line).length === 0;
      if (spansOf(line).length > 0 || (j < i - 1 && otherThing(line))) return false;
      far += line.length + 1;
    }
    return false;
  };
  // Only a label, a currency or tax words beside the number: what it is stands round it.
  const cell = parsePrice(middle.replace("#", " £5 "));
  const bare = letters(middle) < 3 || (cell !== null && cell !== "doubt");
  const says = !bare || letters(before) >= 2 || letters(after) >= 2;
  const ownName = [before, middle, after].some(names);

  let found: Price | undefined;
  for (const [i, line] of lines.entries()) {
    if (line.length > MAX_LINE) continue;
    for (const span of spansOf(line, currency)) {
      if (without(line, span) !== middle) continue;
      const [b, a] = [lines[i - 1], lines[i + 1]];
      const same = says && digitsOut(neighbour(b)) === digitsOut(before) && digitsOut(neighbour(a)) === digitsOut(after);
      if (!names(line) && !(same && ([b, a].some((l) => l !== undefined && names(l)) || (!ownName && namedBefore(i, span.start))))) continue;
      if (span.price === "doubt") return "none";
      if (found && differ(found, span.price)) return "two";
      found = span.price;
    }
  }
  return found ?? "none";
}

// ---- Whether words are of the product ----

/** Folded words run together, with the places where a word begins or ends: "WH-1000" is "WH 1000", and not part of "WH-10000". */
interface Words { text: string; edges: Set<number> }
function words(s: string): Words {
  const edges = new Set([0]);
  let text = "";
  for (const w of s.replace(/[™®©℠]/g, " ").split(/[^\p{L}\p{M}\p{N}\p{S}#%.,/]+/u)) {
    const f = foldName(w);
    if (/\d$/.test(text) && /^\d/.test(f)) text += "_"; // "1 299" is not "1299"
    edges.add(text.length);
    text += f;
    edges.add(text.length);
  }
  return { text, edges };
}

// Scripts written without spaces, or with endings that hang on the word.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;
function holds(all: Words, part: Words): boolean {
  const p = part.text;
  if (p === "") return false;
  for (let i = all.text.indexOf(p); i >= 0; i = all.text.indexOf(p, i + 1)) {
    const edge = (at: number, ch: string) => all.edges.has(at) || UNSPACED.test(ch);
    if (edge(i, p[0] as string) && edge(i + p.length, p.at(-1) as string)) return true;
  }
  return false;
}

/** Whether a line holds its name, its GTIN or a manufacturer number long enough to mean something. */
function namedIn(id: Identity): (line: string) => boolean {
  const gtin = gtinKey(id.gtin);
  const mpn = mpnKey(id.mpn);
  const parts = [words(id.name), ...(mpn !== undefined && mpn.length >= (/\p{L}/u.test(mpn) ? 4 : 6) ? [words(id.mpn as string)] : [])];
  const digits = (s: string) => s.replace(/\D/g, "").replace(/^0+/, "");
  return (line) => {
    if (gtin !== undefined && [/\d{8,}/g, /\d(?:[ -]?\d){7,}/g].some((re) => [...line.matchAll(re)].some((m) => digits(m[0]) === gtin))) return true;
    const all = words(line);
    return parts.some((p) => holds(all, p));
  };
}

/** Its name or code stands in the title or the text, and no other product's code. */
function onPage(id: Identity, page: PageData): boolean {
  const gtin = gtinKey(id.gtin);
  const labelled = gtinKey(labelledCode(page.whole) ?? undefined);
  if (gtin !== undefined && labelled !== undefined && labelled !== gtin) return false;
  return [page.title, nameOf(page), ...mainText(page).split("\n")].some(namedIn(id));
}

const STOCK = /(?<!\p{L})(?:in stock|low stock|only \d+ left|auf lager|lieferbar|en stock|disponible|disponibile|em estoque|disponível|stokta|в наличии)(?!\p{L})|在庫あり|재고 ?있음|有货/giu;

/** The product's name in a page's title: without a price, its stock, and the shop's name at an end. */
function nameOf(page: PageData): string {
  const trim = (s: string) => tidy(s.replace(/\(\s*\)/g, " ")).replace(/^[\s,:;–-]+|[\s,:;–-]+$/g, "");
  let parts = page.title.slice(0, 1000).replace(/^\s*\(\d+\)/, "").split(/\s+[|–—·•»-]\s+|\s*\|\s*/).map((part) => {
    let left = part;
    const spans = spansOf(part);
    for (const s of spans.reverse()) left = `${left.slice(0, s.start)} ${left.slice(s.end)}`;
    left = trim(left.replace(SOLD, " ").replace(STOCK, " "));
    // "now £549": the label goes with its price.
    for (let m = /^(.+?)\s+(\p{L}+)$/u.exec(left); spans.length > 0 && m; m = /^(.+?)\s+(\p{L}+)$/u.exec(left)) {
      const p = parsePrice(`${m[2]} £5`);
      if (!p || p === "doubt") break;
      left = trim(m[1] as string);
    }
    return left;
  }).filter((p) => foldName(p) !== "");
  const labels = (hostOf(page.url) ?? "").split(".");
  const shop = [foldName(hostOf(page.url) ?? ""), ...(labels.length > 1 ? labels.slice(0, -1) : labels).map(foldName)].filter((l) => l !== "");
  const isShop = (p: string | undefined) => shop.includes(foldName(p));
  const likeShop = (p: string | undefined) => shop.some((l) => { const f = foldName(p); return f.length >= 4 && l.length >= 4 && (l.includes(f) || f.includes(l)); });
  if (parts.length > 1) {
    if (isShop(parts.at(-1))) parts = parts.slice(0, -1);
    else if (isShop(parts[0])) parts = parts.slice(1);
    else if (likeShop(parts.at(-1))) parts = parts.slice(0, -1);
  }
  return parts.join(" ");
}
