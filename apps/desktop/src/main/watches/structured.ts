// What a page states of its products: JSON-LD, microdata and price tags, read into one Read for each thing it offers.

import { COUNTING, MAX_CODE, MAX_NAME, brandKey, conflict, foldName, gtinKey, isPlaceholder, mpnKey, sameName, skuKey } from "./codes.js";
import { parsePrice } from "./money.js";
import type { Identity } from "./types.js";

export interface PageData {
  url: string; title: string; status: number; markdown: string; whole: string; ld: string[];
  micro: { price?: string; currency?: string; gtin?: string; availability?: string }[];
  meta: { price?: string; currency?: string };
  links: { href: string; text: string; main: boolean }[]; hasPassword: boolean;
}
export interface Offer { identity: Identity; price: number | null; currency: string | null; stock: "in" | "out" | "unknown"; condition: "new" | "used" | "unstated"; source: "ld" | "micro" | "meta"; /** Its own address, where it states one. */ url?: string }

const MAX_LD = 2_000_000; // characters of structured data
const MAX_NODES = 50_000;
const MAX_DEPTH = 40;
const MAX_WORK = 20_000; // references followed and offers read
const MAX_MICRO = 2_000;
const MAX_VALUES = 50; // values of one property (names, codes, conditions)
export const MAX_URL = 4_000;

// ---- Structured data ----

type Node = Record<string, unknown>;
const isNode = (x: unknown): x is Node => typeof x === "object" && x !== null && !Array.isArray(x);
class TooMuch extends Error {}

/** A property's values; a page with an absurd number of them is too much. */
function list(x: unknown, max = MAX_VALUES): unknown[] {
  if (x === undefined || x === null) return [];
  if (!Array.isArray(x)) return [x];
  if (x.length > max) throw new TooMuch();
  const flat = x.some(Array.isArray) ? x.flatMap((y) => (Array.isArray(y) ? list(y, max) : [y])) : x;
  if (flat.length > max) throw new TooMuch();
  return flat;
}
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

/** One page's structured data: its top-level nodes, every node by @id, every product. */
class Graph {
  readonly roots: Node[] = [];
  readonly products: Node[] = [];
  private readonly byId = new Map<string, Node[]>();
  private work = MAX_WORK;
  private readonly kept = new Map<string, Map<Node, unknown>>();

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

  idOf(n: Node): string | undefined {
    const id = n["@id"];
    if (typeof id !== "string" || id === "" || id.length > MAX_URL) return undefined;
    try { return new URL(id, this.url).href; } catch { return id; }
  }

  /** A web address as the page states it, in full. */
  address(x: unknown): string | undefined {
    if (typeof x !== "string" || x.trim() === "" || x.length > MAX_URL) return undefined;
    try {
      const u = new URL(x.trim(), this.url);
      return /^https?:$/.test(u.protocol) ? u.href : undefined;
    } catch { return undefined; }
  }

  /** What is read from a node is read once, however many name it. */
  keep<T>(kind: string, n: Node, read: () => T): T {
    let of = this.kept.get(kind);
    if (!of) this.kept.set(kind, (of = new Map()));
    if (!of.has(n)) of.set(n, read());
    return of.get(n) as T;
  }

