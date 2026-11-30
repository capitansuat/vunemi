// Rung 1: the watched product's price, in code. What the page states of it, else the number at the saved place in its
// text. A silent wrong number is the worst outcome, so whatever is not plain is doubt and goes to the model.

import { foldName, gtinKey, labelledCode, mpnKey, sameGtin, sameName } from "./codes.js";
import { findPrices, type Price } from "./money.js";
import { mainOffer, offers } from "./product.js";
import { mainText } from "./reading.js";
import { readPage, type Offer, type PageData } from "./structured.js";
import type { Identity, PriceReading, Watch } from "./types.js";

export type Doubt = "none" | "identity" | "currency" | "move" | "two";
export type PriceResult = { reading: PriceReading; identity: Identity } | { doubt: Doubt };

const MOVE_TENTHS = 4; // 40%
const cents = (n: number) => Math.round(n * 100);

/** `home`: the watch's address, where its identity was read (a sku means nothing elsewhere). Without an identity it is the first reading. */
export function readPrice(original: PageData, w: Pick<Watch, "identity" | "place" | "last"> & { home?: string }): PriceResult {
  const known = w.identity?.currency || w.last?.currency || undefined;
  const lent = known !== undefined && sameHost(w.home, original.url) ? known : undefined;
  const page = lent === undefined ? original : withCurrency(original, lent);

  const settle = (price: Price, stock: Offer["stock"], identity: Identity): PriceResult => {
    const last = w.last;
    if (known !== undefined && price.currency !== known) return { doubt: "currency" };
    if (price.amount <= 0) return { doubt: "move" };
    if (last && last.price !== null && last.price > 0) {
      if (last.currency && last.currency !== price.currency) return { doubt: "currency" };
      const [now, before] = [cents(price.amount), cents(last.price)];
      if (Math.abs(now - before) * 10 >= before * MOVE_TENTHS) return { doubt: "move" };
    }
    return { reading: { price: price.amount, currency: price.currency, stock }, identity: { ...identity, currency: price.currency } };
  };

  const all = offers(page);
  if (all.length === 0) {
    const id = w.identity;
    // Nothing stated. A variant that only its address or its stated codes tell from the others is not told by text.
    if (!id) return { doubt: w.place ? "identity" : "none" };
    if (id.at !== undefined || id.told !== undefined || !onPage(id, page)) return { doubt: "identity" };
    const found = priceAt(mainText(page), w.place, id, lent);
    return typeof found === "string" ? { doubt: found } : settle(found, "unknown", id);
  }

  const offer = mainOffer(page, w.identity, w.home);
  if (!offer || "variants" in offer) return { doubt: "identity" };
  const identity = keep(w.identity, offer.identity, w.identity || all.length > 1 ? null : labelledCode(page.whole));
  const variants = readPage(page).reads.some((r) => r.variant || r.group);

  if (offer.price === null) {
    if (offer.stock === "out") return { reading: { price: null, currency: known ?? offer.currency ?? "", stock: "out" }, identity };
    // The text of a page with variants may show another one's price.
    const found = variants ? "none" : priceAt(mainText(page), w.place, identity, lent);
    if (typeof found !== "string") return settle(found, offer.stock, identity);
    return { doubt: found === "two" || statesTwo(page, all, offer) ? "two" : "none" };
  }
  const price = { amount: offer.price, currency: offer.currency ?? "" };
  if (tagsDiffer(page, offer, price, gtinKey(identity.gtin), variants)) return { doubt: "two" };
  return settle(price, offer.stock, identity);
}

const hostOf = (url: unknown) => { try { return new URL(String(url)).hostname.replace(/^www\./, ""); } catch { return undefined; } };
const sameHost = (a: unknown, b: unknown) => hostOf(a) !== undefined && hostOf(a) === hostOf(b);

/** What was known of it stays; a later reading only adds what was not known. */
function keep(stored: Identity | undefined, read: Identity, labelled: string | null): Identity {
  const id: Identity = { ...read };
  for (const [k, v] of Object.entries(stored ?? {})) if (v !== undefined && v !== "") Object.assign(id, { [k]: v });
  if (stored && !stored.currency) delete id.currency; // set by the price that is accepted
  if (labelled !== null && gtinKey(id.gtin) === undefined) id.gtin = labelled;
  return id;
}

// ---- What the page states ----

const blank = (x: unknown) => x === undefined || x === null || x === "";
const isNode = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** The page with this currency where it states a price without one; as it is where it names any other currency, or cannot be read whole. */
function withCurrency(page: PageData, currency: string): PageData {
  let other = false;
  let missing = false;
  const fill = (_key: string, x: unknown): unknown => {
    if (!isNode(x)) return x;
    if (!blank(x["priceCurrency"])) other ||= x["priceCurrency"] !== currency;
    else if (!blank(x["price"]) || !blank(x["lowPrice"]) || !blank(x["priceSpecification"])) { missing = true; x["priceCurrency"] = currency; }
    return x;
  };
  try {
    other = [...page.micro.map((m) => m.currency), page.meta.currency].some((c) => !blank(c) && c !== currency);
    const parsed = page.ld.map((block) => JSON.parse(block, fill) as unknown);
    if (other) return page;
    return {
      ...page, ld: missing ? parsed.map((x) => JSON.stringify(x)) : page.ld,
      micro: page.micro.map((m) => (blank(m.price) ? m : { ...m, currency: m.currency || currency })),
      meta: blank(page.meta.price) ? page.meta : { ...page.meta, currency: page.meta.currency || currency },
    };
  } catch { return page; }
}

