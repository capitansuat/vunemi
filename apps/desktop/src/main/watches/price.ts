// Rung 1: the watched product's price, in code. What the page states of it, else the number at the saved place in its
// text. A silent wrong number is the worst outcome, so whatever is not plain is doubt and goes to the model.

import { foldName, gtinKey, labelledCode, mpnKey, sameGtin, sameName, sameSku, skuKey } from "./codes.js";
import { findPrices, parsePrice, type Price } from "./money.js";
import { mainOffer, offers } from "./product.js";
import { mainText } from "./reading.js";
import { currencyOf, parseBlock, readPage, specKind, type Offer, type PageData } from "./structured.js";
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

/** The page's one tag, where it is all that is stated: the title it is named after changes with the price, but not the name in it. */
function onlyTag(page: PageData, all: Offer[], w: { identity?: Identity }): Offer | null {
  const [tag, ...others] = all;
  const id = w.identity;
  if (!tag || others.length > 0 || tag.source === "ld" || !id || id.at !== undefined || id.told !== undefined) return null;
  const without = readPage({ ...page, micro: [], meta: {} });
  if (without.reads.length > 0 && !without.nested) return null; // JSON-LD names the product
  const [mine, its, labelled] = [id.gtin, tag.identity.gtin, labelledCode(page.whole)].map(gtinKey);
  const codes = [its, labelled].filter((c) => c !== undefined);
  if (mine !== undefined && codes.length > 0) return codes.every((c) => c === mine) ? tag : null;
  return sameName({ name: nameOf(page) }, id) ? tag : null;
}

// ---- What the page states ----

const blank = (x: unknown) => x === undefined || x === null || x === "";
type Node = Record<string, unknown>;
const isNode = (x: unknown): x is Node => typeof x === "object" && x !== null && !Array.isArray(x);
const listOf = (x: unknown): unknown[] => (Array.isArray(x) ? x : blank(x) ? [] : [x]);

/** The page with this currency where it states a price without one; as it is where it, or a price in its text, names another, or its text names none. */
function withCurrency(page: PageData, currency: string): PageData {
  let other = false;
  let missing = false;
  const check = (x: unknown) => { if (!blank(x) && currencyOf(x) !== currency) other = true; };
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
  const currency = currencyOf(stated) ?? "";
  if (currency === "" && !blank(stated)) return "unclear";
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
        add(listOf(o["priceSpecification"]).filter((s) => !isNode(s) || specKind(s) !== "aside"), own, depth + 1);
      }
    }
  };
  for (const n of mine.length > 0 ? mine : products) add(n["offers"], undefined, 0);
  return out;
}

// ---- The saved place ----

const MAX_PLACE = 1_200; // characters
const MAX_LINES = 60;
const tidy = (s: string) => s.replace(/[\u200b-\u200d\ufeff]/g, "").replace(/\s+/g, " ").trim();
const spansOf = (line: string, currency?: string) => (/\p{Nd}/u.test(line) ? findPrices(line, { currency }) : []);