  /** A list that may be long (offers, variants): it counts as work. */
  many(x: unknown): unknown[] {
    const all = list(x, MAX_WORK);
    this.spend(all.length);
    return all;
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

/** A block of JSON-LD, also wrapped in a comment or HTML-escaped; undefined where it is broken. `each`: as JSON.parse's reviver. */
export function parseBlock(block: string, each?: (key: string, x: unknown) => unknown): unknown {
  const bare = block.replace(/^\s*(?:\/\/\s*)?(?:<!--|<!\[CDATA\[)/, "").replace(/(?:\/\/\s*)?(?:-->|\]\]>)\s*$/, "");
  for (const s of [bare, unescape(bare)]) {
    try { return JSON.parse(s, each); } catch { /* broken: as if it were not there */ }
  }
  return undefined;
}

// ---- Addresses ----

const TRACKING = /^(?:utm_.*|gclid|gclsrc|dclid|gbraid|wbraid|fbclid|msclkid|yclid|srsltid|igshid|mc_cid|mc_eid|_ga|_gl|_pos|_sid|_ss|_psq)$/i;
export interface Split { page: string; last: string; params: Map<string, string>; hash: string }
/** An address in parts, without what does not say which page it is: http or https, www, a last slash, tracking. */
export function split(url: unknown): Split | undefined {
  if (typeof url !== "string" || url.length > MAX_URL) return undefined;
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/\/+$/, "");
    const params = new Map<string, string>();
    for (const [k, v] of u.searchParams) if (!TRACKING.test(k)) params.set(k, params.has(k) ? `${params.get(k)}\n${v}` : v);
    return { page: `${u.host.replace(/^www\./, "")}${path}`, last: path.slice(path.lastIndexOf("/") + 1), params, hash: u.hash };
  } catch { return undefined; }
}
/** Equal for two addresses of one page, whatever the fragment and the order of parameters. */
export function pageKey(url: unknown): string | undefined {
  const s = split(url);
  return s && `${s.page}?${[...s.params].map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).sort().join("&")}`;
}
/** Equal for two addresses of one variant: a fragment may tell variants apart. */
export const variantKey = (url: string | undefined) => (url === undefined ? undefined : `${pageKey(url)}${split(url)?.hash ?? ""}`);
const sameHost = (x: Split, y: Split) => x.page.split("/")[0] === y.page.split("/")[0];
/** One path on one host; `loose`: or one last part of it, as in a collection or under a language. */
function samePath(a: unknown, b: unknown, loose: boolean): boolean {
  const [x, y] = [split(a), split(b)];
  return x !== undefined && y !== undefined && (x.page === y.page || (loose && sameHost(x, y) && x.last.toLowerCase() === y.last.toLowerCase()));
}

// Parameters that choose a variant; never a language, a currency or a country, which one page may state several ways.
const VARIANT_KEYS = /^(?:(?:sku|pid|product|item|variant|variation|article|artikel)(?:id|code)?|id|ean13?|gtin13?|upc|mpn|model|style|option\d*|colou?r|couleur|farbe|renk|cor|colore|size|beden|taille|gr(?:oe|ö)(?:ss|ß)e|talla|taglia|tamanho|material|attribute.*|dwvar.*)$/;
/** Whether `url` is another variant of the page at `ref`: the same page with another value of the same parameter, case aside. */
export function otherVariant(url: string, ref: unknown): boolean {
  if (!samePath(url, ref, true)) return false;
  const [x, y] = [split(url)?.params, split(ref)?.params];
  return [...(y ?? [])].some(([k, v]) => VARIANT_KEYS.test(k.toLowerCase().replace(/[_-]/g, "")) && x?.has(k) === true && x.get(k)?.toLowerCase() !== v.toLowerCase());
}

// ---- Offers ----

type Stock = Offer["stock"];
type Condition = Offer["condition"];
interface Terms { price: number | null; currency: string | null; stock: Stock; condition?: Condition }
interface Codes { gtin?: string; clash: boolean; sku?: string; mpn?: string }
/** One offer's terms, with the codes, name and address it states itself. */
interface Seller extends Terms { codes: Codes; name?: string; url?: string }
export interface Read {
  offer: Offer;
  /** It states a GTIN that is mistyped, or two: it may never match a watch that has one, except by equality. */
  clash: boolean;
  /** Its name is its own, not lent by its group or product, so it may be compared. */
  named: boolean;
  /** That name is not its group's or product's again. */
  distinct: boolean;
  /** No offer at all was stated. */
  bare: boolean;
  /** The page says it is what the page is about. */
  primary: boolean;
  /** One of several of a kind: never put together with another without a code in common. */
  variant: boolean;
  /** The group itself, whose price is "from". */
  group: boolean;
  /** Where it says it is: the product's address before its offer's, and its @id. */
  at?: string;
  id?: string;
  /** The addresses its offers state, else its own: which variant it is. */
  own: string[];
  /** The address it would have from its product if it were the only one left: one of several that states none. */
  lent: string[];
  /** Put together from several, not all of which state the GTIN or sku it has. */
  part?: { gtin: boolean; sku: boolean };
  /** Its GTIN or sku is its product's, not stated by its offer, which is its product's only one or one of several. */
  borrows?: "only" | "several";
}