/** Whether microdata or the price tags name another price for the product. Tags without its code are its only on a page without variants. */
function tagsDiffer(page: PageData, offer: Offer, price: Price, gtin: string | undefined, variants: boolean): boolean {
  if (offer.source === "meta") return false;
  const named = (p: PageData) => offers(withCurrency(p, price.currency)).filter((o, _i, all) => {
    const code = gtinKey(o.identity.gtin);
    return code !== undefined && gtin !== undefined ? code === gtin : !variants && all.length === 1;
  });
  return [...(offer.source === "ld" ? named({ ...page, ld: [] }) : []), ...named({ ...page, ld: [], micro: [] })]
    .some((o) => o.price !== null && (cents(o.price) !== cents(price.amount) || o.currency !== price.currency));
}

/** Why its price could not be told: the page states several for it. */
function statesTwo(page: PageData, all: Offer[], offer: Offer): boolean {
  const prices = new Set<unknown>();
  const its = (id: Identity) => (gtinKey(id.gtin) !== undefined && gtinKey(offer.identity.gtin) !== undefined ? sameGtin(id, offer.identity) : sameName(id, offer.identity));
  for (const o of all) if (o.price !== null && its(o.identity)) prices.add(cents(o.price));
  const listed = (x: unknown): unknown[] => (Array.isArray(x) ? x : [x]).filter(isNode).flatMap((o) => [o["price"], ...(isNode(o["offers"]) || Array.isArray(o["offers"]) ? listed(o["offers"]) : [])]);
  const add = (_key: string, x: unknown): unknown => {
    if (isNode(x) && typeof x["name"] === "string" && sameName({ name: x["name"] }, offer.identity)) {
      for (const p of listed(x["offers"])) if (!blank(p) && Number.isFinite(Number(p))) prices.add(cents(Number(p)));
    }
    return x;
  };
  for (const block of page.ld) { try { JSON.parse(block, add); } catch { /* not read */ } }
  return prices.size > 1;
}

// ---- The saved place ----

const MAX_LINE = 400; // a line longer than this is no place
const MAX_NEIGHBOUR = 200;
const tidy = (s: string) => s.replace(/[​-‍﻿]/g, "").replace(/\s+/g, " ").trim();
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

/** The one price at the place. A line that is only the price needs both lines beside it; another one of them, or to name the product and be alone. */
function priceAt(text: string, place: string | undefined, id: Identity, currency: string | undefined): Price | "none" | "two" {
  const [before, middle, after, ...more] = (place ?? "").split("\n");
  if (before === undefined || !middle || after === undefined || more.length > 0) return "none";
  const lines = text.split("\n").filter((l) => tidy(l) !== "");
  const bare = letters(middle) < 3;
  // Only a line that says something tells one place from another.
  const tells = (x: string) => letters(x) >= 2;
  const matches: { price: Price | "doubt"; beside: number; told: boolean; line: string }[] = [];
  lines.forEach((line, i) => {
    if (line.length > MAX_LINE) return;
    for (const span of spansOf(line, currency)) {
      if (without(line, span) !== middle) continue;
      const [b, a] = [neighbour(lines[i - 1]) === before, neighbour(lines[i + 1]) === after];
      matches.push({ price: span.price, beside: Number(b) + Number(a), told: ((b && tells(before)) || (a && tells(after))) && (!bare || (b && a)), line });
    }
  });
  const placed = matches.filter((m) => m.told);
  const alone = matches.length === 1 && !bare ? matches.filter((m) => holds(words(m.line), words(id.name))) : [];
  const best = placed.reduce((most, m) => Math.max(most, m.beside), 0);
  let found: Price | undefined;
  for (const { price } of placed.length > 0 ? placed.filter((m) => m.beside === best) : alone) {
    if (price === "doubt") return "none";
    if (found && (cents(found.amount) !== cents(price.amount) || found.currency !== price.currency)) return "two";
    found = price;
  }
  return found ?? "none";
}

// ---- Whether the page is of the product, by its words ----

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

/** Its name, its GTIN or a manufacturer number long enough to mean something stands in the title or the text, and no other product's code. */
function onPage(id: Identity, page: PageData): boolean {
  const gtin = gtinKey(id.gtin);
  const labelled = gtinKey(labelledCode(page.whole) ?? undefined);
  if (gtin !== undefined && labelled !== undefined && labelled !== gtin) return false;
  const text = `${page.title}\n${mainText(page)}`;
  const digits = (s: string) => s.replace(/\D/g, "").replace(/^0+/, "");
  if (gtin !== undefined && [/\d{8,}/g, /\d(?:[ -]?\d){7,}/g].some((re) => [...text.matchAll(re)].some((m) => digits(m[0]) === gtin))) return true;
  const mpn = mpnKey(id.mpn);
  const parts = [words(id.name), ...(mpn !== undefined && mpn.length >= (/\p{L}/u.test(mpn) ? 4 : 6) ? [words(id.mpn as string)] : [])];
  return text.split("\n").some((line) => { const all = words(line); return parts.some((p) => holds(all, p)); });
}
