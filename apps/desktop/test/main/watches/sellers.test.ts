import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChatModel, ChatRequest } from "@vunemi/agent-core";
import { setLocale } from "@vunemi/i18n";
import type { PageData } from "../../../src/main/watches/product.js";
import type { ReadResult } from "../../../src/main/watches/reader.js";
import { acceptCandidate, applySwitch, candidateEvent, findSellers, lookAtSource, refuseCandidate, resultsOf, sellerOf, undoSwitch, type SellerDeps } from "../../../src/main/watches/sellers.js";
import { findPrices } from "../../../src/main/watches/money.js";
import type { PriceCondition, Watch } from "../../../src/main/watches/types.js";

const DAY = 24 * 3_600_000;
const T0 = new Date(2026, 10, 30, 8, 0).getTime();
const GTIN = "2000000000015";
const OTHER_GTIN = "2000000000022";
const THIRD_GTIN = "2000000000039";
const HOME = "https://shop.example/p/lamp";
const usage = { promptTokens: null, completionTokens: null, ttftMs: null, tokensPerSec: null };

const page = (more: Partial<PageData> = {}): PageData => ({ url: HOME, title: "Lumo Desk Lamp", status: 200, markdown: "", whole: "", ld: [], micro: [], meta: {}, links: [], hasPassword: false, ...more });

interface Sold { name?: string; gtin?: string; brand?: string; mpn?: string; price?: number; currency?: string; stock?: string; condition?: string | null; whole?: string }
/** A seller's page that states the product. */
const sold = (url: string, s: Sold = {}): PageData => page({
  url, whole: s.whole ?? "",
  ld: [JSON.stringify({
    "@context": "https://schema.org", "@type": "Product", name: s.name ?? "Lumo Desk Lamp",
    ...(s.gtin !== "" && { gtin13: s.gtin ?? GTIN }), ...(s.brand && { brand: { "@type": "Brand", name: s.brand } }), ...(s.mpn && { mpn: s.mpn }),
    offers: { "@type": "Offer", price: s.price ?? 520, priceCurrency: s.currency ?? "GBP", availability: `https://schema.org/${s.stock ?? "InStock"}`, ...(s.condition !== null && { itemCondition: `https://schema.org/${s.condition ?? "NewCondition"}` }) },
  })],
});
const wrapped = (url: string) => `https://duckduckgo.com/l/?uddg=${encodeURIComponent(url)}&rut=abc`;
const results = (urls: string[]): PageData => page({ url: "https://duckduckgo.com/?q=x", links: urls.map((u) => ({ href: wrapped(u), text: "A result", main: true })) });

const watch = (more: Partial<Watch> = {}, condition: PriceCondition = { when: "below", target: 500 }): Watch => ({
  id: "w1", title: "Lamp", spec: { kind: "price", url: HOME, condition }, schedule: { kind: "hourly", every: 1 }, enabled: true, createdAt: T0,
  identity: { name: "Lumo Desk Lamp", gtin: GTIN, sku: "LUMO-1", currency: "GBP" },
  last: { price: null, currency: "GBP", stock: "out", gone: true }, lastReported: { price: 549, currency: "GBP", stock: "in" }, known: { price: 549, currency: "GBP" }, met: false,
  failures: 0, outStreak: 2, sources: [], refused: [], events: [], ...more,
});

let pages: Map<string, PageData | ReadResult>;
let reads: string[];
let asked: ChatRequest[];
let says: unknown;
let blocked: string[];

const model: ChatModel = {
  id: "fake:sellers",
  async chat(req) { asked.push(req); return { text: JSON.stringify(says), toolCalls: [], usage }; },
};

function deps(more: Partial<SellerDeps> = {}): SellerDeps {
  return {
    async read(url) {
      reads.push(url);
      const p = url.startsWith("https://duckduckgo.com/") ? pages.get("search") : pages.get(url);
      if (!p) return { unread: "gone" };
      return "status" in p ? { page: p } : p;
    },
    model, free: () => true, blocked: (host) => blocked.some((b) => host === b || host.endsWith(`.${b}`)), now: T0, signal: new AbortController().signal, ...more,
  };
}
/** The search finds these pages, in this order. */
function found(...list: [string, PageData | ReadResult][]): void {
  pages = new Map([["search", results(list.map(([u]) => u))], ...list]);
}