// "299", "1299.00", "299.0000"; three decimals are left to parsePrice ("1.299").
const PLAIN = /^(?:0|[1-9]\d{0,8})(?:\.(?:\d{1,2}|\d{2}0{2,8}))?$/;

export function currencyOf(x: unknown): string | undefined {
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
  else if (typeof v !== "string" || v.length > 200) return null;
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
function codesOf(g: Graph, n: Node): Codes {
  return g.keep("codes", n, () => {
    const mpn = codeText(n["mpn"]);
    return { ...gtinOf(GTIN_KEYS.flatMap((k) => list(n[k]))), sku: codeText(n["sku"]), mpn: mpnKey(mpn) ? mpn : undefined };
  });
}
const nameOf = (g: Graph, n: Node) => g.keep("name", n, () => text(n["name"], MAX_NAME));

// A price per unit or instalment, for a quantity or for members, or an old price: beside the price, not the price.
const ASIDE_KEYS = ["referenceQuantity", "unitCode", "unitText", "billingDuration", "billingIncrement", "numberOfPayments", "eligibleQuantity", "validForMemberTier"];
export function specKind(s: Node): "plain" | "aside" | "unclear" {
  const component = word(one(s["priceComponentType"]));
  const types = list(s["priceType"]).map(word);
  if (ASIDE_KEYS.some((k) => s[k] !== undefined && s[k] !== null) || /install?ment|subscription|downpayment/.test(component)) return "aside";
  if (types.some((t) => /list|strikethrough|srp|minimum/.test(t))) return "aside";
  // WooCommerce writes its normal price as a UnitPriceSpecification without a unit.
  const plain = typesOf(s).every((t) => t === "pricespecification" || t === "unitpricespecification") && s["priceComponentType"] === undefined && types.every((t) => t === "saleprice");
  return plain ? "plain" : "unclear";
}

function specPrice(g: Graph, o: Node, currency: string | undefined): ReturnType<typeof amountOf> {
  const specs = g.many(o["priceSpecification"]).map((s) => g.resolve(s, () => true)); // an unresolved one may be a second price
  const left = specs.filter((s) => !s || g.keep("spec", s, () => specKind(s)) !== "aside");
  const s = left[0];
  return left.length === 1 && s && specKind(s) === "plain" ? amountOf(s["price"], currencyOf(s["priceCurrency"]) ?? currency) : null;
}

const UNKNOWN: Seller = { price: null, currency: null, stock: "unknown", codes: { clash: false } };

function readSeller(g: Graph, x: unknown, depth = 0): Seller {
  const o = g.resolve(x, isOffer);
  g.spend(3); // the dearest step
  return !o || depth > 3 ? UNKNOWN : g.keep(`seller${depth}`, o, () => readOffer(g, o, depth));
}

function readOffer(g: Graph, o: Node, depth: number): Seller {
  const currency = currencyOf(o["priceCurrency"]);
  const item = g.resolve(o["itemOffered"], isProduct);
  const own = codesOf(g, o);
  const its = item ? codesOf(g, item) : undefined;
  const seller: Seller = {
    price: null, currency: currency ?? null, stock: stockOf(o["availability"]), condition: conditionOf(o["itemCondition"]),
    codes: { gtin: own.gtin ?? its?.gtin, clash: own.clash || (its?.clash ?? false), sku: own.sku ?? its?.sku, mpn: own.mpn ?? its?.mpn },
    name: (item && nameOf(g, item)) ?? nameOf(g, o), url: g.address(o["url"]) ?? (item && g.address(item["url"])),
  };
  const types = typesOf(o);
  if (types.includes("aggregateoffer") || o["lowPrice"] !== undefined) {
    // A range is not a price; the one offer inside it is, where the range says no other.
    const inner = g.many(o["offers"]).map((i) => readSeller(g, i, depth + 1));
    const single = inner.length === 1 ? inner[0] : undefined;
    if (!single) return seller.stock === "unknown" ? { ...seller, stock: combine(inner).stock } : seller;
    const count = o["offerCount"];
    const alone = count === undefined || count === null || text(count, 20) === "1";
    const agrees = [o["lowPrice"], o["highPrice"]].every((p) => p === undefined || p === null || p === "" || amountOf(p, currency ?? single.currency ?? undefined)?.price === single.price);
    return alone && agrees ? single : { ...seller, price: null };
  }
  if (types.some((t) => t !== "offer") || /lease/.test(word(o["businessFunction"]))) return seller; // a lease, a demand: not a price to buy at
  const stated = o["price"];
  const amount = stated === undefined || stated === null || stated === "" ? specPrice(g, o, currency) : amountOf(stated, currency);
  return amount ? { ...seller, ...amount } : seller;
}

/** Several terms for one thing: a price only where all agree, in or out of stock only where all are. */
function combine(all: Terms[]): Terms {
  const first = all[0];
  if (!first) return { price: null, currency: null, stock: "unknown" };
  if (all.length === 1) return first;
  const every = (test: (t: Terms) => boolean) => all.every(test);
  return {
    price: every((t) => t.price === first.price && t.currency === first.currency) ? first.price : null,
    currency: every((t) => t.currency === first.currency) ? first.currency : null,
    stock: every((t) => t.stock === first.stock) ? first.stock : "unknown",
    condition: every((t) => t.condition === first.condition) ? first.condition : all.some((t) => t.condition === "used") ? "used" : "unstated",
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
  return g.keep("brand", n, () => {
    const b = one(n["brand"]);
    const node = isNode(b) ? g.resolve(b, () => true) : undefined;
    const brand = node ? nameOf(g, node) : text(b, MAX_NAME);
    return brandKey(brand) ? brand : undefined;
  });
}

/** A product's offers as one, unless they differ in a code, name or address of their own: those are variants. */
function readProduct(g: Graph, n: Node, place: Place): Read[] {
  g.spend(1);
  const own = codesOf(g, n);
  const ownName = nameOf(g, n);
  const name = ownName ?? place.name ?? "";
  const brand = brandOf(g, n) ?? place.brand;
  const condition = conditionOf(n["itemCondition"]);
  const url = g.address(n["url"]);
  const offers = g.many(n["offers"]);
  const other = (x: string | undefined, mine: string | undefined) => (x === mine ? undefined : x);
  const groups = new Map<string, Seller[]>();
  for (const o of offers.length > 0 ? offers : [undefined]) {
    const read = o === undefined ? UNKNOWN : readSeller(g, o);
    const s = { ...read, condition: read.condition ?? condition };
    const key = JSON.stringify([
      other(gtinKey(s.codes.gtin), gtinKey(own.gtin)), other(skuKey(s.codes.sku), skuKey(own.sku)), other(mpnKey(s.codes.mpn), mpnKey(own.mpn)),
      other(s.name && (foldName(s.name) || s.name), foldName(ownName)), other(variantKey(s.url), variantKey(url)),
    ]);
    const same = groups.get(key);
    if (same) same.push(s); else groups.set(key, [s]);
  }
  const several = groups.size > 1;
  const group = typesOf(n).includes("productgroup") || n["hasVariant"] !== undefined;
  return [...groups.values()].map((sellers): Read => {
    const first = sellers[0] as Seller;
    const c = first.codes; // one group: its codes are equal, or the product's own
    const terms = combine(sellers);
    const stated = (k: "gtin" | "sku" | "mpn") => sellers.find((s) => s.codes[k])?.codes[k];
    // The product's codes may be another of its variants', so they are lent to one only where its sku is the product's.
    const lend = several ? skuKey(c.sku) !== undefined && skuKey(c.sku) === skuKey(own.sku) : other(gtinKey(stated("gtin")), gtinKey(own.gtin)) === undefined;
    const code = (k: "gtin" | "sku" | "mpn") => stated(k) ?? (lend ? own[k] : undefined);
    const gtin = code("gtin");
    const label = several && first.name !== undefined ? (foldName(first.name).includes(foldName(name)) ? first.name : `${name} ${first.name}`.slice(0, MAX_NAME)) : name;
    const links = [...new Map(sellers.filter((s) => s.url).map((s) => [variantKey(s.url), s.url as string])).values()];
    const stands = links.length > 0 || several || !url ? links : [url];
    return {
      offer: {
        identity: identityOf(label, { gtin, clash: false, sku: code("sku"), mpn: code("mpn") }, brand, terms.currency), price: group ? null : terms.price, currency: terms.currency,
        stock: terms.stock, condition: terms.condition ?? "unstated", source: "ld", url: stands.length === 1 ? stands[0] : undefined,
      },
      clash: sellers.some((s) => s.codes.clash) || (gtin === undefined && own.clash), named: several ? first.name !== undefined : ownName !== undefined,
      distinct: several ? first.name !== undefined && foldName(first.name) !== foldName(name) : ownName !== undefined && foldName(ownName) !== foldName(place.name),
      bare: offers.length === 0, primary: place.primary, variant: place.variant || several, group, at: several ? links[0] : url ?? links[0], id: g.idOf(n), own: stands, lent: several && stands.length === 0 && url ? [url] : [],
      borrows: !(["gtin", "sku"] as const).some((k) => code(k) !== undefined && stated(k) === undefined) ? undefined : several ? "several" : "only",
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
    const variants = g.many(n["hasVariant"]).map((v) => g.resolve(v, isProduct));
    if (variants.length === 0 || depth > 2) { into.push(...readProduct(g, n, place)); return; }
    const inherited: Place = { ...place, variant: true, name: nameOf(g, n) ?? place.name, brand: brandOf(g, n) ?? place.brand };
    // One that cannot be found is still a variant: without it, the only one left would look like the product.
    for (const v of variants) add(v ?? {}, inherited, into, depth + 1);
  };
  for (const r of g.roots) {
    if (isProduct(r)) continue;
    for (const m of g.many(r["mainEntity"])) { const n = g.resolve(m, isProduct); if (n && isProduct(n)) add(n, { primary: true, variant: false }, main); }
  }
  // Groups before single products, so a variant also listed by itself keeps what its group says.
  const roots = g.roots.filter((r) => isProduct(r) && !isReference(r));
  for (const r of roots) if (r["hasVariant"] !== undefined) add(r, { primary: false, variant: false }, main);
  for (const r of roots) add(r, { primary: false, variant: false }, main);
  const nested: Read[] = [];
  for (const n of g.products) add(n, { primary: false, variant: false }, nested);
  return { main: once(main), nested: once(nested) };
}

// The same thing stated twice is one: alike in everything, or of one sku or GTIN, or one name at one address, with nothing else different.
function once(reads: Read[]): Read[] {
  const alike = together(reads, (r) => {
    const { name, gtin, brand, mpn, sku } = r.offer.identity;
    const code = gtinKey(gtin) ?? skuKey(sku);
    if (r.variant && code === undefined) return undefined;
    return JSON.stringify([foldName(name) || name, gtinKey(gtin), brandKey(brand), mpnKey(mpn), skuKey(sku), r.clash, code !== undefined ? "" : [pageKey(r.at), r.id, r.bare]]);
  });
  const spot = (r: Read) => (r.variant || r.group || r.bare || !r.named || r.own.length > 1 ? undefined : JSON.stringify([foldName(r.offer.identity.name), variantKey(r.own[0])]));
  return [(r: Read) => skuKey(r.offer.identity.sku), (r: Read) => gtinKey(r.offer.identity.gtin), spot].reduce((all, key) => together(all, key), alike);
}
function together(reads: Read[], key: (r: Read) => string | undefined): Read[] {
  const by = new Map<string, Read[]>();
  reads.forEach((r, i) => {
    const k = key(r) ?? `#${i}`;
    const same = by.get(k);
    if (same) same.push(r); else by.set(k, [r]);
  });
  return [...by.values()].flatMap((all) => (oneThing(all) ? [merge(all)] : all));
}

// A review block: the product's name again, without an offer. It adds its codes, and does not stand against the product.
// It is the page's own product unless it says otherwise, so it never joins one that stands at another address.
function foldBare(reads: Read[], url: unknown): Read[] {
  const joins = (b: Read, m: Read): boolean => {
    const [x, y] = [b.offer.identity, m.offer.identity];
    const [s, t] = [skuKey(x.sku), skuKey(y.sku)];
    if (b.clash || conflict(x, y) || (s !== undefined && t !== undefined && s !== t)) return false;
    const lacks = gtinKey(x.gtin) !== undefined && gtinKey(y.gtin) === undefined; // it would be given the GTIN: at the same address only
    if (m.variant && (lacks || (s !== undefined && t === undefined) || (mpnKey(x.mpn) !== undefined && mpnKey(y.mpn) === undefined))) return false;
    const here = b.at ?? url;
    const there = [...m.own, ...(m.at === undefined ? [] : [m.at])];
    return (there.length > 0 ? there : [url]).every((u) => here === u || (samePath(here, u, !lacks) && !otherVariant(String(u), here)));
  };
  const extra = (r: Read) => r.bare && !r.variant && !r.group && r.named;
  const kept = reads.filter((r) => !extra(r));
  const by = new Map<string, number[]>();
  const put = (r: Read, i: number) => { const k = foldName(r.offer.identity.name); const at = by.get(k); if (at) at.push(i); else by.set(k, [i]); };
  kept.forEach(put);
  for (const b of reads.filter(extra)) {
    const named = by.get(foldName(b.offer.identity.name)) ?? [];
    const mates = named.length > 20 ? [] : named.filter((i) => joins(b, kept[i] as Read));
    const mate = mates[0];
    if (mate === undefined) { kept.push(b); put(b, kept.length - 1); }
    else if (mates.length === 1 && !kept[mate]?.variant) kept[mate] = merge([kept[mate] as Read, b]);
  }
  return kept;
}

export function merge(all: Read[]): Read {
  const stated = all.some((r) => !r.bare) ? all.filter((r) => !r.bare) : all; // one without an offer adds only codes
  const first = stated[0] as Read;
  if (all.length === 1) return first;
  const terms = combine(stated.map((r) => r.offer));
  const identity = [...stated, ...all.filter((r) => !stated.includes(r))].reduceRight<Identity>((id, r) => ({ ...id, ...r.offer.identity, name: r.offer.identity.name || id.name }), { name: "" });
  if (terms.currency) identity.currency = terms.currency; else delete identity.currency;
  const own = [...new Map(stated.flatMap((r) => r.own).map((u) => [variantKey(u), u])).values()];
  const some = (k: "gtin" | "sku", key: (code: unknown) => string | undefined) => stated.some((r) => r.part?.[k] || key(r.offer.identity[k]) === undefined);
  return {
    ...first, lent: stated.flatMap((r) => r.lent), borrows: stated.some((r) => !r.borrows) ? undefined : (stated.find((r) => r.borrows === "several") ?? first).borrows, part: { gtin: some("gtin", gtinKey), sku: some("sku", skuKey) }, offer: { ...first.offer, ...terms, condition: terms.condition ?? "unstated", identity, url: own.length === 1 ? own[0] : undefined }, own, at: stated.find((r) => r.at)?.at,
    primary: all.some((r) => r.primary), clash: all.some((r) => r.clash), named: first.named || all.some((r) => r.named && sameName(r.offer.identity, identity)),
  };
}

/** Microdata, else the price meta tags: what a page says of its one product outside JSON-LD. */
function readTags(page: PageData): Read[] {
  const name = text(page.title, MAX_NAME);
  const read = (terms: Terms, codes: Codes, source: "micro" | "meta", several: boolean): Read => ({
    offer: { identity: identityOf(name ?? "", codes, undefined, terms.currency), price: terms.price, currency: terms.currency, stock: terms.stock, condition: "unstated", source },
    // With several, the page's title is the name of none of them.
    clash: codes.clash, named: name !== undefined && !several, distinct: false, bare: false, primary: false, variant: several, group: false, own: [], lent: [],
  });
  const groups = new Map<string, { terms: Terms[]; codes: Codes }>();
  let priced = false;
  for (const m of list(page.micro, MAX_MICRO)) {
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
  return [...groups.values()].map((x) => read(combine(x.terms), x.codes, "micro", groups.size > 1));
}

export function readPage(page: PageData): { reads: Read[]; nested: boolean } {
  try { return readAll(page); } catch (e) {
    if (e instanceof TooMuch) return { reads: [], nested: false };
    throw e;
  }
}

function readAll(page: PageData): { reads: Read[]; nested: boolean } {
  const read = readGraph(new Graph(typeof page.url === "string" ? page.url : "", page.ld));
  const main = foldBare(read.main, page.url);
  const only = main.length === 1 ? main[0] : undefined;
  // A group's or a variant's price in the tags would be "from", or another variant's.
  if (main.length > 0 && (!only?.bare || only.group || only.variant)) return { reads: main, nested: false };
  const tags = readTags(page);
  if (only) {
    // The page's one product, stated without any offer, with the page's one price.
    const tag = tags.length === 1 ? tags[0] : undefined;
    if (!tag || tag.clash || conflict(only.offer.identity, tag.offer.identity)) return { reads: main, nested: false };
    const identity = { ...tag.offer.identity, ...only.offer.identity, name: only.named ? only.offer.identity.name : tag.offer.identity.name };
    return { reads: [{ ...only, offer: { ...tag.offer, identity, condition: only.offer.condition, url: only.offer.url }, named: only.named || tag.named }], nested: false };
  }
  return tags.length > 0 ? { reads: tags, nested: false } : { reads: read.nested, nested: true };
}

/** Whether all of these are one thing: no two names or codes differ, and variants have a code in common. */
export function oneThing(reads: Read[]): boolean {
  const ids = reads.map((r) => r.offer.identity);
  const gtins = ids.map((i) => gtinKey(i.gtin));
  const skus = ids.map((i) => skuKey(i.sku));
  const atMostOne = (xs: (string | undefined)[]) => new Set(xs.filter((x) => x !== undefined)).size <= 1;
  if (![gtins, skus, ids.map((i) => mpnKey(i.mpn)), ids.map((i) => brandKey(i.brand)), ids.map((i) => foldName(i.name) || undefined)].every(atMostOne)) return false;
  if (reads.length === 1) return true;
  const shared = (xs: (string | undefined)[]) => xs.every((x) => x !== undefined);
  if (shared(gtins) || shared(skus)) return true;
  if (new Set(reads.map((r) => r.bare)).size > 1 || !reads.every((r) => !r.variant && r.named)) return false;
  // One name, and one address they all state: one thing, whichever nodes say it.
  if (shared(reads.map((r) => variantKey(r.own[0]))) && atMostOne(reads.flatMap((r) => r.own.map(variantKey)))) return true;
  // The same name at two addresses, as two nodes, or once without an offer is two things unless a code says otherwise.
  if (!atMostOne(reads.map((r) => pageKey(r.at))) || !atMostOne(reads.map((r) => r.id))) return false;
  const links = [...new Map(reads.flatMap((r) => r.own).map((u) => [variantKey(u), u])).values()];
  return links.length <= 20 && !links.some((x, i) => links.slice(i + 1).some((y) => otherVariant(x, y)));
}
