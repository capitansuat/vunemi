// Which product a page is of, and what it offers. The wrong product or the wrong variant is the worst outcome, so
// whatever is not plain gives null, a list of variants to choose from, or "no". Everything here comes from a page:
// the work is bounded, nothing throws, and a page that is too much to read whole gives nothing rather than half.

import { brandKey, conflict, foldCode, foldName, gtinKey, labelledCode, mpnKey, sameGtin, sameMpn, sameName, sameSku, skuKey } from "./codes.js";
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

// In `identity.at`, for one of several that nothing tells from the others and that states no address only it has: addresses
// no page states. It is read again by its name and codes as they were, where one of these is only its own.
const NOWHERE = "about:blank";
/** The same, where its offer states its code itself: one that has it only from their product may be another of the product's offers. */
const NOWHERE_OWN = "about:blank#offer";
/** Where none is: it can never be told. */
const NEVER = "about:blank#none";

/**
 * Adds its address to the identity of what nothing else tells from the rest: a GTIN or sku all of them state and only it
 * has, or a name of its own; not where one of its codes is another's too, or may be lent to another by their product. What
 * the others lack tells nothing once only they are left.
 */
function placed(reads: Read[]): (parts: Read[], whole: Read) => Offer {
  const count = (keys: (r: Read) => (string | undefined)[]) => {
    const of = new Map<string | undefined, number>();
    for (const r of reads) for (const k of new Set(keys(r))) of.set(k, (of.get(k) ?? 0) + 1);
    /** How many others have it. */
    const others = (parts: Read[], k: string | undefined) => (of.get(k) ?? 0) - parts.filter((r) => keys(r).includes(k)).length;
    return { key: (r: Read) => keys(r)[0], others, alone: (parts: Read[], r: Read) => keys(r)[0] !== undefined && others(parts, undefined) === 0 && others(parts, keys(r)[0]) === 0 };
  };
  // What one part of it lacks, it lacks too.
  const gtin = count((r) => [gtinKey(r.offer.identity.gtin), ...(r.part?.gtin ? [undefined] : [])]);
  const sku = count((r) => [skuKey(r.offer.identity.sku), ...(r.part?.sku ? [undefined] : [])]);
  const mpn = count(({ offer: { identity: i } }) => [brandKey(i.brand) && mpnKey(i.mpn) ? `${brandKey(i.brand)} ${mpnKey(i.mpn)}` : undefined]);
  const name = count((r) => [foldName(r.offer.identity.name)]);
  const links = count((r) => [...r.own, ...r.lent].map(variantKey));
  return (parts, whole) => {
    const { offer } = whole;
    if (parts.length === reads.length) return offer;
    const codes = [gtin, sku].filter((c) => c.key(whole) !== undefined);
    const shared = codes.some((c) => c.others(parts, c.key(whole)) > 0);
    const unnamed = whole.variant && codes.length > 0; // the name of one of several counts only where no code may be lent
    const named = whole.distinct && !unnamed && name.alone(parts, whole);
    if (!shared && ((named && !(mpn.key(whole) !== undefined && mpn.others(parts, mpn.key(whole)) > 0)) || codes.some((c) => c.alone(parts, whole)))) return offer;
    const { url } = offer;
    if (url !== undefined && links.others(parts, variantKey(url)) === 0) return { ...offer, identity: { ...offer.identity, at: url } };
    const again = whole.borrows !== "several" && (named || codes.some((c) => c.others(parts, c.key(whole)) === 0));
    return { ...offer, identity: { ...offer.identity, at: !again ? NEVER : whole.borrows ? NOWHERE : NOWHERE_OWN } };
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
 * `identity.at` is set where only its address tells a variant; with it, only what states that address is accepted. Where
 * it states none that tells it, only what states the same name and codes, and has a GTIN or the shop's sku, is. Without
 * `at`, a variant's address counts only where the page is still at `home`, and one that states another variant's address
 * than `home` or the page's is not returned, unless the watch's code or name tells it from the others; nor is, in the
 * watch's shop, one that lacks a code the watch has (`mayLack`).
 */
export function mainOffer(page: PageData, identity?: Identity, home?: string): Offer | { variants: Offer[] } | null {
  const { reads, nested } = readPage(page);
  if (reads.length === 0) return null;
  const refs = [home, page.url];
  if (!identity) {
    const found = findOwn(page, reads, nested);
    const place = placed(reads);
    if (found) {
      const read = merge(found);
      if (!elsewhere(read, refs)) return place(found, read);
    }
    // A lone product in a list is not the page's own, nor a lone variant of another address.
    return reads.length > 1 ? { variants: reads.map((r) => place([r], r)) } : null;
  }
  if (identity.at === NOWHERE || identity.at === NOWHERE_OWN) return nested ? null : asStated(page, reads, identity, home);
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

/** Without an identity: what is stated of the one that is the page's. */
function findOwn(page: PageData, reads: Read[], nested: boolean): Read[] | undefined {
  if (!nested && oneThing(reads)) return reads;
  const coded = inUrl(reads, page.url);
  const stated = atUrl(reads, page.url);
  // The variant at this very address, unless a code in the address is another's.
  const addressed = !stated ? coded : coded.includes(stated) ? [stated] : [...coded, stated];
  const primary = reads.filter((r) => r.primary);
  // The address must not name something other than what the page says it is about.
  if (primary.length === 0 || addressed.every((r) => r.primary)) {
    if (primary.length > 0 && oneThing(primary)) return primary;
    if (addressed.length > 0 && oneThing(addressed)) return addressed;
  }
  return undefined;
}

/** One of several whose codes the others may lack: what states just its name and codes. */
function asStated(page: PageData, reads: Read[], identity: Identity, home: string | undefined): Offer | null {
  const own = gtinKey(identity.gtin) ?? (home !== undefined && hostOf(home) === hostOf(page.url) ? skuKey(identity.sku) : undefined);
  const same = reads.filter(({ borrows, offer: { identity: i } }) => !(borrows && identity.at === NOWHERE_OWN) && sameName(identity, i) && !conflict(identity, i) &&
    gtinKey(identity.gtin) === gtinKey(i.gtin) && skuKey(identity.sku) === skuKey(i.sku) && mpnKey(identity.mpn) === mpnKey(i.mpn));
  return own !== undefined && same.length > 0 && oneThing(same) ? merge(same).offer : null;
}

/**
 * Of the shop the watch is of (`home`; unknown counts as it): whether what was found may lack a code the watch has. Where
 * codes tell variants apart, the one without is another. Not so the page's one product, with another of the codes or
 * plainly at the watch's address; nor a variant that states that very address, where the watch has no other code than a GTIN.
 */
function mayLack(page: PageData, reads: Read[], nested: boolean, identity: Identity, home: string | undefined, found: Read): boolean {
  const i = found.offer.identity;
  const sole = !nested && oneThing(reads) && !reads.some((r) => r.variant || r.group);
  const gtin = gtinKey(identity.gtin) !== undefined && gtinKey(i.gtin) === undefined && !(sole && gtinKey(labelledCode(page.whole) ?? undefined) === gtinKey(identity.gtin));
  const others = (skuKey(identity.sku) !== undefined && skuKey(i.sku) === undefined) || (mpnKey(identity.mpn) !== undefined && mpnKey(i.mpn) === undefined);
  if (!gtin && !others) return true;
  if (sole && (sameGtin(identity, i) || (home !== undefined && sameSku(identity, i)))) return true;
  const at = pageKey(home ?? page.url);
  if (at === undefined || at !== pageKey(page.url)) return false;
  if (sole) return home === undefined ? found.own.length === 0 : found.own.every((u) => variantKey(u) === at);
  return !nested && gtinKey(identity.gtin) !== undefined && skuKey(identity.sku) === undefined && mpnKey(identity.mpn) === undefined && found.own.some((u) => pageKey(u) === at);
}

function findIdentity(page: PageData, reads: Read[], nested: boolean, identity: Identity, home: string | undefined, at?: Read): Read | undefined {
  const found = matching(page, reads, nested, identity, home, at);
  const otherShop = home !== undefined && hostOf(home) !== hostOf(page.url);
  return found && (otherShop || mayLack(page, reads, nested, identity, home, found)) ? found : undefined;
}

function matching(page: PageData, reads: Read[], nested: boolean, identity: Identity, home: string | undefined, at?: Read): Read | undefined {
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
    if (matched.length > 0) return settle(matched.filter((r) => !otherSku(r))); // one GTIN may be on several, sloppily: not another sku of the same shop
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
