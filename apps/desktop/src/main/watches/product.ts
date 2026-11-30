// Which product a page is of, and what it offers. The wrong product or the wrong variant is the worst outcome, so
// whatever is not plain gives null, a list of variants to choose from, or "no". Everything here comes from a page:
// the work is bounded, nothing throws, and a page that is too much to read whole gives nothing rather than half.

import { brandKey, conflict, foldCode, foldName, gtinKey, labelledCode, sameGtin, sameMpn, sameName, sameSku, skuKey } from "./codes.js";
import { MAX_URL, merge, oneThing, otherVariant, pageKey, readPage, split, variantKey, type Offer, type PageData, type Read } from "./structured.js";
import type { Identity } from "./types.js";

export { labelledCode, validGtin } from "./codes.js";
export type { Offer, PageData } from "./structured.js";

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

/** What the page offers: JSON-LD, else microdata, else the price tags. Products in lists and carousels only where there is nothing else. */
export function offers(page: PageData): Offer[] {
  return readPage(page).reads.map((r) => r.offer);
}

// ---- The page's product ----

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