beforeEach(() => { setLocale("en"); pages = new Map(); reads = []; asked = []; says = { differs: "", same: "same" }; blocked = []; });
afterEach(() => setLocale("tr"));

const A = "https://www.alpha.example/lamp";
const B = "https://beta.example/item/77";

describe("other sellers", () => {
  it("switch on an equal GTIN, in stock, new, https, the same currency and at least half the price", async () => {
    found([A, sold(A, { price: 520 })]);
    const r = await findSellers(watch(), deps());
    expect(r).toMatchObject({ switch: { url: A, price: 520, currency: "GBP", condition: "new", stock: "in" } });
    expect(asked).toHaveLength(0);
    expect(reads[0]).toBe(`https://duckduckgo.com/?q=${GTIN}`);
  });

  it("at exactly half the last price still switches; under half asks", async () => {
    found([A, sold(A, { price: 274.5 })]);
    expect(await findSellers(watch(), deps())).toHaveProperty("switch");
    found([A, sold(A, { price: 274.49 })]);
    expect(await findSellers(watch(), deps())).toMatchObject({ candidate: { url: A, why: ["cheap"], price: 274.49 } });
  });

  it("asks where the condition is used or not stated", async () => {
    found([A, sold(A, { condition: "RefurbishedCondition" })]);
    expect(await findSellers(watch(), deps())).toMatchObject({ candidate: { why: ["used"] } });
    found([A, sold(A, { condition: null })]);
    expect(await findSellers(watch(), deps())).toMatchObject({ candidate: { why: ["unstated"], name: "Lumo Desk Lamp" } });
  });

  it("finds nothing out of stock, in another currency, over http or at a blocked host", async () => {
    found([A, sold(A, { stock: "OutOfStock" })]);
    expect(await findSellers(watch(), deps())).toEqual({ none: true });
    found([A, sold(A, { currency: "EUR" })]);
    expect(await findSellers(watch(), deps())).toEqual({ none: true });
    const plain = "http://alpha.example/lamp";
    found([plain, sold(plain)]);
    reads = [];
    expect(await findSellers(watch(), deps())).toEqual({ none: true });
    expect(reads).toHaveLength(1); // an http result is not even opened
    const dotted = "https://alpha.example./lamp";
    found([dotted, sold(dotted)]);
    reads = [];
    expect(await findSellers(watch(), deps())).toEqual({ none: true });
    expect(reads).toHaveLength(1);
    found([A, sold(A)]);
    blocked = ["alpha.example"];
    reads = [];
    expect(await findSellers(watch(), deps())).toEqual({ none: true });
    expect(reads).toHaveLength(1); // not even opened
  });

  it("brand and manufacturer number never switch by itself, even when the model says it is the same; different is nothing (R54)", async () => {
    const w = watch({ identity: { name: "Lumo Desk Lamp", brand: "Lumo", mpn: "LDL-200", currency: "GBP" } });
    found([A, sold(A, { gtin: "", brand: "Lumo", mpn: "LDL 200", name: "Lumo LDL-200 lamp, white" })]);
    expect(await findSellers(w, deps())).toMatchObject({ candidate: { url: A, why: ["mpn"] } });
    expect(asked).toHaveLength(1);
    expect(reads[0]).toBe("https://duckduckgo.com/?q=Lumo%20LDL-200");
    says = { differs: "another colour", same: "different" };
    expect(await findSellers(w, deps())).toEqual({ none: true });
  });

  it("brand and manufacturer number without a model, or with an unsure one, are asked of the user", async () => {
    const w = watch({ identity: { name: "Lumo Desk Lamp", brand: "Lumo", mpn: "LDL-200", currency: "GBP" } });
    found([A, sold(A, { gtin: "", brand: "Lumo", mpn: "LDL-200" })]);
    expect(await findSellers(w, deps({ model: null }))).toMatchObject({ candidate: { why: ["mpn"] } });
    says = { differs: "the colour may differ", same: "same" };
    const r = await findSellers(w, deps());
    expect(r).toMatchObject({ candidate: { why: ["mpn"], differs: "the colour may differ" } });
    if ("candidate" in r) expect(candidateEvent(r.candidate, T0).text).toMatch(/maker's number.*What the model says differs: the colour may differ/);
  });

  it("a name alone: same or unsure is asked of the user, different is nothing, and without a model nothing", async () => {
    const w = watch({ identity: { name: "Lumo Desk Lamp", currency: "GBP" } });
    found([A, sold(A, { gtin: "", name: "Lumo desk lamp, brass" })]);
    expect(reads.length).toBe(0);
    expect(await findSellers(w, deps())).toMatchObject({ candidate: { why: ["name"], url: A } });
    expect(reads[0]).toBe("https://duckduckgo.com/?q=Lumo%20Desk%20Lamp");
    says = { differs: "", same: "unsure" };
    expect(await findSellers(w, deps())).toMatchObject({ candidate: { why: ["name"] } });
    says = { differs: "brass, not black", same: "different" };
    expect(await findSellers(w, deps())).toEqual({ none: true });
    asked = [];
    expect(await findSellers(w, deps({ model: null }))).toEqual({ none: true });
  });

  it("another GTIN is nothing, without asking the model", async () => {
    found([A, sold(A, { gtin: OTHER_GTIN })]);
    expect(await findSellers(watch(), deps())).toEqual({ none: true });
    expect(asked).toHaveLength(0);
  });

  it("a page whose text labels only another code is another product's", async () => {
    const w = watch({ identity: { name: "Lumo Desk Lamp", gtin: GTIN, brand: "Lumo", mpn: "LDL-200", currency: "GBP" } });
    found([A, sold(A, { gtin: "", brand: "Lumo", mpn: "LDL-200", whole: `Lumo Desk Lamp\nEAN: ${OTHER_GTIN}` })]);
    expect(await findSellers(w, deps())).toEqual({ none: true });
    expect(asked).toHaveLength(0);
  });

  it("among variants, only the one with the watch's GTIN", async () => {
    const variants = (gtins: string[]) => page({ url: A, ld: [JSON.stringify({ "@context": "https://schema.org", "@type": "ProductGroup", name: "Lumo lamps", hasVariant: gtins.map((g, i) => ({ "@type": "Product", name: `Lumo lamp ${i}`, gtin13: g, offers: { "@type": "Offer", price: 500 + i, priceCurrency: "GBP", availability: "https://schema.org/InStock", itemCondition: "https://schema.org/NewCondition" } })) })] });
    found([A, variants([OTHER_GTIN, GTIN, THIRD_GTIN])]);
    expect(await findSellers(watch(), deps())).toMatchObject({ switch: { url: A, price: 501 } });
    found([A, variants([OTHER_GTIN, THIRD_GTIN])]);
    expect(await findSellers(watch(), deps())).toEqual({ none: true });
  });

  it("a page that labels two product codes is asked of the user", async () => {
    found([A, sold(A, { whole: `Lumo Desk Lamp\nEAN: ${GTIN}\nShade, sold apart\nEAN: ${THIRD_GTIN}` })]);
    expect(await findSellers(watch(), deps())).toMatchObject({ candidate: { why: ["codes"] } });
  });

  it("skips a page without structured data, and takes the next result", async () => {
    found([A, page({ url: A, whole: `Lumo Desk Lamp\nEAN: ${GTIN}\n£520.00\nAdd to basket` })], [B, sold(B)]);
    expect(await findSellers(watch(), deps())).toMatchObject({ switch: { url: B } });
  });

  it("takes the first result worth anything, not the cheapest", async () => {
    found([A, sold(A, { price: 530 })], [B, sold(B, { price: 300 })]);
    expect(await findSellers(watch(), deps())).toMatchObject({ switch: { url: A, price: 530 } });
  });

  it("never offers a refused address again", async () => {
    found([A, sold(A)], [B, sold(B)]);
    const w = watch({ refused: [A] });
    expect(await findSellers(w, deps())).toMatchObject({ switch: { url: B } });
    expect(reads).not.toContain(A);
  });

  it("a second switch within 7 days is asked of the user", async () => {
    found([A, sold(A)]);
    expect(await findSellers(watch({ switchedAt: T0 - 6 * DAY }), deps())).toMatchObject({ candidate: { why: ["recent"] } });
    expect(await findSellers(watch({ switchedAt: T0 - 8 * DAY }), deps())).toHaveProperty("switch");
  });

  it("a back-in-stock watch never switches: an exact match is reported", async () => {
    found([A, sold(A)]);
    const w = watch({}, { when: "back" });
    expect(await findSellers(w, deps())).toMatchObject({ report: { url: A, price: 520 } });
    found([A, sold(A, { condition: "UsedCondition" })]);
    expect(await findSellers(w, deps())).toEqual({ none: true });
  });

  it("an equal GTIN on another product, or another brand, is asked, never switched, without the model", async () => {
    found([A, sold(A, { name: "Zentra Garden Hose 30m", brand: "Zentra" })]);
    expect(await findSellers(watch(), deps())).toMatchObject({ candidate: { why: ["differs"] } });
    found([A, sold(A, { brand: "Zentra" })]);
    expect(await findSellers(watch(), deps())).toMatchObject({ candidate: { why: ["differs"] } });
    found([A, sold(A, { brand: "Zentra" })]);
    expect(await findSellers(watch({ identity: { name: "Desk Lamp", brand: "Lumo", gtin: GTIN, currency: "GBP" } }), deps())).toMatchObject({ candidate: { why: ["differs"] } });
    found([A, sold(A, { brand: "Lumo" })]);
    expect(await findSellers(watch(), deps())).toHaveProperty("switch");
    expect(asked).toHaveLength(0);
  });

  it("over one and a half times the last price is asked: a bundle", async () => {
    found([A, sold(A, { name: "2 x Lumo Desk Lamp bundle", price: 1040 })]);
    expect(await findSellers(watch(), deps())).toMatchObject({ candidate: { why: ["dear"] } });
    found([A, sold(A, { price: 823.5 })]);
    expect(await findSellers(watch(), deps())).toHaveProperty("switch");
  });

  it("does not ask for what only looks like another currency or a used one", async () => {
    for (const [whole, name] of [
      ["Lumo Desk Lamp\n£520.00\nFree EU delivery over €50", "Lumo Desk Lamp"],
      ["", "Lumo Desk Lamp, used for reading"],
      ["Lumo Desk Lamp\nEnergy class: grade A\n£520.00", "Lumo Desk Lamp"],
      ["Shop\nRefurbished deals\nHome", "Lumo Desk Lamp"],
    ]) {
      found([A, sold(A, { whole, name })]);
      expect([name, whole, await findSellers(watch(), deps())]).toEqual([name, whole, expect.objectContaining({ switch: expect.anything() })]);
    }
  });

  it("when in doubt, asks: another currency beside a buy button, used in a name, a grade in a name", async () => {
    for (const [whole, name, why] of [
      ["Lumo Desk Lamp\n€599,00 · Add to basket", "Lumo Desk Lamp", "differs"], ["Lumo Desk Lamp\n€599,00 Order now", "Lumo Desk Lamp", "differs"],
      ["", "Lumo Desk Lamp Used, like new", "used"], ["", "Lumo Desk Lamp gently used", "used"], ["", "Lumo Desk Lamp Grade B", "used"],
    ]) {
      found([A, sold(A, { whole, name })]);
      expect([name, whole, await findSellers(watch(), deps())]).toEqual([name, whole, expect.objectContaining({ candidate: expect.objectContaining({ why: [why] }) })]);
    }
    for (const whole of ["Lumo Desk Lamp\n£520.00\nFree shipping from $20", "Lumo Desk Lamp\n£520.00\nDelivery over €50 is free"]) {
      found([A, sold(A, { whole })]);
      expect([whole, await findSellers(watch(), deps())]).toEqual([whole, expect.objectContaining({ switch: expect.anything() })]);
    }
  });

  it("used in a stated condition is used, in the name or the product's text; used in a place or for a use is not", async () => {
    for (const [whole, name] of [
      ["", "Lumo Desk Lamp, used in good condition"], ["", "Lumo Desk Lamp used in very good condition"], ["", "Lumo Desk Lamp - Used in Excellent Shape"],
      ["", "Lumo Desk Lamp usato in buone condizioni"], ["", "Lumo Desk Lamp usado en buen estado"], ["Lumo Desk Lamp\nUsed in working order\n£520.00", "Lumo Desk Lamp"],
    ]) {
      found([A, sold(A, { whole, name })]);
      expect([name, whole, await findSellers(watch(), deps())]).toEqual([name, whole, expect.objectContaining({ candidate: expect.objectContaining({ why: ["used"] }) })]);
    }
    for (const name of ["Lumo Desk Lamp, used in offices and studios", "Lumo Desk Lamp, used for reading", "Lumo Desk Lamp used in the studio"]) {
      found([A, sold(A, { name })]);
      expect([name, await findSellers(watch(), deps())]).toEqual([name, expect.objectContaining({ switch: expect.anything() })]);
    }
  });

  it("a delivery word before the product's own price on its line is no aside; only a threshold or a cost right before the amount is", async () => {
    for (const whole of ["Lumo Desk Lamp\nDelivery 2 days · €599,00", "Lumo Desk Lamp\nFree delivery in 2 days €599,00", "Lumo Desk Lamp\nShipping: 2 days | €599,00 | Add to basket"]) {
      found([A, sold(A, { whole })]);
      expect([whole, await findSellers(watch(), deps())]).toEqual([whole, expect.objectContaining({ candidate: expect.objectContaining({ why: ["differs"] }) })]);
    }
    for (const whole of ["Lumo Desk Lamp\n£520.00 · Free delivery over €50", "Lumo Desk Lamp\nDelivery 2 days · £520.00 · Free returns over €50", "Lumo Desk Lamp\n£520.00\nFree shipping from $20"]) {
      found([A, sold(A, { whole })]);
      expect([whole, await findSellers(watch(), deps())]).toEqual([whole, expect.objectContaining({ switch: expect.anything() })]);
    }
    // Sold in euros, its price on that line is the one read, and the delivery time is no price.
    const euro = watch({ identity: { name: "Lumo Desk Lamp", gtin: GTIN, currency: "EUR" }, lastReported: { price: 649, currency: "EUR", stock: "in" }, known: { price: 649, currency: "EUR" }, last: { price: null, currency: "EUR", stock: "out", gone: true } });
    found([A, sold(A, { currency: "EUR", price: 599, whole: "Lumo Desk Lamp\nDelivery 2 days · €599,00" })]);
    expect(await findSellers(euro, deps())).toMatchObject({ switch: { url: A, price: 599, currency: "EUR" } });
    expect(findPrices("Delivery 2 days · €599,00")).toEqual([expect.objectContaining({ price: { amount: 599, currency: "EUR" } })]);
  });

  it("used as a condition in the name, or a grade beside a condition, is used", async () => {
    for (const [whole, name] of [
      ["", "Lumo Desk Lamp (Used)"], ["", "Used - Lumo Desk Lamp"], ["", "Lumo Desk Lamp - used"], ["", "Lumo desk lamp, used"], ["", "Lumo Desk Lamp [usato]"],
      ["Lumo Desk Lamp\nCondition: Grade B\n£520.00", "Lumo Desk Lamp"], ["Lumo Desk Lamp\nZustand: gebraucht", "Lumo Desk Lamp"],
    ]) {
      found([A, sold(A, { whole, name })]);
      expect([name, whole, await findSellers(watch(), deps())]).toEqual([name, whole, expect.objectContaining({ candidate: expect.objectContaining({ why: ["used"] }) })]);
    }
  });

  it("refurbished in its name or in the product's text is used, whatever the structured data says", async () => {
    found([A, sold(A, { name: "Lumo Desk Lamp (Refurbished)" })]);
    expect(await findSellers(watch(), deps())).toMatchObject({ candidate: { why: ["used"] } });
    found([A, sold(A, { whole: "Lumo Desk Lamp\nCondition: Refurbished - Grade B\n£520" })]);
    expect(await findSellers(watch(), deps())).toMatchObject({ candidate: { why: ["used"] } });
    found([A, sold(A, { whole: "Lumo Desk Lamp\nBrand new, sealed\n£520" })]);
    expect(await findSellers(watch(), deps())).toHaveProperty("switch");
  });

  it("prices near the product in another currency are asked about", async () => {
    found([A, sold(A, { whole: "Lumo Desk Lamp\n€599,00\nPrices in EUR" })]);
    expect(await findSellers(watch(), deps())).toMatchObject({ candidate: { why: ["differs"] } });
    found([A, sold(A, { whole: "Lumo Desk Lamp\n£520.00\nAdd to basket" })]);
    expect(await findSellers(watch(), deps())).toHaveProperty("switch");
  });

  it("used or refurbished in the product's or the offer's description is used", async () => {
    const described = (product: string, offer: string) => page({ url: A, ld: [JSON.stringify({ "@type": "Product", name: "Lumo Desk Lamp", gtin13: GTIN, ...(product && { description: product }),
      offers: { "@type": "Offer", price: 520, priceCurrency: "GBP", availability: "https://schema.org/InStock", itemCondition: "https://schema.org/NewCondition", ...(offer && { description: offer }) } })] });
    found([A, described("", "Used - like new")]);
    expect(await findSellers(watch(), deps())).toMatchObject({ candidate: { why: ["used"] } });
    found([A, described("Refurbished by the maker, with a year's warranty.", "")]);
    expect(await findSellers(watch(), deps())).toMatchObject({ candidate: { why: ["used"] } });
    found([A, described("Ein generalüberholtes Gerät.", "")]);
    expect(await findSellers(watch(), deps())).toMatchObject({ candidate: { why: ["used"] } });
    found([A, described("A brass desk lamp, brand new in its box.", "Ships in two days")]);
    expect(await findSellers(watch(), deps())).toHaveProperty("switch");
    // Another product's description on the page says nothing of this one.
    found([A, page({ url: A, ld: [JSON.stringify({ "@type": "Product", name: "Lumo Desk Lamp", gtin13: GTIN, offers: { "@type": "Offer", price: 520, priceCurrency: "GBP", availability: "https://schema.org/InStock", itemCondition: "https://schema.org/NewCondition" } }),
      JSON.stringify({ "@type": "Product", name: "Lumo Floor Lamp", gtin13: THIRD_GTIN, description: "Refurbished", offers: { "@type": "Offer", price: 90, priceCurrency: "GBP" } })] })]);
    expect(await findSellers(watch(), deps())).toHaveProperty("switch");
  });

  it("every reason that applies is given", async () => {
    found([A, sold(A, { gtin: "", name: "Lumo desk lamp", condition: "RefurbishedCondition", price: 100 })]);
    says = { differs: "", same: "unsure" };
    expect(await findSellers(watch({ identity: { name: "Lumo Desk Lamp", currency: "GBP" } }), deps())).toMatchObject({ candidate: { why: ["name", "used", "cheap"] } });
    found([A, sold(A, { condition: "RefurbishedCondition", price: 100, whole: `EAN: ${GTIN}\nEAN: ${THIRD_GTIN}` })]);
    const r = await findSellers(watch({ switchedAt: T0 - DAY }), deps());
    expect(r).toMatchObject({ candidate: { why: ["codes", "used", "cheap", "recent"] } });
    if ("candidate" in r) expect(candidateEvent(r.candidate, T0).text).toMatch(/more than one product code.*used or refurbished.*less than half.*7 days/);
  });

  it("asks the model only while it may be started, and at most three times a search", async () => {
    const w = watch({ identity: { name: "Lumo Desk Lamp", currency: "GBP" } });
    const urls = ["a", "b", "c", "d", "e", "f"].map((x) => `https://${x}x.example/p`);
    found(...urls.map((u) => [u, sold(u, { gtin: "", name: `Lumo desk lamp ${u}` })] as [string, PageData]));
    says = { differs: "colour", same: "different" };
    expect(await findSellers(w, deps())).toEqual({ none: true });
    expect(asked).toHaveLength(3);
    asked = [];
    expect(await findSellers(w, deps({ free: () => false }))).toEqual({ later: true });
    expect(asked).toHaveLength(0);
    found([A, sold(A)]);
    expect(await findSellers(watch(), deps({ free: () => false }))).toHaveProperty("switch"); // no model needed
  });

  it("a challenge on the search page ends the try", async () => {
    pages = new Map<string, PageData | ReadResult>([["search", { unread: "challenge" }], [A, sold(A)]]);
    expect(await findSellers(watch(), deps())).toEqual({ none: true });
    expect(reads).toHaveLength(1);
  });

  it("stops where it is stopped", async () => {
    found([A, sold(A)]);
    const stop = new AbortController();
    const d = deps({ signal: stop.signal });
    const read = d.read;
    d.read = async (url, s) => { const r = await read(url, s); stop.abort(); return r; };
    expect(await findSellers(watch(), d)).toEqual({ none: true });
    expect(reads).toHaveLength(1);
  });
});

describe("search results", () => {
  const list = (hrefs: string[]) => page({ url: "https://duckduckgo.com/?q=x", links: hrefs.map((href) => ({ href, text: "r", main: false })) });

  it("results in the main part first; adverts and their redirects never", () => {
    const p = page({ url: "https://duckduckgo.com/?q=x", links: [
      { href: "https://side.example/x", text: "r", main: false }, { href: "https://www.bing.com/aclick?ld=abc", text: "ad", main: true },
      { href: wrapped("https://ad.doubleclick.net/x"), text: "ad", main: true }, { href: "https://www.googleadservices.com/pagead/aclk?x", text: "ad", main: true },
      { href: "https://duckduckgo.com/y.js?ad_domain=ads.example&u3=https%3A%2F%2Fads.example", text: "ad", main: true }, { href: wrapped("https://first.example/x"), text: "r", main: true },
    ] });
    expect(resultsOf(p, watch(), () => false)).toEqual(["https://first.example/x", "https://side.example/x"]);
  });

  it("one for each seller, outside the search site and the watch's own, unwrapped, at most six", () => {
    const hrefs = [
      wrapped("https://www.alpha.example/a"), wrapped("https://alpha.example/b"), "https://duckduckgo.com/y.js?ad_domain=ads.example",
      wrapped("https://shop.example/other"), wrapped("https://m.shop.example/p"), "https://gamma.example/c", wrapped("javascript:alert(1)"),
      wrapped("https://delta.co.uk/d"), wrapped("https://more.delta.co.uk/e"), wrapped("https://10.0.0.1/x"), wrapped("https://e.example/1"),
      wrapped("https://f.example/1"), wrapped("https://g.example/1"), wrapped("https://h.example/1"),
    ];
    expect(resultsOf(list(hrefs), watch(), () => false)).toEqual([
      "https://www.alpha.example/a", "https://gamma.example/c", "https://delta.co.uk/d", "https://e.example/1", "https://f.example/1", "https://g.example/1",
    ]);
  });

  it("not a seller the watch left, nor a blocked one", () => {
    const w = watch({ sources: [{ url: "https://old.example/x", seller: "old.example", identity: { name: "Lumo Desk Lamp" } }] });
    expect(resultsOf(list([wrapped("https://old.example/y"), wrapped("https://shut.example/z"), wrapped("https://ok.example/z")]), w, (h) => h === "shut.example")).toEqual(["https://ok.example/z"]);
  });

  it("names a seller by the part of the host it owns", () => {
    expect([sellerOf("https://www.alpha.example/x"), sellerOf("https://a.b.shop.co.uk/"), sellerOf("https://shop.com.tr/x"), sellerOf("https://store.alpha.example")]).toEqual(["alpha.example", "shop.co.uk", "shop.com.tr", "alpha.example"]);
    expect(["https://www2.hm.com/x", "https://a.hm.com/", "https://c.hm.com/", "https://s1.myshopify.com/1", "https://s2.myshopify.com/2", "https://x.github.io/", "https://shop.gob.mx/", "https://a.b.example.de/"].map(sellerOf))
      .toEqual(["hm.com", "hm.com", "hm.com", "s1.myshopify.com", "s2.myshopify.com", "x.github.io", "shop.gob.mx", "example.de"]);
  });
});

describe("a switch and its undo", () => {
  const to = { identity: { name: "Lumo Desk Lamp", gtin: GTIN, sku: "B-77", at: "https://x.example/" }, price: 520, currency: "GBP", stock: "in" as const, condition: "new" as const, source: "ld" as const, url: B };

  it("moves the watch, keeps where it was, and clears what was learnt of the old page", () => {
    const w = watch({ place: "a block", rung2: [{ hash: "h" }], rung2Missed: { hash: "h", n: 1 }, moved: { price: 1, currency: "GBP" }, toldDoubt: { met: false }, toldGone: true, outStreak: 3 });
    applySwitch(w, to, T0);
    expect(w.spec).toMatchObject({ url: B });
    expect(w.identity).toEqual({ name: "Lumo Desk Lamp", gtin: GTIN, sku: "B-77", currency: "GBP" });
    expect([w.last, w.lastReported, w.known]).toEqual([{ price: 520, currency: "GBP", stock: "in" }, { price: 520, currency: "GBP", stock: "in" }, { price: 520, currency: "GBP" }]);
    expect([w.switchedAt, w.switchedTo, w.outStreak, w.place, w.rung2, w.rung2Missed, w.moved, w.toldDoubt, w.toldGone]).toEqual([T0, B, 0, undefined, undefined, undefined, undefined, undefined, undefined]);
    expect(w.sources).toEqual([{ url: HOME, seller: "shop.example", identity: watch().identity, checkedAt: T0, last: watch().last, known: watch().known, lastReported: watch().lastReported, met: false, toldGone: true }]);
  });

  it("undo restores the address, identity and last reading, and refuses the other", () => {
    const w = watch();
    applySwitch(w, to, T0);
    const e = undoSwitch(w, T0 + 1);
    expect(e).toMatchObject({ kind: "undo", url: HOME });
    expect(e?.text).toContain("beta.example");
    expect(w.spec).toMatchObject({ url: HOME });
    expect([w.identity, w.last, w.known, w.lastReported, w.met]).toEqual([watch().identity, watch().last, watch().known, watch().lastReported, false]);
    expect(w.refused).toEqual([B]);
    expect(w.sources).toEqual([]);
    expect(w.events).toEqual([]); // the caller writes and tells it
    expect(undoSwitch(w, T0 + 2)).toBeNull(); // only the latest switch, once
  });

  it("undo brings back that the old page was told as gone", () => {
    const w = watch({ toldGone: true });
    applySwitch(w, to, T0);
    expect(w.toldGone).toBeUndefined();
    undoSwitch(w, T0 + 1);
    expect(w.toldGone).toBe(true);
  });

  it("a candidate is accepted only by the address the user saw, and refused for good", () => {
    const candidate = { url: A, name: "Lumo Desk Lamp", price: 250, currency: "GBP", why: ["cheap" as const, "used" as const], identity: { name: "Lumo Desk Lamp", gtin: GTIN } };
    const w = watch({ candidate });
    expect(acceptCandidate(w, B, T0)).toBeNull();
    expect(w.spec).toMatchObject({ url: HOME });
    const e = acceptCandidate(w, A, T0);
    expect(e).toMatchObject({ kind: "switch", url: A });
    expect(e?.text).toMatch(/as you chose.*less than half.*used or refurbished/);
    expect([w.spec, w.candidate, w.identity?.gtin, w.switchedTo]).toEqual([{ kind: "price", url: A, condition: { when: "below", target: 500 } }, undefined, GTIN, A]);
    expect(w.met).toBe(true);
    const x = watch({ candidate });
    expect(refuseCandidate(x, B)).toBe(false);
    expect(refuseCandidate(x, A)).toBe(true);
    expect([x.candidate, x.refused]).toEqual([undefined, [A]]);
  });
});

describe("the sellers it left", () => {
  const OLD = "https://old.example/lamp";
  const source = (more = {}) => ({ url: OLD, seller: "old.example", identity: { name: "Lumo Desk Lamp", gtin: GTIN, currency: "GBP" }, last: { price: null, currency: "GBP", stock: "out" as const }, lastReported: { price: 549, currency: "GBP", stock: "in" as const }, known: { price: 549, currency: "GBP" }, met: false, checkedAt: T0 - DAY, ...more });

  it("are looked at once a day, and told when they meet the condition", async () => {
    pages = new Map([[OLD, sold(OLD, { price: 480 })]]);
    const w = watch({ sources: [source()] });
    const look = await lookAtSource(w, source(), deps());
    expect(look?.source).toMatchObject({ checkedAt: T0, last: { price: 480, stock: "in" }, lastReported: { price: 480 }, met: true });
    expect(look?.event).toMatchObject({ kind: "report", url: OLD });
    expect(look?.event?.text).toContain("old.example");
    expect(look?.event?.text).toContain("480");
    expect(await lookAtSource(w, source({ checkedAt: T0 - 60_000 }), deps())).toBeNull();
    expect(reads).toEqual([OLD]);
  });

  it("are not told again for the same value, nor where the condition does not hold", async () => {
    pages = new Map([[OLD, sold(OLD, { price: 480 })]]);
    const again = await lookAtSource(watch(), source({ lastReported: { price: 480, currency: "GBP", stock: "in" }, last: { price: 480, currency: "GBP", stock: "in" }, met: true, known: { price: 480, currency: "GBP" } }), deps());
    expect(again?.event).toBeUndefined();
    pages = new Map([[OLD, sold(OLD, { price: 540 })]]);
    const above = await lookAtSource(watch(), source(), deps());
    expect([above?.event, above?.source.met]).toEqual([undefined, false]);
  });

  it("an unreadable one counts as looked at for the day", async () => {
    pages = new Map();
    expect(await lookAtSource(watch(), source(), deps())).toEqual({ source: { checkedAt: T0 } });
  });
});
