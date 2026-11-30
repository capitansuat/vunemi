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
export interface Offer { identity: Identity; price: number | null; currency: string | null; stock: "in" | "out" | "unknown"; condition: "new" | "used" | "unstated"; source: "ld" | "micro" | "meta"; /** Its own address, where it states one. */ url?: string }

const MAX_LD = 2_000_000; // characters of structured data
const MAX_NODES = 50_000;
const MAX_DEPTH = 40;
const MAX_WORK = 20_000; // references followed and offers read
const MAX_MICRO = 2_000;
const MAX_VALUES = 50; // values of one property (names, codes, conditions)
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

// Case, accents, Turkish i/ı, spaces and punctuation aside. What tells two products apart stays: "S24+" is not "S24",
// "Watch ♂" is not "Watch ♀", and "1.5 L" is not "15 L".
function foldName(name: unknown): string {
  if (typeof name !== "string" || name.length > MAX_NAME) return "";
  const s = lower(name.replace(/[™®©℠|`´^~=]/g, " ").replace(/[\ufe0e\ufe0f]/g, "")).replace(/×/g, "x").replace(/(?<=\d)[^\p{L}\p{N}\p{S}]+(?=\d)/gu, (m) => (m === "." || m === "," ? "." : m.trim() === "/" ? "/" : "_"));
  const out = s.replace(/(?<!\d)[./_]|[./_](?!\d)|[^\p{L}\p{M}\p{N}\p{S}#%./_]/gu, "");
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

// Two codes of one kind that differ: on a page, not the watch's product, whatever else is equal.
function conflict(a: Identity, b: Identity): boolean {
  const differ = (x: string | undefined, y: string | undefined) => x !== undefined && y !== undefined && x !== y;
  return differ(gtinKey(a.gtin), gtinKey(b.gtin)) || differ(brandKey(a.brand), brandKey(b.brand)) || differ(mpnKey(a.mpn), mpnKey(b.mpn));
}
const sameGtin = (a: Identity, b: Identity) => gtinKey(a.gtin) !== undefined && gtinKey(a.gtin) === gtinKey(b.gtin);
const sameMpn = (a: Identity, b: Identity) =>
  brandKey(a.brand) !== undefined && brandKey(a.brand) === brandKey(b.brand) && mpnKey(a.mpn) !== undefined && mpnKey(a.mpn) === mpnKey(b.mpn);
const sameSku = (a: Identity, b: Identity) => skuKey(a.sku) !== undefined && skuKey(a.sku) === skuKey(b.sku);
const sameName = (a: Identity, b: Identity) => foldName(a.name) !== "" && foldName(a.name) === foldName(b.name);

/**
 * "code" is proof. "no": two GTINs, or two brands of which neither name holds the other. "name": no code decides, and the
 * names, which need not be equal, are for the model.
 */
export function sameProduct(a: Identity, b: Identity): "code" | "name" | "no" {
  if (sameGtin(a, b)) return "code";
  if (gtinKey(a.gtin) !== undefined && gtinKey(b.gtin) !== undefined) return "no";
  const [x, y] = [brandKey(a.brand), brandKey(b.brand)];
  if (x !== undefined && y !== undefined && !x.includes(y) && !y.includes(x)) return "no";
  return sameMpn(a, b) ? "code" : "name";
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

function parseBlock(block: string): unknown {
  const bare = block.replace(/^\s*(?:\/\/\s*)?(?:<!--|<!\[CDATA\[)/, "").replace(/(?:\/\/\s*)?(?:-->|\]\]>)\s*$/, "");
  for (const s of [bare, unescape(bare)]) {
    try { return JSON.parse(s); } catch { /* broken: as if it were not there */ }
  }
  return undefined;
}

// ---- Addresses ----

const TRACKING = /^(?:utm_.*|gclid|gclsrc|dclid|gbraid|wbraid|fbclid|msclkid|yclid|srsltid|igshid|mc_cid|mc_eid|_ga|_gl|_pos|_sid|_ss|_psq)$/i;
interface Split { page: string; last: string; params: Map<string, string>; hash: string }
/** An address in parts, without what does not say which page it is: http or https, www, a last slash, tracking. */
function split(url: unknown): Split | undefined {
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
function pageKey(url: unknown): string | undefined {
  const s = split(url);
  return s && `${s.page}?${[...s.params].map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).sort().join("&")}`;
}
/** Equal for two addresses of one variant: a fragment may tell variants apart. */
const variantKey = (url: string | undefined) => (url === undefined ? undefined : `${pageKey(url)}${split(url)?.hash ?? ""}`);
const sameHost = (x: Split, y: Split) => x.page.split("/")[0] === y.page.split("/")[0];
/** One path on one host; `loose`: or one last part of it, as in a collection or under a language. */
function samePath(a: unknown, b: unknown, loose: boolean): boolean {
  const [x, y] = [split(a), split(b)];
  return x !== undefined && y !== undefined && (x.page === y.page || (loose && sameHost(x, y) && x.last.toLowerCase() === y.last.toLowerCase()));
}

// Parameters that choose a variant; never a language, a currency or a country, which one page may state several ways.
const VARIANT_KEYS = /^(?:(?:sku|pid|product|item|variant|variation|article|artikel)(?:id|code)?|id|ean13?|gtin13?|upc|mpn|model|style|option\d*|colou?r|couleur|farbe|renk|cor|colore|size|beden|taille|gr(?:oe|ö)(?:ss|ß)e|talla|taglia|tamanho|material|attribute.*|dwvar.*)$/;
/** Whether `url` is another variant of the page at `ref`: the same page with another value of the same parameter. */
function otherVariant(url: string, ref: unknown): boolean {
  if (!samePath(url, ref, true)) return false;
  const [x, y] = [split(url)?.params, split(ref)?.params];
  return [...(y ?? [])].some(([k, v]) => VARIANT_KEYS.test(k.toLowerCase().replace(/[_-]/g, "")) && x?.has(k) === true && x.get(k) !== v);
}

// ---- Offers ----

type Stock = Offer["stock"];
type Condition = Offer["condition"];
interface Terms { price: number | null; currency: string | null; stock: Stock; condition?: Condition }
interface Codes { gtin?: string; clash: boolean; sku?: string; mpn?: string }
/** One offer's terms, with the codes, name and address it states itself. */
interface Seller extends Terms { codes: Codes; name?: string; url?: string }
interface Read {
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
function specKind(s: Node): "plain" | "aside" | "unclear" {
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
      bare: offers.length === 0, primary: place.primary, variant: place.variant || several, group, at: several ? links[0] : url ?? links[0], id: g.idOf(n), own: stands,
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

// The same thing stated twice is one: alike in everything, or of one sku or GTIN with nothing else different.
function once(reads: Read[]): Read[] {
  const alike = together(reads, (r) => {
    const { name, gtin, brand, mpn, sku } = r.offer.identity;
    const code = gtinKey(gtin) ?? skuKey(sku);
    if (r.variant && code === undefined) return undefined;
    return JSON.stringify([foldName(name) || name, gtinKey(gtin), brandKey(brand), mpnKey(mpn), skuKey(sku), r.clash, code !== undefined ? "" : [pageKey(r.at), r.id, r.bare]]);
  });
  return [(r: Read) => skuKey(r.offer.identity.sku), (r: Read) => gtinKey(r.offer.identity.gtin)].reduce((all, key) => together(all, key), alike);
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

function merge(all: Read[]): Read {
  const stated = all.some((r) => !r.bare) ? all.filter((r) => !r.bare) : all; // one without an offer adds only codes
  const first = stated[0] as Read;
  if (all.length === 1) return first;
  const terms = combine(stated.map((r) => r.offer));
  const identity = [...stated, ...all.filter((r) => !stated.includes(r))].reduceRight<Identity>((id, r) => ({ ...id, ...r.offer.identity, name: r.offer.identity.name || id.name }), { name: "" });
  if (terms.currency) identity.currency = terms.currency; else delete identity.currency;
  const own = [...new Map(stated.flatMap((r) => r.own).map((u) => [variantKey(u), u])).values()];
  return {
    ...first, offer: { ...first.offer, ...terms, condition: terms.condition ?? "unstated", identity, url: own.length === 1 ? own[0] : undefined }, own, at: stated.find((r) => r.at)?.at,
    primary: all.some((r) => r.primary), clash: all.some((r) => r.clash), named: first.named || all.some((r) => r.named && sameName(r.offer.identity, identity)),
  };
}

/** Microdata, else the price meta tags: what a page says of its one product outside JSON-LD. */
function readTags(page: PageData): Read[] {
  const name = text(page.title, MAX_NAME);
  const read = (terms: Terms, codes: Codes, source: "micro" | "meta", several: boolean): Read => ({
    offer: { identity: identityOf(name ?? "", codes, undefined, terms.currency), price: terms.price, currency: terms.currency, stock: terms.stock, condition: "unstated", source },
    // With several, the page's title is the name of none of them.
    clash: codes.clash, named: name !== undefined && !several, distinct: false, bare: false, primary: false, variant: several, group: false, own: [],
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

function readPage(page: PageData): { reads: Read[]; nested: boolean } {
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
  if (shared(gtins) || shared(skus)) return true;
  // The same name at two addresses, as two nodes, or once without an offer is two things unless a code says otherwise.
  if (!atMostOne(reads.map((r) => pageKey(r.at))) || !atMostOne(reads.map((r) => r.id)) || new Set(reads.map((r) => r.bare)).size > 1) return false;
  return reads.every((r) => !r.variant && r.named);
}

// Query parameters that name the product itself; "from", "ref", "page" and "qty" do not.
const CODE_KEYS = new Set("sku skuid skucode pid productid prodid product productcode itemid item itemcode article articleid artikel gtin gtin13 ean ean13 upc barcode mpn variant variantid id code".split(" "));

interface Address { segments: string[]; values: string[]; last: string }
function addressOf(url: unknown): Address {
  const at: Address = { segments: [], values: [], last: "" };
  if (typeof url !== "string" || url.length > MAX_URL) return at;
  try {
    const u = new URL(url);
    const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
    const clean = (s: string) => s.trim().toLowerCase().replace(/\.(?:html?|aspx?|php)$/, "");
    at.segments = u.pathname.split("/").map((s) => clean(decode(s))).filter(Boolean);
    at.last = at.segments.at(-1) ?? "";
    at.values = [...u.searchParams].filter(([k]) => CODE_KEYS.has(k.toLowerCase().replace(/[_-]/g, ""))).map(([, v]) => clean(v)).filter(Boolean);
  } catch { /* not an address */ }
  return at;
}

const WORD = /[\p{L}\p{N}]/u;
/**
 * Whether the address holds this code: a short one, or one without a digit, only as the whole last segment; a longer one
 * also between non-letters and non-digits. `longer`: another code starts with this one, so text after it may be the rest of that.
 */
function inAddress(code: string, at: Address, longer: boolean): boolean {
  if (at.last === code) return true;
  if (code.length < 5) return false;
  if (at.values.includes(code)) return true;
  if (!/\d/.test(code)) return false;
  const inside = (part: string, x: string) => {
    for (let i = part.indexOf(x); i >= 0; i = part.indexOf(x, i + 1)) {
      const end = i + x.length;
      if (!WORD.test(part[i - 1] ?? " ") && !WORD.test(part[end] ?? " ") && !(longer && WORD.test(part.slice(end)))) return true;
    }
    return false;
  };
  const squashed = foldCode(code);
  return [...at.segments, ...at.values].some((p) => inside(p, code) || (squashed.length >= 5 && squashed !== code && inside(p, squashed)));
}

/** The only one that states the page's address as its own; not where fragments tell addresses apart. */
function atUrl(reads: Read[], url: unknown): Read | undefined {
  const key = pageKey(url);
  const links = (r: Read) => (r.at === undefined ? r.own : [...r.own, r.at]);
  const own = key === undefined ? [] : reads.filter((r) => links(r).some((u) => pageKey(u) === key));
  const hash = (r: Read) => new Set(links(r).map((u) => split(u)?.hash ?? ""));
  const [pick] = own;
  if (own.length !== 1 || !pick) return undefined;
  const mine = hash(pick);
  return reads.every((r) => [...hash(r)].every((h) => mine.has(h))) || mine.has("") ? pick : undefined;
}
/** Whether it is another variant than the one at these addresses. */
const elsewhere = (r: Read, refs: unknown[]) =>
  refs.some((ref) => ref !== undefined && r.own.some((u) => otherVariant(u, ref)) && !r.own.some((u) => pageKey(u) === pageKey(ref)));

/**
 * Adds its address to the identity of each that nothing else tells from the others: a code all of them state and only it
 * has, or a name of its own. What the others lack tells nothing once only they are left.
 */
function placed(reads: Read[]): (r: Read) => Offer {
  const counts = [(r: Read) => gtinKey(r.offer.identity.gtin), (r: Read) => skuKey(r.offer.identity.sku), (r: Read) => foldName(r.offer.identity.name)].map((key) => {
    const of = new Map<string | undefined, number>();
    for (const r of reads) of.set(key(r), (of.get(key(r)) ?? 0) + 1);
    return { key, of };
  });
  return (r) => {
    const [gtin, sku, name] = counts.map(({ key, of }) => key(r) !== undefined && of.get(key(r)) === 1 && !of.has(undefined));
    const told = gtin || sku || (name && r.distinct);
    return reads.length < 2 || told || r.offer.url === undefined ? r.offer : { ...r.offer, identity: { ...r.offer.identity, at: r.offer.url } };
  };
}

/** Those of them whose GTIN, sku or manufacturer number is in the address. */
function inUrl(reads: Read[], url: unknown): Read[] {
  const at = addressOf(url);
  const codesOfRead = ({ offer: { identity: i } }: Read) => [i.gtin, i.sku, i.mpn].filter((c) => c !== undefined).map((c) => c.toLowerCase());
  const keys = [...new Set(reads.flatMap(codesOfRead).map(foldCode))].sort();
  const longer = new Set(keys.filter((k, i) => keys[i + 1]?.startsWith(k))); // sorted, a code comes right before those it starts
  return reads.filter((r) => codesOfRead(r).some((c) => inAddress(c, at, longer.has(foldCode(c)))));
}

const hostOf = (url: unknown) => { try { return new URL(String(url)).hostname.replace(/^www\./, ""); } catch { return undefined; } };

/**
 * The page's product: the watch's (`identity`), or the only one, or the one whose code is in the address or whose address this is. Several and
 * nothing to choose by: `variants` without an identity, null with one.
 * `home`: the address the identity was read from. A sku means nothing outside its shop, so without `home` an equal sku
 * is no match, and a different one still rules a name match out.
 * `identity.at` is set where only its address tells a variant; with it, only what states that address is accepted. Without
 * it, a variant's address counts only where the page is still at `home`, and one that states another variant's address than
 * `home` or the page's is not returned, unless the watch's code or name tells it from the others.
 */
export function mainOffer(page: PageData, identity?: Identity, home?: string): Offer | { variants: Offer[] } | null {
  const { reads, nested } = readPage(page);
  if (reads.length === 0) return null;
  const refs = [home, page.url];
  if (!identity) {
    const found = findOwn(page, reads, nested);
    const place = placed(reads);
    if (found && !elsewhere(found.read, refs)) return found.byAddress ? place(found.read) : found.read.offer;
    // A lone product in a list is not the page's own, nor a lone variant of another address.
    return reads.length > 1 ? { variants: reads.map(place) } : null;
  }
  if (identity.at !== undefined) {
    const at = variantKey(identity.at);
    const there = split(identity.at) ? reads.filter((r) => r.own.some((u) => variantKey(u) === at)) : [];
    const found = there.length > 0 && oneThing(there) ? merge(there) : undefined;
    return (found && findIdentity(page, [found], nested, identity, home, found)?.offer) ?? null;
  }
  const found = findIdentity(page, reads, nested, identity, home);
  if (!found) return null;
  const atHome = home !== undefined && hostOf(home) === hostOf(page.url);
  // Its own code or name outweighs its address, where those on the page do tell its variants apart; so does the shop's sku for a single product.
  const tells = (same: (a: Identity, b: Identity) => boolean, key: (i: Identity) => string | undefined) =>
    same(identity, found.offer.identity) && found.variant && reads.some((r) => r.variant && key(r.offer.identity) !== undefined && !same(identity, r.offer.identity));
  const told = tells(sameGtin, (i) => gtinKey(i.gtin)) || (found.named && tells(sameName, (i) => foldName(i.name) || undefined)) ||
    (atHome && (tells(sameSku, (i) => skuKey(i.sku)) || (!found.variant && sameSku(identity, found.offer.identity))));
  return told || !elsewhere(found, refs) ? found.offer : null;
}

/** Without an identity. `byAddress`: chosen among several by its own address. */
function findOwn(page: PageData, reads: Read[], nested: boolean): { read: Read; byAddress: boolean } | undefined {
  if (!nested && oneThing(reads)) return { read: merge(reads), byAddress: false };
  const coded = inUrl(reads, page.url);
  const stated = atUrl(reads, page.url);
  // The variant at this very address, unless a code in the address is another's.
  const addressed = !stated ? coded : coded.includes(stated) ? [stated] : [...coded, stated];
  const primary = reads.filter((r) => r.primary);
  // The address must not name something other than what the page says it is about.
  if (primary.length === 0 || addressed.every((r) => r.primary)) {
    if (primary.length > 0 && oneThing(primary)) return { read: merge(primary), byAddress: false };
    if (addressed.length > 0 && oneThing(addressed)) return { read: merge(addressed), byAddress: stated !== undefined };
  }
  return undefined;
}

function findIdentity(page: PageData, reads: Read[], nested: boolean, identity: Identity, home: string | undefined, at?: Read): Read | undefined {
  const gtin = gtinKey(identity.gtin);
  const atHome = home === undefined ? undefined : hostOf(home) !== undefined && hostOf(home) === hostOf(page.url);
  const of = (test: (a: Identity, b: Identity) => boolean, from: Read[]) => from.filter((r) => test(identity, r.offer.identity));
  const bySku = (from: Read[]) => (atHome ? of(sameSku, from) : []);
  const byName = (from: Read[]) => of(sameName, from).filter((r) => r.named);
  const otherSku = (r: Read) => atHome !== false && skuKey(identity.sku) !== undefined && skuKey(r.offer.identity.sku) !== undefined && !sameSku(identity, r.offer.identity);
  const here = home === undefined || (pageKey(home) !== undefined && pageKey(home) === pageKey(page.url));
  const stated = at ?? (here ? atUrl(reads, page.url) : undefined);
  const byUrl = (from: Read[]) => (stated && from.includes(stated) && !otherSku(stated) ? [stated] : []);
  // Those that match, when they are one thing; else the one of them the sku, the name or the address tells apart.
  const settle = (matched: Read[]): Read | undefined => {
    for (const some of [matched, bySku(matched), byName(matched), byUrl(matched)]) if (some.length > 0 && oneThing(some)) return merge(some);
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
  // One manufacturer number may cover several colours: not another sku of the same shop, and a variant also needs its sku, name or address.
  const mpn = of(sameMpn, rest).filter((r) => !otherSku(r));
  const byMpn = [...new Set([...mpn.filter((r) => !r.variant), ...bySku(mpn), ...byName(mpn), ...byUrl(mpn)])];
  if (byMpn.length > 0) return settle(byMpn);
  const sku = bySku(rest);
  if (sku.length > 0) return settle(sku);
  const named = nested ? [] : byName(rest).filter((r) => !otherSku(r));
  if (named.length > 0) return oneThing(named) ? merge(named) : undefined;
  // Its address, under a name that may be lent by its group: the address tells the variants apart.
  return nested ? undefined : byUrl(of(sameName, rest))[0];
}
