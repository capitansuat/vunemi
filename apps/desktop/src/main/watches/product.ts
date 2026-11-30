// Which product a page is of, and what it offers. The wrong product or the wrong variant is the worst outcome, so
// whatever is not plain gives null, a list of variants to choose from, or "no". Everything here comes from a page:
// the work is bounded, nothing throws, and a page that is too much to read whole gives nothing rather than half.

import { parsePrice } from "./money.js";
import type { Identity } from "./types.js";

export interface PageData {
  url: string; title: string; status: number; markdown: string; whole: string; ld: string[];
  micro: { price?: string; currency?: string; gtin?: string; availability?: string }[];
  meta: { price?: string; currency?: string };
  links: { href: string; text: string; main: boolean }[]; hasPassword: boolean;
}
export interface Offer { identity: Identity; price: number | null; currency: string | null; stock: "in" | "out" | "unknown"; condition: "new" | "used" | "unstated"; source: "ld" | "micro" | "meta" }

const MAX_LD = 2_000_000; // characters of structured data
const MAX_NODES = 50_000;
const MAX_DEPTH = 40;
const MAX_WORK = 50_000; // references followed
const MAX_NAME = 500;
const MAX_CODE = 64;
const MAX_TEXT = 2_000_000;
const MAX_URL = 4_000;

// ---- Comparing words and codes ----

