// Rung 1: the watched product's price, in code. What the page states of it, else the number at the saved place in its
// text. A silent wrong number is the worst outcome, so whatever is not plain is doubt and goes to the model.

import { gtinKey, labelledCode, sameGtin, sameName, sameSku } from "./codes.js";
import { parsePrice, type Price } from "./money.js";
import { cents, differ, hostOf, nameOf, onPage, priceAt, spansOf, tidy } from "./place.js";
import { mainOffer, offers } from "./product.js";
import { currencyOf, pageKey, parseBlock, readPage, specKind, type Offer, type PageData } from "./structured.js";
import type { Identity, PriceReading, Watch } from "./types.js";

export { placeOf } from "./place.js";

export type Doubt = "none" | "identity" | "currency" | "move" | "two";
export type PriceResult = { reading: PriceReading; identity: Identity } | { doubt: Doubt };

const MOVE_TENTHS = 4; // 40%

/**
 * `home`: the watch's address, where its identity was read (a sku means nothing elsewhere). Without an identity it is the first reading.
 * `stockOnly`: the watch waits for the stock, so what states it is in stock is a reading though its price is in doubt.
 */
export function readPrice(original: PageData, w: Pick<Watch, "identity" | "place" | "last" | "known"> & { home?: string; stockOnly?: boolean }): PriceResult {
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
  const stand = main && !("variants" in main) ? main : null;
  const offer = onlyTags(page, all) && w.identity ? tagOffer(page, all, stand, w.identity, w.home) : stand;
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
  const result = ((): PriceResult => {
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
  })();
  return "doubt" in result && w.stockOnly && stock === "in" ? { reading: { price: null, currency: known ?? offer.currency ?? "", stock }, identity } : result;
}

const sameHost = (a: unknown, b: unknown) => hostOf(a) !== undefined && hostOf(a) === hostOf(b);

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

/** Whether the tags are all the page states of its product. */
function onlyTags(page: PageData, all: Offer[]): boolean {
  if (all.length === 0 || all.some((o) => o.source === "ld")) return false;
  const without = readPage({ ...page, micro: [], meta: {} });
  return without.reads.length === 0 || without.nested;
}

/**
 * The watched product's tag, where the tags are all there is: by an equal GTIN; by name only at the watch's own address,
 * and there by the name in the title, which itself changes with the price. `main`: what the title and codes as they are gave.
 */
function tagOffer(page: PageData, all: Offer[], main: Offer | null, id: Identity, home: string | undefined): Offer | null {
  const single = all.length === 1 && id.at === undefined && id.told === undefined ? (all[0] as Offer) : null;
  const tag = main ?? single;
  if (!tag) return null;
  const [mine, its, labelled] = [id.gtin, tag.identity.gtin, labelledCode(page.whole)].map(gtinKey);
  const codes = [its, labelled].filter((c) => c !== undefined);
  if (mine !== undefined && codes.length > 0) return main ?? (codes.every((c) => c === mine) ? tag : null);
  const key = pageKey(home);
  if (key === undefined || key !== pageKey(page.url)) return null;
  return main ?? (sameName({ name: nameOf(page) }, id) ? tag : null);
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