/** A line without its links' addresses, as long as it was: a price in an address is none of the text. */
const noAddresses = (line: string) => line.replace(/[\u0001\u0002]/g, " ").replace(/\]\([^()\s]{0,4000}(?:\([^()\s]{0,400}\)[^()\s]{0,4000})?(?:\s"[^"]{0,400}")?\)/g, (m) => "]".repeat(m.length));
/** Without Markdown's marks. */
const noMarks = (s: string) => s.replace(/^\s*(?:>\s*)*(?:#{1,6}\s+|[-*+]\s+)?/, "").replace(/!\[/g, "[").replace(/[*_`\\]/g, "").replace(/[[\]|]/g, " ");
const isHeading = (line: string) => /^\s*#\s/.test(line);

// Words of which the number beside them says how many liked it, and how much: that moves every day.
const REVIEWS = "reviews?|ratings?|votes?|stars?|bewertung(?:en)?|rezension(?:en)?|sternen?|avis|étoiles?|opini(?:ón|ones)|reseñas?|valoraci(?:ón|ones)|estrellas?|recension[ei]|valutazion[ei]|stell[ae]|avaliaç(?:ão|ões)|estrelas?|yorum|değerlendirme|puan|yıldız|отзыв(?:а|ов)?|оцен(?:ка|ки|ок)|зв[её]зд[аы]?|(?:件の)?(?:レビュー|評価)|件のカスタマーレビュー|개의 ?리뷰|리뷰|평점|별점|条?评[价论]|评分";
const RATED = "rated|rating|bewertung|valoración|valutazione|avaliação|puan|рейтинг|оценка|評価|평점|별점|评分";
const NUM = "\\p{Nd}+(?:[.,]\\p{Nd}+)*";
const COUNTS: [RegExp, string][] = [
  [new RegExp(`\\(\\s*${NUM}\\s*[kK]?\\+?\\s*\\)`, "gu"), "()"],
  [new RegExp(`(?<![\\p{Nd}.,/])(?:[0-5](?:[.,]\\p{Nd}{1,2})?\\s*/\\s*5|\\p{Nd}[.,]\\p{Nd}\\s*/\\s*10)(?![\\p{Nd}/]|[.,]\\p{Nd})`, "gu"), "/"],
  [new RegExp(`(?<![\\p{L}\\p{Nd}.,])\\p{Nd}[.,]\\p{Nd}\\s+(?:out of|von|sur|de|su|из)\\s+5(?![\\p{Nd}.,])`, "giu"), "/"],
  [new RegExp(`(?<![\\p{L}\\p{Nd}.,])${NUM}\\s?[kK]?\\+?\\s?(?=(?:${REVIEWS})(?!\\p{L}))`, "giu"), ""],
  [new RegExp(`((?<!\\p{L})(?:${REVIEWS})\\s*[:：]\\s*)${NUM}`, "giu"), "$1"],
  [new RegExp(`((?<!\\p{L})(?:${RATED})\\s*[:：]?\\s*)\\p{Nd}(?:[.,]\\p{Nd}{1,2})?(?=\\s*(?:$|[,;.()/·]|by\\s|von\\s|sur\\s|de\\s|su\\s|из\\s))`, "giu"), "$1"],
];

/** A line as a place keeps it: prices as `#` (`marked`: the watched one, `#!`), no marks, no addresses; its counts and ratings without digits, but for the name's own line. */
function kept(line: string, own: boolean, spans: { start: number; end: number }[], marked?: number): string {
  const text = noAddresses(line);
  const plain = (a: number, b: number) => text.slice(a, b);
  let out = "";
  let from = 0;
  spans.forEach((s, i) => {
    out += (i > 0 ? plain(from, s.start).replace(/^!/, "！") : plain(from, s.start)) + (i === marked ? "\u0001" : "\u0002");
    from = s.end;
  });
  out += spans.length > 0 ? plain(from, text.length).replace(/^!/, "！") : text;
  out = noMarks(out).replace(/#/g, "＃");
  if (!own) for (const [re, to] of COUNTS) out = tidy(out).replace(re, to);
  return tidy(out).replace(/\u0001/g, "#!").replace(/\u0002/g, "#");
}

/** Whether a line is the product's own name, as a whole or as a cell beside its price; `code`: its code under a label. */
function ownLine(id: Identity): { name: (line: string) => boolean; code: (line: string) => boolean } {
  const names = new Set([id.name, ...(id.brand ? [`${id.brand} ${id.name}`] : [])].map((n) => words(n).text).filter((n) => n !== ""));
  const named = namedIn({ name: "", gtin: id.gtin });
  const codes = [id.mpn, id.sku].filter((c): c is string => c !== undefined && (mpnKey(c) ?? "").length >= (/\p{L}/u.test(c) ? 4 : 6) && skuKey(c) !== undefined).map(words);
  return {
    name: (line) => {
      const text = noAddresses(line);
      const spans = spansOf(text);
      let from = 0;
      const cells: string[] = [];
      for (const s of spans) { cells.push(text.slice(from, s.start)); from = s.end; }
      cells.push(text.slice(from));
      return cells.flatMap((c) => c.split("|")).some((c) => { const cell = trimEnds(noMarks(c)); return names.has(words(spans.length > 0 ? withoutLabel(cell) : cell).text); });
    },
    code: (line) => {
      const text = noMarks(noAddresses(line));
      if (named(text)) return true;
      return text.split(/\s+/).filter(Boolean).length <= 4 && codes.some((c) => holds(words(text), c));
    },
  };
}

/**
 * The place of the price at `offset`: the block from the product's own name line to the line after the price, and, where
 * the name is not the page's heading, the line before it ("New", "Used"). With the price before the name, from the line
 * before the price to the name. "" first or last: the text begins or ends there; empty lines aside.
 * null where no number with a currency mark stands there, or the name (or code) is not in reach.
 */
export function placeOf(text: string, offset: number, identity: Identity): string | null {
  if (!(offset >= 0 && offset < text.length)) return null;
  const start = text.lastIndexOf("\n", offset - 1) + 1;
  const nextBreak = text.indexOf("\n", start);
  const end = nextBreak < 0 ? text.length : nextBreak;
  const raw = text.slice(start, end);
  const spans = spansOf(noAddresses(raw));
  const marked = spans.findIndex((s) => start + s.start <= offset && offset < start + s.end);
  if (marked < 0) return null;
  // Link addresses count for nothing, so what is looked through is wider than what is kept.
  const reach = MAX_PLACE * 20;
  const full = (l: string) => tidy(l) !== "";
  const above = text.slice(Math.max(0, start - reach), start).split("\n");
  if (start > reach) above.shift(); // cut in two
  const before = above.filter(full).slice(-MAX_LINES);
  const after = text.slice(end, end + reach).split("\n").filter(full).slice(0, MAX_LINES);
  const own = ownLine(identity);
  const line = (l: string) => kept(l, own.name(l), spansOf(noAddresses(l)));
  const price = kept(raw, own.name(raw), spans, marked);
  const fits = (lines: string[]) => { const place = lines.join("\n"); return place.length <= MAX_PLACE ? place : null; };

  const last = after[0] === undefined ? "" : line(after[0]);
  for (const is of [own.name, own.code]) {
    if (is(raw)) return fits([before.length > 0 ? line(before.at(-1) as string) : "", price, last]);
    const from = before.findLastIndex(is);
    if (from >= 0) {
      const name = before[from] as string;
      const top = isHeading(name) ? [] : [from > 0 ? line(before[from - 1] as string) : ""];
      const place = fits([...top, ...before.slice(from).map(line), price, last]);
      if (place !== null) return place;
    }
  }
  for (const is of [own.name, own.code]) {
    const at = after.findIndex(is);
    const place = at < 0 ? null : fits([before.length > 0 ? line(before.at(-1) as string) : "", price, ...after.slice(0, at + 1).map(line)]);
    if (place !== null) return place;
  }
  return null;
}

/** The one price at the place: the same block, whole, of this product. */
function priceAt(page: PageData, place: string | undefined, id: Identity, currency: string | undefined): Price | "none" | "two" {
  const block = (place ?? "").split("\n");
  const at = block.findIndex((l) => l.includes("#!"));
  if (at < 0 || block.filter((l) => l.includes("#!")).length > 1 || (place as string).length > MAX_PLACE) return "none";
  const fromTop = block[0] === "";
  const toEnd = block.at(-1) === "";
  const wanted = block.slice(fromTop ? 1 : 0, toEnd ? -1 : undefined);
  const price = at - (fromTop ? 1 : 0);
  const own = ownLine(id);
  const lines = mainText(page).split("\n").filter((l) => tidy(l) !== "");
  const seen: string[] = [];
  const line = (i: number) => (seen[i] ??= kept(lines[i] as string, own.name(lines[i] as string), spansOf(noAddresses(lines[i] as string), currency)));

  let found: Price | undefined;
  const tops = fromTop ? Math.min(1, lines.length) : lines.length - wanted.length + 1;
  for (let i = 0; i < tops; i++) {
    if (i + wanted.length > lines.length || (toEnd && i + wanted.length !== lines.length)) continue;
    if (!wanted.every((l, j) => j === price || line(i + j) === l)) continue;
    const of = lines.slice(i, i + wanted.length);
    // A block that begins with the name was saved at the page's heading, and is only there.
    if (!of.some((l) => own.name(l) || own.code(l)) || (!fromTop && price > 0 && own.name(of[0] as string) && !isHeading(of[0] as string) && !of.slice(1).some((l) => own.name(l)))) continue;
    const raw = of[price] as string;
    const spans = spansOf(noAddresses(raw), currency);
    const here = spans.filter((_s, k) => kept(raw, own.name(raw), spans, k) === wanted[price]);
    if (here.length === 0) continue;
    for (const { price: p } of here) {
      if (p === "doubt") return "none";
      if (found && differ(found, p)) return "two";
      found = p;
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

// What a title says of the product today, which is not its name.
const TODAY = new RegExp(
  "(?<!\\p{L})(?:in stock|low stock|only \\d+ left|auf lager|lieferbar|en stock|disponible|disponibile|em estoque|disponível|stokta|в наличии|" +
    "sold out|out of stock|unavailable|ausverkauft|vergriffen|épuisée?|indisponible|agotado|esaurito|esgotado|indisponível|tükendi|stokta yok|нет в наличии)(?!\\p{L})|在庫あり|売り切れ|在庫切れ|재고 ?있음|품절|有货|缺货",
  "giu",
);
const PERCENT = "(?:%\\s?\\d+(?:[.,]\\d+)?|\\d+(?:[.,]\\d+)?\\s?%)";
const OFF = new RegExp(
  `(?:save|sale|spare|sparen)\\s+(?:up to\\s+)?${PERCENT}|[-–−]\\s?${PERCENT}(?:\\s*(?:off|rabatt|indirim))?|${PERCENT}\\s*(?:off|rabatt|reduziert|de réduction|de descuento|di sconto|de desconto|indirim(?:li)?|скидк[аиу]|オフ|할인|折扣)(?!\\p{L})`, "giu",
);
const SEGMENTS = /\s+[|–—·•»-]\s+|\s*\|\s*/;
const trimEnds = (s: string) => tidy(s.replace(/\(\s*\)/g, " ")).replace(/^[\s,:;–-]+|[\s,:;–-]+$/g, "");
/** "Desk Lamp now" → "Desk Lamp": the label went with its price. */
function withoutLabel(s: string): string {
  let left = s;
  for (let m = /^(.+?)\s+(\p{L}+)$/u.exec(left); m; m = /^(.+?)\s+(\p{L}+)$/u.exec(left)) {
    const p = parsePrice(`${m[2]} £5`);
    if (!p || p === "doubt") break;
    left = trimEnds(m[1] as string);
  }
  return left;
}

/** The product's name as the page shows it: its main heading, where the title has those words; else the title without a price, its stock, a discount, and the shop's name at an end. */
function nameOf(page: PageData): string {
  const host = hostOf(page.url) ?? "";
  const labels = host.split(".");
  const shop = [host, ...(labels.length > 1 ? labels.slice(0, -1) : labels)].map(foldName).filter((l) => l !== "");
  const isShop = (p: string | undefined) => shop.includes(foldName(p));
  const likeShop = (p: string | undefined) => shop.some((l) => { const f = foldName(p); return f.length >= 4 && l.length >= 4 && (l.includes(f) || f.includes(l)); });

  const each = (s: string) => s.split(/[^\p{L}\p{M}\p{N}\p{S}#%.,/]+/u).map(foldName).filter((x) => x !== "");
  const title = new Set(each(page.title));
  const segments = page.title.slice(0, 1000).split(SEGMENTS);
  for (const line of page.markdown.slice(0, 50_000).split("\n")) {
    if (!isHeading(line)) continue;
    const heading = tidy(noMarks(noAddresses(line)));
    if (isShop(heading) || (segments.length > 1 && foldName(segments.at(-1)) === foldName(heading) && !isShop(segments[0]))) continue; // "Desk Lamp | A Shop"
    if (foldName(heading) !== "" && each(heading).every((x) => title.has(x))) return heading;
    break;
  }

  let parts = page.title.slice(0, 1000).replace(/^\s*\(\d+\)/, "").replace(OFF, " ").split(SEGMENTS).map((part) => {
    let left = part;
    const spans = spansOf(part);
    for (const s of [...spans].reverse()) left = `${left.slice(0, s.start)} ${left.slice(s.end)}`;
    left = trimEnds(left.replace(TODAY, " "));
    return spans.length > 0 ? withoutLabel(left) : left;
  }).filter((p) => foldName(p) !== "");
  if (parts.length > 1) {
    if (isShop(parts.at(-1))) parts = parts.slice(0, -1);
    else if (isShop(parts[0])) parts = parts.slice(1);
    else if (likeShop(parts.at(-1))) parts = parts.slice(0, -1);
  }
  return parts.join(" ");
}