// What shops write where they have no code.
const PLACEHOLDERS = new Set(
  "na none null undefined unknown notapplicable doesnotapply notavailable nil no tbd tba mpn sku gtin ean upc brand default other generic unbranded nobrand noname yok markasız markasiz belirtilmemiş diğer diger".split(" "),
);
const isPlaceholder = (s: string) => PLACEHOLDERS.has(s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")) || !/[\p{L}1-9]/u.test(s);

const lower = (s: string) => s.toLowerCase().replace(/ı/g, "i").normalize("NFKD").replace(/(?<=\p{Script=Latin}[̀-ͯ]{0,4})[̀-ͯ]/gu, "").normalize("NFC");

// Case, accents, Turkish i/ı, spaces and punctuation aside. Marks that tell two products apart stay: "S24+" is not
// "S24", and "1.5 L" is not "15 L".
function foldName(name: unknown): string {
  if (typeof name !== "string" || name.length > MAX_NAME) return "";
  const s = lower(name.replace(/[™®©℠]/g, " ")).replace(/×/g, "x").replace(/(?<=\d)[^\p{L}\p{N}+]+(?=\d)/gu, (m) => (m === "." || m === "," ? "." : m.trim() === "/" ? "/" : "_"));
  const out = s.replace(/(?<!\d)[./_]|[./_](?!\d)|[^\p{L}\p{M}\p{N}+#%./_]/gu, "");
  return /[\p{L}\p{N}]/u.test(out) ? out : "";
}

const foldCode = (s: string) => lower(s).replace(/[\s./\p{Pd}]/gu, "");
/** A manufacturer number fit for comparing, or undefined: short ones, zeros and "N/A" are not. */
function mpnKey(mpn: unknown): string | undefined {
  if (typeof mpn !== "string" || mpn.length > MAX_CODE || isPlaceholder(mpn)) return undefined;
  const key = foldCode(mpn);
  return key.length >= 3 ? key : undefined;
}
const brandKey = (brand: unknown) => (typeof brand === "string" && !isPlaceholder(brand) ? foldName(brand) || undefined : undefined);
const skuKey = (sku: unknown) => (typeof sku === "string" && sku.length <= MAX_CODE && !isPlaceholder(sku) ? sku.trim().toLowerCase() : undefined);
const gtinKey = (gtin: unknown) => (typeof gtin === "string" && validGtin(gtin) ? gtin.replace(/^0+/, "") : undefined);

const COUNTING = /^(?:12345670|1234567890128|0*12345678905|0*123456789012)$/; // 1234... as an example, checksum and all

/** Digits only, 8, 12, 13 or 14 of them, with the right checksum; not 0000... or another filler. */
export function validGtin(code: string): boolean {
  if (typeof code !== "string" || !/^(?:\d{8}|\d{12,14})$/.test(code) || /^(\d)\1*$/.test(code) || COUNTING.test(code)) return false;
  let sum = 0;
  for (let i = code.length - 2, weight = 3; i >= 0; i--, weight = 4 - weight) sum += Number(code[i]) * weight;
  return (10 - (sum % 10)) % 10 === Number(code[code.length - 1]);
}

// Two codes of one kind that differ: not the same thing, whatever else is equal.
function conflict(a: Identity, b: Identity): boolean {
  const differ = (x: string | undefined, y: string | undefined) => x !== undefined && y !== undefined && x !== y;
  return differ(gtinKey(a.gtin), gtinKey(b.gtin)) || differ(brandKey(a.brand), brandKey(b.brand)) || differ(mpnKey(a.mpn), mpnKey(b.mpn));
}
const sameGtin = (a: Identity, b: Identity) => gtinKey(a.gtin) !== undefined && gtinKey(a.gtin) === gtinKey(b.gtin);
const sameMpn = (a: Identity, b: Identity) =>
  brandKey(a.brand) !== undefined && brandKey(a.brand) === brandKey(b.brand) && mpnKey(a.mpn) !== undefined && mpnKey(a.mpn) === mpnKey(b.mpn);
const sameSku = (a: Identity, b: Identity) => skuKey(a.sku) !== undefined && skuKey(a.sku) === skuKey(b.sku);
const sameName = (a: Identity, b: Identity) => foldName(a.name) !== "" && foldName(a.name) === foldName(b.name);

/** "code" is proof; "name" only suggests. Two GTINs, two brands or two manufacturer numbers are "no". */
export function sameProduct(a: Identity, b: Identity): "code" | "name" | "no" {
  if (sameGtin(a, b)) return "code";
  if (conflict(a, b)) return "no";
  if (sameMpn(a, b)) return "code";
  return sameName(a, b) ? "name" : "no";
}

// ---- A code in the page's text ----

const LABEL =
  /(?<![\p{L}\p{N}])(?:(?:ean|gtin|upc|isbn)|bar\s?code|barkod(?:u|unuz)?|strichcode|code[\s-]barres|codigo de barras|codice a barre|kod kreskowy|штрих-?код|バーコード|janコード|바코드|条形码|条码|(manufacturer(?:'s)?\s+part))/gu;
// What may stand between a label and its code: "No", "Number (MPN)", "-13", "Code:", "|".
const BETWEEN = /(?:[\s-]?(?:8|12|13|14)(?!\d))?(?:[\s:：.#=*_|/()\p{Pd}]{0,20}(?:numarasi|number|nummer|numero|code|kodu|num|nr|no|№|n°|nº))?(?:\s?\((?:ean|gtin|upc|mpn)\))?[\s:：.#=*_|/()\p{Pd}]{0,40}/uy;
const DIGITS = /\d[\d \t,;|/\p{Pd}]{0,200}/uy;

/** The only distinct checksum-valid GTIN a label directly precedes, on the same line or the line above; two are none. */
export function labelledCode(text: string): string | null {
  if (typeof text !== "string" || text.length > MAX_TEXT) return null;
  const found = new Map<string, string>();
  // The codes at `at`: whole runs of digits, or one code written in groups. `end`: where they stop.
  const codesAt = (line: string, at: number, min: number): number | undefined => {
    DIGITS.lastIndex = at;
    const run = DIGITS.exec(line)?.[0];
    if (run === undefined) return undefined;
    const end = at + run.trimEnd().length;
    const parts = run.split(/\D+/).filter(Boolean);
    // Letters or decimals right after: part of something longer.
    if (/^(?:[\p{L}\p{N}_]|\.\d)/u.test(line.slice(at + run.length, at + run.length + 2)) && /\d$/.test(run)) parts.pop();
    const codes = parts.some((p) => p.length >= 8) ? parts : [parts.join("")];
    for (const c of codes) if (c.length >= min && validGtin(c)) found.set(c.replace(/^0+/, ""), c);
    return end;
  };
  let pending: number | undefined; // the line above ended in a label: the fewest digits its code has
  let gap = false; // one empty line between the two is how a page's text shows two paragraphs
  for (const raw of text.split("\n")) {
    const line = lower(raw.replace(/[⁰¹²³⁴-⁹₀-₉①-⑳]/g, " ")).normalize("NFKC");
    const start = /[^\s|*>·•]/u.exec(line.slice(0, 200))?.index;
    if (start === undefined && pending !== undefined && !gap) { gap = true; continue; }
    gap = false;
    if (pending !== undefined && start !== undefined) {
      const end = codesAt(line, start, pending);
      if (end === undefined || /[^\s|*.,]/u.test(line.slice(end))) pending = undefined; // else more codes may follow below
    } else pending = undefined;
    for (const m of line.matchAll(LABEL)) {
      const min = m[1] ? 12 : 8; // a short part number passes the checksum too easily
      BETWEEN.lastIndex = m.index + m[0].length;
      const at = m.index + m[0].length + (BETWEEN.exec(line)?.[0].length ?? 0);
      if (at >= line.length) pending = min;
      else if (at > m.index + m[0].length) codesAt(line, at, min);
    }
  }
  return found.size === 1 ? ([...found.values()][0] as string) : null;
}

// ---- Structured data ----

type Node = Record<string, unknown>;
const isNode = (x: unknown): x is Node => typeof x === "object" && x !== null && !Array.isArray(x);
const list = (x: unknown): unknown[] => (x === undefined || x === null ? [] : Array.isArray(x) ? x.flat(3) : [x]);
const one = (x: unknown): unknown => { const all = [...new Set(list(x))]; return all.length === 1 ? all[0] : undefined; };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const unescape = (s: string) => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,4}));/gi, (m, dec?: string, hex?: string, name?: string) => {
  if (name) return ENTITIES[name.toLowerCase()] ?? m;
  const code = dec ? Number(dec) : parseInt(hex ?? "", 16);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
});

function text(x: unknown, max: number): string | undefined {
  const v = one(x);
  const s = typeof v === "number" && Number.isSafeInteger(v) ? String(v) : v;
  if (typeof s !== "string" || s.length > max * 4) return undefined;
  const clean = unescape(s).replace(/\s+/g, " ").trim();
  return clean !== "" && clean.length <= max ? clean : undefined;
}
const codeText = (x: unknown) => { const s = text(x, MAX_CODE); return s !== undefined && !isPlaceholder(s) ? s : undefined; };

/** "https://schema.org/InStock", "schema:InStock", "InStock" → "instock"; another vocabulary's word is not one. */
function word(x: unknown): string {
  const v = isNode(x) ? x["@id"] : x;
  if (typeof v !== "string" || v.length > 200) return "";
  return v.trim().replace(/^(?:https?:\/\/(?:www\.)?schema\.org\/|schema:)/i, "").toLowerCase().replace(/[\s_-]/g, "");
}
const typesOf = (n: Node) => list(n["@type"]).map(word);
const PRODUCT = new Set(["product", "productmodel", "individualproduct", "productgroup"]);
const isProduct = (n: Node) => typesOf(n).some((t) => PRODUCT.has(t));
const isOffer = (n: Node) => typesOf(n).some((t) => t === "offer" || t === "aggregateoffer");
const isReference = (n: Node) => Object.keys(n).every((k) => k === "@id" || k === "@type" || k === "@context") && "@id" in n;

class TooMuch extends Error {}

/** One page's structured data: its top-level nodes, every node by @id, every product. */
class Graph {
  readonly roots: Node[] = [];
  readonly products: Node[] = [];
  private readonly byId = new Map<string, Node[]>();
  private work = MAX_WORK;

  constructor(private readonly url: string, blocks: unknown) {
    let left = MAX_LD;
    let nodes = MAX_NODES;
    for (const block of Array.isArray(blocks) ? blocks : []) {
      if (typeof block !== "string") continue;
      if ((left -= block.length) < 0) throw new TooMuch();
      const value = parseBlock(block);
      const stack: [unknown, number, boolean][] = [[value, 0, true]]; // the third: still at the top level
      while (stack.length > 0) {
        const [x, depth, top] = stack.pop() as [unknown, number, boolean];
        if (typeof x !== "object" || x === null) continue;
        if (depth > MAX_DEPTH || --nodes < 0) throw new TooMuch();
        if (Array.isArray(x)) { for (let i = x.length - 1; i >= 0; i--) stack.push([x[i], depth + 1, top]); continue; }
        const n = x as Node;
        if (top && !("@graph" in n && !("@type" in n))) this.roots.push(n);
        if (!isReference(n)) {
          const id = this.idOf(n);
          if (id !== undefined) { const same = this.byId.get(id); if (same) same.push(n); else this.byId.set(id, [n]); }
          if (isProduct(n)) this.products.push(n);
        }
        for (const key of Object.keys(n).reverse()) stack.push([n[key], depth + 1, top && key === "@graph"]);
      }
    }
  }

  private idOf(n: Node): string | undefined {
    const id = n["@id"];
    if (typeof id !== "string" || id === "" || id.length > MAX_URL) return undefined;
    try { return new URL(id, this.url).href; } catch { return id; }
  }

  /** The node itself, or the only one of its kind that a reference names. */
  resolve(x: unknown, kind: (n: Node) => boolean): Node | undefined {
    if (!isNode(x)) return undefined;
    if (!isReference(x)) return x;
    const named = this.byId.get(this.idOf(x) ?? "") ?? [];
    this.spend(named.length + 1);
    const fit = named.filter(kind);
    return fit.length === 1 ? fit[0] : undefined;
  }

  spend(n: number): void { if ((this.work -= n) < 0) throw new TooMuch(); }
}

function parseBlock(block: string): unknown {
  const bare = block.replace(/^\s*(?:\/\/\s*)?(?:<!--|<!\[CDATA\[)/, "").replace(/(?:\/\/\s*)?(?:-->|\]\]>)\s*$/, "");
  for (const s of [bare, unescape(bare)]) {
    try { return JSON.parse(s); } catch { /* broken: as if it were not there */ }
  }
  return undefined;
}

// ---- Offers ----

type Stock = Offer["stock"];
type Condition = Offer["condition"];
interface Terms { price: number | null; currency: string | null; stock: Stock; condition?: Condition }
interface Codes { gtin?: string; clash: boolean; sku?: string; mpn?: string }
/** One seller's terms, with what codes the offer itself states. */
interface Seller extends Terms { codes: Codes; name?: string }
interface Read {
  offer: Offer;
  /** It states a GTIN that is mistyped, or two: it may never match a watch that has one, except by equality. */
  clash: boolean;
  /** Its name is its own, so it may be compared. */
  named: boolean;
  /** No offer at all was stated. */
  bare: boolean;
  /** The page says it is what the page is about. */
  primary: boolean;
  /** One of several of a kind: never put together with another without a code in common. */
  variant: boolean;
}

// "299", "1299.00", "299.0000"; three decimals are left to parsePrice ("1.299").
const PLAIN = /^(?:0|[1-9]\d{0,8})(?:\.(?:\d{1,2}|\d{2}0{2,8}))?$/;

function currencyOf(x: unknown): string | undefined {
  const s = text(x, 8);
  if (s === undefined) return undefined;
  const p = parsePrice(`1 ${s}`); // "TL", "£"
  if (p && p !== "doubt") return p.currency;
  return /^[A-Za-z]{3}$/.test(s) ? s.toUpperCase() : undefined;
}

function amountOf(x: unknown, currency: string | undefined): { price: number; currency: string } | null {
  const v = one(x);
  let amount: number;
  if (typeof v === "number") amount = v;
  else if (typeof v !== "string") return null;
  else if (currency && PLAIN.test(v.trim())) amount = Number(v);
  else {
    const p = parsePrice(v, { currency });
    return p && p !== "doubt" && (!currency || p.currency === currency) ? { price: p.amount, currency: p.currency } : null;
  }
  const price = Math.round(amount * 100) / 100;
  return currency && price > 0 && price < 1e9 && Math.abs(price - amount) < 1e-6 ? { price, currency } : null;
}

function stockOf(x: unknown): Stock {
  const all = new Set(list(x).map((v): Stock => {
    const w = word(v);
    return /^(?:instock|limitedavailability|onlineonly)$/.test(w) ? "in" : /^(?:outofstock|soldout|discontinued)$/.test(w) ? "out" : "unknown";
  }));
  return all.size === 1 ? ([...all][0] as Stock) : "unknown";
}

function conditionOf(x: unknown): Condition | undefined {
  const all = list(x).map(word);
  if (all.length === 0) return undefined;
  if (all.some((w) => /used|refurb|damag|renewed|openbox|preowned|secondhand/.test(w))) return "used";
  return all.every((w) => w === "newcondition" || w === "new") ? "new" : "unstated";
}

const GTIN_KEYS = ["gtin", "gtin8", "gtin12", "gtin13", "gtin14", "ean", "ean13", "upc", "isbn"];
function gtinOf(values: unknown[]): { gtin?: string; clash: boolean } {
  const valid = new Map<string, string>();
  let clash = false;
  for (const v of values) {
    const s = codeText(v)?.replace(/[\s\p{Pd}]/gu, "");
    if (s === undefined || /^(\d)\1*$/.test(s) || COUNTING.test(s)) continue;
    const key = gtinKey(s);
    if (key === undefined) clash = true;
    else if (!valid.has(key)) valid.set(key, s);
  }
  if (valid.size > 1) return { clash: true };
  return { gtin: [...valid.values()][0], clash };
}
function codesOf(n: Node): Codes {
  const mpn = codeText(n["mpn"]);
  return { ...gtinOf(GTIN_KEYS.flatMap((k) => list(n[k]))), sku: codeText(n["sku"]), mpn: mpnKey(mpn) ? mpn : undefined };
}

function specPrice(g: Graph, o: Node, currency: string | undefined): ReturnType<typeof amountOf> {
  const specs = list(o["priceSpecification"]).map((s) => g.resolve(s, () => true)).filter((s) => {
    if (!s) return true; // an unresolved one may be a second price
    const unit = typesOf(s).includes("unitpricespecification") || ["referenceQuantity", "unitCode", "unitText"].some((k) => s[k] !== undefined);
    const instalment = ["billingDuration", "billingIncrement", "numberOfPayments"].some((k) => s[k] !== undefined) || /install?ment|subscription|downpayment/.test(word(s["priceComponentType"]));
    return !unit && !instalment;
  });
  const s = specs[0];
  if (specs.length !== 1 || !s || typesOf(s).some((t) => t !== "pricespecification") || s["priceType"] !== undefined || s["priceComponentType"] !== undefined) return null;
  return amountOf(s["price"], currencyOf(s["priceCurrency"]) ?? currency);
}

const UNKNOWN: Seller = { price: null, currency: null, stock: "unknown", codes: { clash: false } };

function readSeller(g: Graph, x: unknown, depth = 0): Seller {
  const o = g.resolve(x, isOffer);
  g.spend(1);
  if (!o || depth > 3) return UNKNOWN;
  const currency = currencyOf(o["priceCurrency"]);
  const item = g.resolve(o["itemOffered"], isProduct);
  const own = codesOf(o);
  const its = item ? codesOf(item) : undefined;
  const seller: Seller = {
    price: null, currency: currency ?? null, stock: stockOf(o["availability"]), condition: conditionOf(o["itemCondition"]),
    codes: { gtin: own.gtin ?? its?.gtin, clash: own.clash || (its?.clash ?? false), sku: own.sku ?? its?.sku, mpn: own.mpn ?? its?.mpn },
    name: text(item?.["name"], MAX_NAME) ?? text(o["name"], MAX_NAME),
  };
  const types = typesOf(o);
  if (types.includes("aggregateoffer") || o["lowPrice"] !== undefined) {
    // A range is not a price; one offer inside it is.
    const inner = list(o["offers"]);
    if (inner.length === 1) return readSeller(g, inner[0], depth + 1);
    if (seller.stock === "unknown") seller.stock = combine(inner.map((i) => readSeller(g, i, depth + 1)), false).stock;
    return seller;
  }
  if (types.some((t) => t !== "offer") || /lease/.test(word(o["businessFunction"]))) return seller; // a lease, a demand: not a price to buy at
  const stated = o["price"];
  const amount = stated === undefined || stated === null || stated === "" ? specPrice(g, o, currency) : amountOf(stated, currency);
  return amount ? { ...seller, ...amount } : seller;
}

/** Several terms for one thing. `sellers`: they are sellers of it, so the only one in stock and new is the price. */
function combine(all: Terms[], sellers: boolean): Terms {
  const first = all[0];
  if (!first) return { price: null, currency: null, stock: "unknown" };
  if (all.length === 1) return first;
  const same = all.every((t) => t.price === first.price && t.currency === first.currency);
  const best = all.filter((t) => t.stock === "in" && t.condition === "new");
  if (!same && sellers && best.length === 1) return best[0] as Terms;
  const conditions = new Set(all.map((t) => t.condition));
  return {
    price: same ? first.price : null,
    currency: all.every((t) => t.currency === first.currency) ? first.currency : null,
    stock: all.some((t) => t.stock === "in") ? "in" : all.every((t) => t.stock === "out") ? "out" : "unknown",
    condition: conditions.size === 1 ? first.condition : conditions.has("used") ? "used" : "unstated",
  };
}

// No undefined keys, so a kept identity is what it says.
function identityOf(name: string, codes: Codes, brand: string | undefined, currency: string | null): Identity {
  const id: Identity = { name };
  if (codes.gtin) id.gtin = codes.gtin;
  if (brand) id.brand = brand;
  if (codes.mpn) id.mpn = codes.mpn;
  if (codes.sku) id.sku = codes.sku;
  if (currency) id.currency = currency;
  return id;
}

interface Place { primary: boolean; variant: boolean; name?: string; brand?: string }

function brandOf(g: Graph, n: Node): string | undefined {
  const b = one(n["brand"]);
  const brand = isNode(b) ? text(g.resolve(b, () => true)?.["name"], MAX_NAME) : text(b, MAX_NAME);
  return brandKey(brand) ? brand : undefined;
}

/** A product's offers as one, unless they have codes of their own: those are variants. */
function readProduct(g: Graph, n: Node, place: Place): Read[] {
  g.spend(1);
  const own = codesOf(n);
  const stated = text(n["name"], MAX_NAME) ?? place.name;
  const name = stated ?? "";
  const brand = brandOf(g, n) ?? place.brand;
  const condition = conditionOf(n["itemCondition"]);
  const offers = list(n["offers"]);
  const groups = new Map<string, Seller[]>();
  for (const o of offers.length > 0 ? offers : [undefined]) {
    const read = o === undefined ? UNKNOWN : readSeller(g, o);
    const s = { ...read, condition: read.condition ?? condition };
    const c = s.codes;
    const key = c.gtin ? (gtinKey(c.gtin) === gtinKey(own.gtin) ? "" : `g${gtinKey(c.gtin)}`) : c.sku ? (skuKey(c.sku) === skuKey(own.sku) ? "" : `s${skuKey(c.sku)}`) : c.mpn && mpnKey(c.mpn) !== mpnKey(own.mpn) ? `m${mpnKey(c.mpn)}` : "";
    const same = groups.get(key);
    if (same) same.push(s); else groups.set(key, [s]);
  }
  const several = groups.size > 1;
  const group = typesOf(n).includes("productgroup");
  return [...groups].map(([key, sellers]): Read => {
    const first = sellers[0] as Seller;
    const terms = combine(sellers, true);
    // Codes of its own may be another thing's than the product's, so the product's are lent only where that is settled.
    const lend = key === "" || (!several && !key.startsWith("g"));
    const shared = (k: "sku" | "mpn") => (new Set(sellers.map((s) => s.codes[k])).size === 1 ? first.codes[k] : undefined);
    const codes: Codes = {
      gtin: first.codes.gtin ?? (lend ? own.gtin : undefined), clash: sellers.some((s) => s.codes.clash) || (first.codes.gtin === undefined && own.clash),
      sku: key === "" ? own.sku ?? shared("sku") : shared("sku") ?? (lend ? own.sku : undefined), mpn: key === "" ? own.mpn ?? shared("mpn") : shared("mpn") ?? (lend ? own.mpn : undefined),
    };
    const label = several && first.name !== undefined ? (foldName(first.name).includes(foldName(name)) ? first.name : `${name} ${first.name}`.slice(0, MAX_NAME)) : name;
    return {
      offer: {
        identity: identityOf(label, codes, brand, terms.currency), price: group ? null : terms.price, currency: terms.currency, // a group's own price is "from"
        stock: terms.stock, condition: terms.condition ?? "unstated", source: "ld",
      },
      clash: codes.clash, named: stated !== undefined, bare: offers.length === 0, primary: place.primary, variant: place.variant || several,
    };
  });
}

/** What the page itself is selling, and what merely stands on it (lists, related products). */
function readGraph(g: Graph): { main: Read[]; nested: Read[] } {
  const taken = new Set<Node>();
  const main: Read[] = [];
  const add = (n: Node, place: Place, into: Read[], depth = 0): void => {
    if (taken.has(n)) return;
    taken.add(n);
    const variants = list(n["hasVariant"]).map((v) => g.resolve(v, isProduct));
    if (variants.length === 0 || depth > 2) { into.push(...readProduct(g, n, place)); return; }
    const inherited: Place = { ...place, variant: true, name: text(n["name"], MAX_NAME) ?? place.name, brand: brandOf(g, n) ?? place.brand };
    // One that cannot be found is still a variant: without it, the only one left would look like the product.
    for (const v of variants) add(v ?? {}, inherited, into, depth + 1);
  };
  for (const r of g.roots) {
    if (isProduct(r)) continue;
    for (const m of list(r["mainEntity"])) { const n = g.resolve(m, isProduct); if (n && isProduct(n)) add(n, { primary: true, variant: false }, main); }
  }
  // Groups before single products, so a variant also listed by itself keeps what its group says.
  const roots = g.roots.filter((r) => isProduct(r) && !isReference(r));
  for (const r of roots) if (r["hasVariant"] !== undefined) add(r, { primary: false, variant: false }, main);
  for (const r of roots) add(r, { primary: false, variant: false }, main);
  const nested: Read[] = [];
  for (const n of g.products) add(n, { primary: false, variant: false }, nested);
  return { main: once(main), nested: once(nested) };
}

// The same thing stated twice is one.
function once(reads: Read[]): Read[] {
  const by = new Map<string, Read[]>();
  reads.forEach((r, i) => {
    const { name, gtin, brand, mpn, sku } = r.offer.identity;
    const loose = r.variant && !gtinKey(gtin) && !skuKey(sku);
    const key = loose ? `#${i}` : JSON.stringify([foldName(name) || name, gtinKey(gtin), brandKey(brand), mpnKey(mpn), skuKey(sku), r.clash]);
    const same = by.get(key);
    if (same) same.push(r); else by.set(key, [r]);
  });
  return [...by.values()].map(merge);
}

function merge(all: Read[]): Read {
  const stated = all.some((r) => !r.bare) ? all.filter((r) => !r.bare) : all; // one without an offer adds nothing
  const first = stated[0] as Read;
  if (all.length === 1) return first;
  const terms = combine(stated.map((r) => r.offer), false);
  const identity = all.reduceRight<Identity>((id, r) => ({ ...id, ...r.offer.identity, name: r.offer.identity.name || id.name }), { name: "" });
  if (terms.currency) identity.currency = terms.currency; else delete identity.currency;
  return { ...first, offer: { ...first.offer, ...terms, condition: terms.condition ?? "unstated", identity }, primary: all.some((r) => r.primary), clash: all.some((r) => r.clash) };
}

/** Microdata, else the price meta tags: what a page says of its one product outside JSON-LD. */
function readTags(page: PageData): Read[] {
  const name = text(page.title, MAX_NAME);
  const read = (terms: Terms, codes: Codes, source: "micro" | "meta", several: boolean): Read => ({
    offer: { identity: identityOf(name ?? "", codes, undefined, terms.currency), price: terms.price, currency: terms.currency, stock: terms.stock, condition: "unstated", source },
    // With several, the page's title is the name of none of them.
    clash: codes.clash, named: name !== undefined && !several, bare: false, primary: false, variant: several,
  });
  const groups = new Map<string, { terms: Terms[]; codes: Codes }>();
  let priced = false;
  for (const m of (Array.isArray(page.micro) ? page.micro : []).slice(0, MAX_NODES)) {
    if (!isNode(m) || (m.price === undefined && m.availability === undefined)) continue;
    if (m.price !== undefined) priced = true;
    const currency = currencyOf(m.currency);
    const codes: Codes = gtinOf(list(m.gtin));
    const terms: Terms = { price: null, currency: currency ?? null, stock: stockOf(m.availability), ...amountOf(m.price, currency) };
    const key = `${gtinKey(codes.gtin) ?? ""}${codes.clash}`;
    const same = groups.get(key);
    if (same) same.terms.push(terms); else groups.set(key, { terms: [terms], codes });
  }
  const meta = isNode(page.meta) ? page.meta : {};
  if (!priced && meta.price !== undefined) {
    const currency = currencyOf(meta.currency);
    return [read({ price: null, currency: currency ?? null, stock: "unknown", ...amountOf(meta.price, currency) }, { clash: false }, "meta", false)];
  }
  return [...groups.values()].map((x) => read(combine(x.terms, false), x.codes, "micro", groups.size > 1));
}

function readPage(page: PageData): { reads: Read[]; nested: boolean } {
  let main: Read[];
  let nested: Read[];
  try { ({ main, nested } = readGraph(new Graph(typeof page.url === "string" ? page.url : "", page.ld))); } catch (e) {
    if (e instanceof TooMuch) return { reads: [], nested: false };
    throw e;
  }
  const only = main.length === 1 ? main[0] : undefined;
  if (main.length > 0 && !only?.bare) return { reads: main, nested: false };
  const tags = readTags(page);
  if (only) {
    // The page's one product, stated without any offer, with the page's one price.
    const tag = tags.length === 1 ? tags[0] : undefined;
    if (!tag || tag.clash || conflict(only.offer.identity, tag.offer.identity)) return { reads: main, nested: false };
    const identity = { ...tag.offer.identity, ...only.offer.identity, name: only.named ? only.offer.identity.name : tag.offer.identity.name };
    return { reads: [{ ...only, offer: { ...tag.offer, identity, condition: only.offer.condition }, named: only.named || tag.named }], nested: false };
  }
  return tags.length > 0 ? { reads: tags, nested: false } : { reads: nested, nested: true };
}

/** What the page offers: JSON-LD, else microdata, else the price tags. Products in lists and carousels only where there is nothing else. */
export function offers(page: PageData): Offer[] {
  return readPage(page).reads.map((r) => r.offer);
}

// ---- The page's product ----

/** Whether all of these are one thing: no two names or codes differ, and variants have a code in common. */
function oneThing(reads: Read[]): boolean {
  const ids = reads.map((r) => r.offer.identity);
  const gtins = ids.map((i) => gtinKey(i.gtin));
  const skus = ids.map((i) => skuKey(i.sku));
  const atMostOne = (xs: (string | undefined)[]) => new Set(xs.filter((x) => x !== undefined)).size <= 1;
  if (![gtins, skus, ids.map((i) => mpnKey(i.mpn)), ids.map((i) => brandKey(i.brand)), ids.map((i) => foldName(i.name) || undefined)].every(atMostOne)) return false;
  if (reads.length === 1) return true;
  const shared = (xs: (string | undefined)[]) => xs.every((x) => x !== undefined);
  return shared(gtins) || shared(skus) || (reads.every((r) => !r.variant && r.named));
}

function tokensOf(url: unknown): { whole: Set<string>; parts: string[] } {
  const whole = new Set<string>();
  const parts: string[] = [];
  if (typeof url !== "string" || url.length > MAX_URL) return { whole, parts };
  try {
    const u = new URL(url);
    const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
    for (const raw of [...u.pathname.split("/").map(decode), ...[...u.searchParams.values()]]) {
      const s = raw.trim().toLowerCase();
      if (s === "") continue;
      parts.push(s);
      whole.add(s).add(s.replace(/\.(?:html?|aspx?|php)$/, ""));
    }
  } catch { /* not an address */ }
  return { whole, parts };
}

// A code of five characters or more with a digit, between non-letters and non-digits; a shorter one only as a whole segment or value.
function inAddress(code: string | undefined, at: { whole: Set<string>; parts: string[] }): boolean {
  const c = code?.toLowerCase();
  if (!c) return false;
  if (at.whole.has(c)) return true;
  if (c.length < 5 || !/\d/.test(c)) return false;
  const squashed = foldCode(c);
  const inside = (part: string, x: string) => {
    for (let i = part.indexOf(x); i >= 0; i = part.indexOf(x, i + 1)) {
      if (!/[\p{L}\p{N}]/u.test(part[i - 1] ?? " ") && !/[\p{L}\p{N}]/u.test(part[i + x.length] ?? " ")) return true;
    }
    return false;
  };
  return at.parts.some((p) => inside(p, c) || (squashed.length >= 5 && squashed !== c && inside(p, squashed)));
}

const hostOf = (url: unknown) => { try { return new URL(String(url)).hostname.replace(/^www\./, ""); } catch { return undefined; } };

/**
 * The page's product: the watch's (`identity`), or the only one, or the one whose code is in the address. Several and
 * nothing to choose by: `variants` without an identity, null with one.
 * `home`: the address the identity was read from. A sku means nothing outside its shop, so without `home` an equal sku
 * is no match, and a different one still rules a name match out.
 */
export function mainOffer(page: PageData, identity?: Identity, home?: string): Offer | { variants: Offer[] } | null {
  const { reads, nested } = readPage(page);
  if (reads.length === 0) return null;
  if (identity) return findIdentity(page, reads, nested, identity, home)?.offer ?? null;
  if (!nested && oneThing(reads)) return merge(reads).offer;
  const at = tokensOf(page.url);
  const addressed = reads.filter((r) => [r.offer.identity.gtin, r.offer.identity.sku, r.offer.identity.mpn].some((c) => inAddress(c, at)));
  const primary = reads.filter((r) => r.primary);
  // The address must not name something other than what the page says it is about.
  if (primary.length === 0 || addressed.every((r) => r.primary)) {
    if (primary.length > 0 && oneThing(primary)) return merge(primary).offer;
    if (addressed.length > 0 && oneThing(addressed)) return merge(addressed).offer;
  }
  // A lone product in a list is not the page's own.
  return reads.length > 1 ? { variants: reads.map((r) => r.offer) } : null;
}

function findIdentity(page: PageData, reads: Read[], nested: boolean, identity: Identity, home: string | undefined): Read | undefined {
  const gtin = gtinKey(identity.gtin);
  const atHome = home === undefined ? undefined : hostOf(home) !== undefined && hostOf(home) === hostOf(page.url);
  const of = (test: (a: Identity, b: Identity) => boolean, from: Read[]) => from.filter((r) => test(identity, r.offer.identity));
  const bySku = (from: Read[]) => (atHome ? of(sameSku, from) : []);
  // Those that match, when they are one thing; else the one of them the sku or the name tells apart.
  const settle = (matched: Read[]): Read | undefined => {
    for (const some of [matched, bySku(matched), of(sameName, matched)]) if (some.length > 0 && oneThing(some)) return merge(some);
    return undefined;
  };

  if (gtin !== undefined) {
    const matched = of(sameGtin, reads);
    if (matched.length > 0) return settle(matched);
    const labelled = gtinKey(labelledCode(page.whole) ?? undefined);
    if (labelled !== undefined && labelled !== gtin) return undefined; // the page's text names another product's code
  }
  // From here on nothing that states another code of the same kind.
  const rest = reads.filter((r) => !conflict(identity, r.offer.identity) && !(gtin !== undefined && r.clash));
  const byMpn = of(sameMpn, rest);
  if (byMpn.length > 0) return settle(byMpn);
  const sku = bySku(rest);
  if (sku.length > 0) return settle(sku);
  if (nested) return undefined;
  const otherSku = (r: Read) => atHome !== false && skuKey(identity.sku) !== undefined && skuKey(r.offer.identity.sku) !== undefined && !sameSku(identity, r.offer.identity);
  const named = of(sameName, rest).filter((r) => r.named && !otherSku(r));
  return named.length > 0 && oneThing(named) ? merge(named) : undefined;
}
