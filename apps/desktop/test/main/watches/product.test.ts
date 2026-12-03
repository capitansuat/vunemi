import { describe, expect, it } from "vitest";
import { labelledCode, mainOffer, offers, sameProduct, validGtin, type Offer, type PageData } from "../../../src/main/watches/product.js";

const A = "2000000000015";
const B = "2000000000022";
const C = "2000000000039";

const page = (ld: unknown[] = [], more: Partial<PageData> = {}): PageData => ({
  url: "https://shop.example/p/lamp", title: "Lamp | Shop", status: 200, markdown: "", whole: "", micro: [], meta: {}, links: [], hasPassword: false,
  ld: ld.map((x) => (typeof x === "string" ? x : JSON.stringify(x))), ...more,
});
const offer = (price: unknown, more: object = {}) => ({ "@type": "Offer", price, priceCurrency: "GBP", availability: "https://schema.org/InStock", ...more });
const product = (name: string, price: unknown, more: object = {}) => ({ "@context": "https://schema.org", "@type": "Product", name, offers: offer(price), ...more });
const only = (p: PageData): Offer => { const all = offers(p); expect(all).toHaveLength(1); return all[0] as Offer; };
const isOffer = (x: ReturnType<typeof mainOffer>): Offer => { if (!x || "variants" in x) throw new Error("not an offer"); return x; };
const variantsOf = (x: ReturnType<typeof mainOffer>) => { if (!x || !("variants" in x)) throw new Error("not variants"); return x.variants; };

// Six variants, three prices.
const GTINS = [A, B, C, "2000000000046", "2000000000053", "2000000000060"];
const group = (more: object = {}) => ({
  "@context": "https://schema.org", "@type": "ProductGroup", name: "Velvet Chair", brand: { "@type": "Brand", name: "Norrhem" }, productGroupID: "vc",
  hasVariant: GTINS.map((gtin13, i) => ({ "@type": "Product", sku: `VC-10${i}`, gtin13, name: `Velvet Chair colour ${i}`, offers: offer([199, 249, 299][i % 3]) })), ...more,
});

describe("offers: structured data", () => {
  it("reads one Product with one Offer", () => {
    expect(only(page([product("Desk Lamp", "1299.00", { gtin13: A, mpn: "DL-100", sku: "77001", brand: { "@type": "Brand", name: "Lumo" } })]))).toEqual({
      identity: { name: "Desk Lamp", gtin: A, brand: "Lumo", mpn: "DL-100", sku: "77001", currency: "GBP" },
      price: 1299, currency: "GBP", stock: "in", condition: "unstated", source: "ld",
    });
  });

  it("reads @graph, arrays, full type addresses and lists of types", () => {
    const p = product("Desk Lamp", 49.5);
    expect(only(page([{ "@context": "https://schema.org", "@graph": [{ "@type": "WebSite", name: "Shop" }, p] }])).price).toBe(49.5);
    expect(only(page([[{ "@type": "BreadcrumbList", itemListElement: [] }, p]])).price).toBe(49.5);
    for (const type of ["http://schema.org/Product", "https://schema.org/Product", "schema:Product", ["Thing", "Product"], "ProductModel", "IndividualProduct"]) {
      expect(only(page([{ ...p, "@type": type }])).identity.name, String(type)).toBe("Desk Lamp");
    }
    expect(offers(page([{ ...p, "@type": "https://other.example/Product" }]))).toEqual([]);
  });

  it("ignores broken JSON-LD, reads HTML-escaped and wrapped JSON-LD", () => {
    const good = JSON.stringify(product("Salt &amp; Pepper", 12));
    expect(only(page(["{ not json", good])).identity.name).toBe("Salt & Pepper");
    expect(only(page([JSON.stringify(product("Desk Lamp", 12)).replaceAll('"', "&quot;")])).price).toBe(12);
    expect(only(page([`<!-- ${good} -->`])).price).toBe(12);
    expect(only(page([`//<![CDATA[\n${good}\n//]]>`])).price).toBe(12);
  });

  it("follows @id references, also relative ones, and gives up on cycles", () => {
    expect(only(page([{ "@graph": [
      { "@type": "Product", "@id": "#p", name: "Desk Lamp", brand: { "@id": "#b" }, offers: { "@id": "https://shop.example/p/lamp#o" } },
      { "@type": "Offer", "@id": "#o", price: "30.00", priceCurrency: "GBP" }, { "@type": "Brand", "@id": "#b", name: "Lumo" },
    ] }]))).toMatchObject({ price: 30, identity: { brand: "Lumo" } });
    expect(only(page([{ "@graph": [{ "@type": "Product", name: "Desk Lamp", offers: { "@id": "#a" } }, { "@type": "AggregateOffer", "@id": "#a", offers: [{ "@id": "#a" }] }] }])).price).toBeNull();
    expect(offers(page([{ "@graph": [{ "@type": "ProductGroup", "@id": "#g", name: "G", hasVariant: [{ "@id": "#g" }] }] }])).every((o) => o.price === null)).toBe(true);
    // Two different offers under one @id: which one is meant cannot be told.
    expect(only(page([{ "@graph": [{ "@type": "Product", name: "Desk Lamp", offers: { "@id": "#o" } }, offer(30, { "@id": "#o" }), offer(40, { "@id": "#o" })] }])).price).toBeNull();
  });

  it("never throws on wrong types, and reads nothing rather than half of a page that is too much", () => {
    for (const ld of [null, 5, "x", [null, [[]]], { "@type": 5 }, { "@type": "Product" }, { "@type": "Product", name: {}, offers: [5, null, "x", [offer({})]], gtin: {}, brand: [null] },
      { "@type": "Product", name: "X", offers: { "@type": "Offer", price: [], priceCurrency: {} } }, { "@graph": "x" }, { "@type": "ProductGroup", hasVariant: "x" },
      { "@type": "Product", name: "X", offers: { "@type": "Offer", priceSpecification: [null, "x", { price: {} }] } }]) {
      const p = page([ld]);
      expect(() => { offers(p); mainOffer(p); mainOffer(p, { name: "X", gtin: A }); }, JSON.stringify(ld)).not.toThrow();
    }
    for (const bad of [{ ld: null }, { ld: [5, null] }, { micro: null }, { micro: [null, 5, { price: {}, gtin: 5 }] }, { meta: null }, { meta: { price: 5 } }, { url: "not an address" }, { whole: null }, { title: 5 }]) {
      const p = page([], bad as never);
      expect(() => { offers(p); mainOffer(p); mainOffer(p, { name: "X", gtin: A }); }, JSON.stringify(bad)).not.toThrow();
    }
    const good = JSON.stringify(product("Desk Lamp", 12));
    expect(offers(page([good, `${"[".repeat(100000)}${"]".repeat(100000)}`]))).toEqual([]);
    expect(offers(page([good, JSON.stringify("x".repeat(3_000_000))]))).toEqual([]);
    expect(offers(page([good, JSON.stringify(Array(60000).fill({}))]))).toEqual([]);
  });

  it("still reads a large but ordinary page", () => {
    const g = { "@type": "ProductGroup", name: "Chair", brand: "Norrhem", hasVariant: Array.from({ length: 1000 }, (_, i) => ({ "@type": "Product", name: `Chair ${i}`, sku: `CH-${i}`, offers: [offer(10 + i)] })) };
    expect(offers(page([g, { "@type": "FAQPage", mainEntity: Array(200).fill({ "@type": "Question", name: "Q" }) }]))).toHaveLength(1000);
  });

  it("stays quick on hostile input", () => {
    const refs = Array(5000).fill({ "@id": "#x" });
    const start = Date.now();
    offers(page([{ "@graph": [...Array(3000).fill({ "@type": "Product", name: "P", offers: refs.slice(0, 4) }), ...Array(3000).fill(offer(5, { "@id": "#x" }))] }]));
    mainOffer(page([{ "@type": "Product", name: "x".repeat(200000), offers: refs }], { url: `https://shop.example/${"a-".repeat(50000)}` }));
    labelledCode("ean ".repeat(100000) + "\n" + "barcode number ".repeat(30000) + "ean: " + "1 ".repeat(100000) + "\n".repeat(100000));
    sameProduct({ name: "i-1.".repeat(50000) }, { name: "x", mpn: "-".repeat(100000) });
    expect(Date.now() - start).toBeLessThan(2500);
    // Each shape below costs seconds to minutes where its guard is lost (15,000 products × 200,000 values and the like), so
    // the best of three runs under 600 ms still catches that, while a machine busy with the rest of the suite passes.
    const LIMIT = 600;
    const best = (run: () => void) => Math.min(...[0, 1, 2].map(() => { const t = performance.now(); run(); return performance.now() - t; }));
    const quick = (name: string, graph: unknown[]) => expect(best(() => { const p = page([{ "@graph": graph }]); offers(p); mainOffer(p, { name: "x", gtin: A }); }), name).toBeLessThan(LIMIT);
    const shared = (offerMore: object) => [{ ...offer(5), "@id": "#o", ...offerMore }, ...Array.from({ length: 15000 }, (_, i) => ({ "@type": "Product", sku: `s${i}`, offers: { "@id": "#o" } }))];
    quick("availability", shared({ availability: Array(200000).fill("x") }));
    quick("short availability", shared({ availability: Array(40).fill("x"), priceSpecification: Array(40).fill({ price: "1.299,00" }), price: null }));
    quick("brand", [{ "@type": "Brand", "@id": "#b", name: Array(200000).fill("x") }, ...Array(15000).fill({ "@type": "Product", name: "P", brand: { "@id": "#b" } })]);
    quick("short brand", [{ "@type": "Brand", "@id": "#b", name: Array(40).fill("x".repeat(1000)) }, ...Array(15000).fill({ "@type": "Product", name: "P", brand: { "@id": "#b" } })]);
    quick("specifications", [{ "@type": "Product", name: "P", offers: { "@type": "Offer", priceSpecification: Array(20000).fill({ price: 5 }) } }]);
    quick("shared specifications", [{ "@type": "Thing", "@id": "#s", price: " ".repeat(1_000_000) }, ...Array(10000).fill({ "@type": "Product", name: "P", offers: { "@type": "Offer", priceSpecification: { "@id": "#s" } } })]);
    quick("codes", [{ "@type": "Product", "@id": "#i", name: "x".repeat(499), gtin: Array(40).fill("12345"), gtin13: Array(40).fill("12345") }, ...Array(10000).fill({ "@type": "Product", name: "P", offers: { "@type": "Offer", itemOffered: { "@id": "#i" } } })]);
    quick("types", Array(10).fill({ "@type": Array(50000).fill("x") }));
    const many = page([], { micro: Array.from({ length: 50000 }, (_, i) => ({ price: `${i}.299,00`, currency: "TL" })) });
    expect(offers(many)).toEqual([]);
    expect(best(() => offers(many)), "many tags").toBeLessThan(LIMIT);
    quick("shop prices", Array.from({ length: 20000 }, () => ({ "@type": "Product", offers: { price: "1.299,00", priceCurrency: "TL" } })));
  });
});

describe("offers: prices", () => {
  const priceOf = (o: object) => only(page([{ "@type": "Product", name: "Desk Lamp", offers: o }])).price;

  it("takes a plain schema number with a stated currency as it is", () => {
    expect(priceOf(offer(1299))).toBe(1299);
    expect(priceOf(offer("1299.00", { priceCurrency: "TRY" }))).toBe(1299);
    expect(priceOf(offer("1299.5", { priceCurrency: "EUR" }))).toBe(1299.5);
    expect(priceOf(offer("299.0000"))).toBe(299);
    expect(priceOf(offer(["299.00"]))).toBe(299);
    expect(priceOf(offer(19.989999999999998))).toBe(19.99);
  });

  it("reads a shop's form through parsePrice; doubt gives no price", () => {
    expect(priceOf(offer("1.299,00", { priceCurrency: "TRY" }))).toBe(1299);
    expect(priceOf(offer("£1,299.00"))).toBe(1299);
    expect(only(page([{ "@type": "Product", name: "L", offers: { "@type": "Offer", price: "£12.00" } }]))).toMatchObject({ price: 12, currency: "GBP" });
    expect(only(page([{ "@type": "Product", name: "L", offers: offer("12.00", { priceCurrency: "TL" }) }]))).toMatchObject({ price: 12, currency: "TRY" });
    for (const [price, priceCurrency] of [["1.299", "EUR"], ["1.299", "USD"], ["299.000", "EUR"], [1.299, "TRY"], ["€299", "GBP"], ["from 299", "GBP"], ["12 x 49,90", "TRY"], ["0", "GBP"], [0, "GBP"],
      [-5, "GBP"], [299, undefined], ["299", undefined], [[299, 349], "GBP"], [1e12, "GBP"], ["1e3", "GBP"]] as const) {
      expect(priceOf(offer(price, { priceCurrency })), `${price} ${priceCurrency}`).toBeNull();
    }
  });

  it("gives no price for AggregateOffer, except its one inner offer", () => {
    expect(priceOf({ "@type": "AggregateOffer", lowPrice: "99.00", highPrice: "199.00", price: "99.00", priceCurrency: "GBP", offerCount: 5 })).toBeNull();
    expect(priceOf({ "@type": "AggregateOffer", lowPrice: "99.00", priceCurrency: "GBP", offers: [offer(120)] })).toBeNull();
    const around = (more: object) => priceOf({ "@type": "AggregateOffer", priceCurrency: "GBP", offers: [offer(120)], ...more });
    for (const more of [{}, { offerCount: 1 }, { offerCount: "1" }, { lowPrice: "120.00" }, { lowPrice: 120, highPrice: "120.00", offerCount: 1 }, { priceCurrency: undefined, lowPrice: 120 }]) expect(around(more), JSON.stringify(more)).toBe(120);
    for (const more of [{ offerCount: 3 }, { offerCount: "many" }, { lowPrice: 99 }, { highPrice: 199 }, { lowPrice: "ask" }]) expect(around(more), JSON.stringify(more)).toBeNull();
    expect(priceOf({ "@type": "AggregateOffer", lowPrice: "99.00", priceCurrency: "GBP", offers: [offer(120), offer(120)] })).toBeNull();
    expect(priceOf({ lowPrice: "99.00", priceCurrency: "GBP" })).toBeNull();
  });

  it("uses priceSpecification only without a price, and only one that is neither a unit's nor an instalment's", () => {
    const spec = (price: unknown, more: object = {}) => ({ "@type": "PriceSpecification", price, priceCurrency: "GBP", ...more });
    const of = (...s: object[]) => priceOf({ "@type": "Offer", priceSpecification: s });
    expect(of(spec(299))).toBe(299);
    expect(priceOf({ "@type": "Offer", priceCurrency: "GBP", priceSpecification: { price: "299.00" } })).toBe(299);
    expect(priceOf(offer(250, { priceSpecification: spec(299) }))).toBe(250);
    expect(priceOf(offer("call us", { priceSpecification: spec(299) }))).toBeNull();
    expect(of(spec(299), spec(2.99, { "@type": "UnitPriceSpecification", referenceQuantity: { value: 100 } }))).toBe(299);
    expect(of(spec(299), spec(24.9, { priceComponentType: "https://schema.org/Installment" }))).toBe(299);
    expect(of(spec(24.9, { billingDuration: "P1M" }))).toBeNull();
    expect(of(spec(299), spec(349))).toBeNull();
    const unit = (price: unknown, more: object = {}) => spec(price, { "@type": "UnitPriceSpecification", ...more });
    expect(of(unit("80.00", { valueAddedTaxIncluded: false }))).toBe(80);
    for (const t of ["ListPrice", "StrikethroughPrice", "SRP", "MSRP", "MinimumAdvertisedPrice"]) {
      expect(of(spec(349, { priceType: `https://schema.org/${t}` })), t).toBeNull();
      expect(of(unit(80), unit(349, { priceType: `https://schema.org/${t}` })), t).toBe(80);
    }
    expect(of(unit(80, { priceType: "SalePrice" }), unit(100, { priceType: "https://schema.org/StrikethroughPrice" }))).toBe(80);
    expect(of(unit(80), unit(70))).toBeNull();
    for (const more of [{ unitCode: "KGM" }, { referenceQuantity: 1 }, { billingIncrement: 1 }, { billingDuration: 1 }, { eligibleQuantity: { minValue: 10 } }]) {
      expect(of(unit(80, more)), JSON.stringify(more)).toBeNull();
      expect(of(spec(80, more)), JSON.stringify(more)).toBeNull();
    }
    expect(of(spec(299), spec(279, { eligibleQuantity: { minValue: 10 } }))).toBe(299);
    expect(of(spec(4.99, { "@type": "DeliveryChargeSpecification" }))).toBeNull();
  });

  it("several sellers: no price unless all agree, in stock or out only if all are", () => {
    const N = { itemCondition: "https://schema.org/NewCondition" };
    const U = { itemCondition: "https://schema.org/UsedCondition" };
    const out = { availability: "https://schema.org/OutOfStock" };
    const all = (...o: object[]) => only(page([{ "@type": "Product", name: "Desk Lamp", offers: o }]));
    expect(all(offer(300), offer(300))).toMatchObject({ price: 300, stock: "in" });
    expect(all(offer(300), offer(300, out))).toMatchObject({ price: 300, stock: "unknown" });
    expect(all(offer(300), offer(280))).toMatchObject({ price: null, currency: "GBP", stock: "in" });
    expect(all(offer(300, N), offer(280)).price).toBeNull();
    expect(all(offer(300, N), offer(280, { ...N, availability: undefined }))).toMatchObject({ price: null, stock: "unknown" });
    expect(all(offer(300, { ...out, priceCurrency: "USD" }), offer(250, { priceCurrency: "EUR" })).price).toBeNull();
    expect(all(offer(300, N), offer(200, U), offer(250, { ...N, ...out })).price).toBeNull();
    expect(all(offer(300, { priceCurrency: "EUR" }), offer(300))).toMatchObject({ price: null, currency: null });
    expect(all(offer(300, N), offer(300, U))).toMatchObject({ price: 300, condition: "used" });
    expect(all(offer(300, out), offer(300, out)).stock).toBe("out");
    expect(all(offer(300), offer("ask")).price).toBeNull();
    expect(all(offer(300), { "@id": "#nowhere" }).price).toBeNull();
  });
});

describe("offers: stock, condition, codes", () => {
  it("reads availability and condition, in any spelling", () => {
    const of = (more: object) => only(page([{ "@type": "Product", name: "Desk Lamp", offers: offer(10, more) }]));
    for (const a of ["https://schema.org/OutOfStock", "http://schema.org/SoldOut", "Discontinued", "out of stock", { "@id": "https://schema.org/OutOfStock" }]) expect(of({ availability: a }).stock).toBe("out");
    for (const a of ["InStock", "in_stock", "https://schema.org/LimitedAvailability", "schema:InStock"]) expect(of({ availability: a }).stock).toBe("in");
    for (const a of [undefined, "PreOrder", "BackOrder", 5, ["InStock", "OutOfStock"], "not in stock"]) expect(of({ availability: a }).stock).toBe("unknown");
    for (const c of ["https://schema.org/RefurbishedCondition", "UsedCondition", "http://schema.org/DamagedCondition", "Refurbished", "used"]) expect(of({ itemCondition: c }).condition).toBe("used");
    expect(of({ itemCondition: "https://schema.org/NewCondition" }).condition).toBe("new");
    for (const c of [undefined, "Unknown", 5]) expect(of({ itemCondition: c }).condition).toBe("unstated");
    expect(only(page([{ ...product("Desk Lamp", 10), itemCondition: "https://schema.org/RefurbishedCondition" }])).condition).toBe("used");
  });

  it("an offer's own codes count over the product's, and offers with codes of their own are variants", () => {
    expect(only(page([product("Desk Lamp", 0, { gtin13: A, sku: "P1", offers: offer(10, { gtin13: B }) })])).identity).toMatchObject({ gtin: B });
    const p = page([product("Desk Lamp", 0, { gtin13: A, offers: [offer(10, { gtin13: A, name: "Black" }), offer(12, { gtin13: B, name: "White" }), offer(14, { itemOffered: { "@type": "Product", gtin13: C } })] })]);
    expect(offers(p).map((o) => [o.identity.gtin, o.price, o.identity.name])).toEqual([[A, 10, "Desk Lamp Black"], [B, 12, "Desk Lamp White"], [C, 14, "Desk Lamp"]]);
    expect(isOffer(mainOffer(p, { name: "Desk Lamp", gtin: B })).price).toBe(12);
    expect(variantsOf(mainOffer(p))).toHaveLength(3);
    // Own skus: which of them the product's GTIN is of cannot be told.
    const q = page([product("Desk Lamp", 0, { gtin13: A, offers: [offer(10, { sku: "L-BLK", availability: "OutOfStock" }), offer(12, { sku: "L-WHT" })] })]);
    expect(mainOffer(q, { name: "Desk Lamp", gtin: A })).toBeNull();
    expect(isOffer(mainOffer(q, { name: "Desk Lamp", sku: "L-BLK" }, "https://shop.example/x")).price).toBe(10);
  });

  it("offers told apart by name, address or what they offer are variants, not sellers", () => {
    const N = { itemCondition: "https://schema.org/NewCondition" };
    const out = { availability: "https://schema.org/OutOfStock" };
    for (const [one, two] of [
      [{ url: "https://shop.example/p/tee?variant=3" }, { url: "https://shop.example/p/tee?variant=2" }], [{ url: "?variant=3" }, {}], [{ name: "Small" }, { name: "Large" }],
      [{ itemOffered: { "@type": "Product", name: "Tee S" } }, { itemOffered: { "@type": "Product", name: "Tee L" } }], [{ name: "One-time purchase" }, { name: "Subscribe & save" }], [{ sku: "T-S" }, { sku: "T-L" }],
    ]) {
      const at = (a: number, b: number) => page([{ "@type": "Product", name: "Tee", gtin13: A, offers: [offer(a, { ...N, ...out, ...one }), offer(b, { ...N, ...two })] }], { url: "https://shop.example/p/tee?variant=1" });
      for (const p of [at(10, 20), at(10, 10)]) {
        expect(variantsOf(mainOffer(p)), JSON.stringify(one)).toHaveLength(2);
        expect(mainOffer(p, { name: "Tee", gtin: A }), JSON.stringify(one)).toBeNull();
        expect(mainOffer(p, { name: "Tee" }, "https://shop.example/p/tee"), JSON.stringify(one)).toBeNull();
      }
    }
    // Their own names tell them apart.
    const p = page([{ "@type": "Product", name: "Tee", offers: [offer(10, { name: "Small" }), offer(20, { name: "Large" })] }]);
    expect(isOffer(mainOffer(p, { name: "Tee Large" })).price).toBe(20);
  });

  it("drops placeholder codes and keeps checksum-valid GTINs only", () => {
    for (const bad of ["N/A", "0000000000000", "does not apply", "", "none", "2222222222222", "0123456789012", "2000000000016", "12345"]) {
      expect(only(page([product("Desk Lamp", 10, { gtin: bad })])).identity.gtin, bad).toBeUndefined();
    }
    for (const bad of ["N/A", "0000000000000", "Does Not Apply", "12", "0-0/0", "-", "yok"]) {
      expect(only(page([product("Desk Lamp", 10, { mpn: bad })])).identity.mpn, bad).toBeUndefined();
    }
    expect(only(page([product("Desk Lamp", 10, { gtin13: "2 000000 000015" })])).identity.gtin).toBe(A);
    expect(only(page([product("Desk Lamp", 10, { gtin13: Number(A) })])).identity.gtin).toBe(A);
    // Two different GTINs on one product: neither can be trusted.
    const two = page([product("Desk Lamp", 10, { gtin13: A, gtin: B })]);
    expect(only(two).identity.gtin).toBeUndefined();
    expect(mainOffer(two, { name: "Desk Lamp", gtin: A })).toBeNull();
  });
});

describe("offers: microdata and meta tags, when JSON-LD has none", () => {
  it("reads them, in that order", () => {
    const micro = [{ price: "49.90", currency: "GBP", gtin: A, availability: "https://schema.org/InStock" }];
    const meta = { price: "49.90", currency: "EUR" };
    expect(only(page([], { micro, meta }))).toEqual({ identity: { name: "Lamp | Shop", gtin: A, currency: "GBP" }, price: 49.9, currency: "GBP", stock: "in", condition: "unstated", source: "micro" });
    expect(only(page([], { meta }))).toMatchObject({ price: 49.9, currency: "EUR", source: "meta", stock: "unknown" });
    expect(only(page([product("Desk Lamp", 10)], { micro, meta })).source).toBe("ld");
    expect(offers(page([], { meta: { price: "49.90" } }))).toMatchObject([{ price: null }]);
    expect(offers(page([{ "@type": "Organization", name: "Shop" }]))).toEqual([]);
  });

  it("two prices without codes are no price; two codes are two products", () => {
    expect(only(page([], { micro: [{ price: "10.00", currency: "GBP" }, { price: "12.00", currency: "GBP" }], meta: { price: "10.00", currency: "GBP" } })).price).toBeNull();
    const p = page([], { micro: [{ price: "10.00", currency: "GBP", gtin: A }, { price: "12.00", currency: "GBP", gtin: B }] });
    expect(isOffer(mainOffer(p, { name: "x", gtin: B })).price).toBe(12);
    expect(variantsOf(mainOffer(p))).toHaveLength(2);
    expect(mainOffer(p, { name: "Lamp | Shop" })).toBeNull(); // the page's title is the name of neither
  });

  it("a product stated without any offer takes the page's one price, but not another code's", () => {
    const bare = { "@type": "Product", name: "Desk Lamp", gtin13: A };
    expect(only(page([bare], { meta: { price: "10.00", currency: "GBP" } }))).toMatchObject({ identity: { name: "Desk Lamp", gtin: A, currency: "GBP" }, price: 10, source: "meta" });
    expect(only(page([bare], { micro: [{ price: "10.00", currency: "GBP", gtin: B }] })).price).toBeNull();
    const meta = { price: "9.00", currency: "GBP" };
    for (const g of [{ "@type": "ProductGroup", name: "Chair", hasVariant: [] }, { "@type": "ProductGroup", name: "Chair" }, { "@type": "Product", name: "Chair", hasVariant: [] }, { "@type": "ProductGroup", name: "Chair", hasVariant: [{ "@type": "Product", name: "Chair red" }] }]) {
      expect(only(page([g], { meta })).price, JSON.stringify(g)).toBeNull();
    }
    expect(only(page([{ ...bare, offers: { "@type": "AggregateOffer", lowPrice: 10 } }], { meta: { price: "10.00", currency: "GBP" } })).price).toBeNull();
  });
});

describe("mainOffer: variants and carousels", () => {
  it("six variants, three prices: the watched one's own price", () => {
    GTINS.forEach((gtin, i) => expect(isOffer(mainOffer(page([group()]), { name: "Velvet Chair", gtin })).price).toBe([199, 249, 299][i % 3]));
    expect(isOffer(mainOffer(page([group()]), { name: "Velvet Chair", gtin: `0${B}` })).price).toBe(249); // leading zeros
    expect(mainOffer(page([group()]), { name: "Velvet Chair colour 0", gtin: "2000000000077" })).toBeNull();
  });

  it("six variants without an identity and no code in the address: all six, never a guess", () => {
    const found = variantsOf(mainOffer(page([group()])));
    expect(found).toHaveLength(6);
    expect(found.map((o) => o.identity.brand)).toEqual(Array(6).fill("Norrhem"));
    expect(variantsOf(mainOffer(page([group(), group()])))).toHaveLength(6); // stated twice
    // Variants without names or codes inherit the group's name and are still six things, also with equal prices or one in stock.
    const bare = { "@type": "ProductGroup", name: "Velvet Chair", hasVariant: GTINS.map((_, i) => ({ "@type": "Product", offers: offer(199, { itemCondition: "NewCondition", availability: i ? "OutOfStock" : "InStock" }) })) };
    expect(variantsOf(mainOffer(page([bare])))).toHaveLength(6);
    expect(mainOffer(page([bare]), { name: "Velvet Chair" })).toBeNull();
    // A variant stated elsewhere still counts: the one that is here is not the only one.
    const here = { "@type": "Product", sku: "VC-100", name: "Velvet Chair red", offers: offer(199) };
    for (const there of [{ "@id": "#nowhere" }, { url: "https://shop.example/chair-blue" }]) expect(variantsOf(mainOffer(page([{ "@type": "ProductGroup", name: "Velvet Chair", hasVariant: [here, there] }])))).toHaveLength(2);
  });

  it("takes the variant whose code or sku is in the address, on whole tokens", () => {
    const at = (url: string, ld: object = group()) => mainOffer(page([ld], { url }));
    expect(isOffer(at(`https://shop.example/chair/${B}`)).identity.gtin).toBe(B);
    expect(isOffer(at("https://shop.example/chair-vc-102.html")).identity.gtin).toBe(C);
    expect(isOffer(at("https://shop.example/chair?sku=VC-104&x=1")).identity.gtin).toBe("2000000000053");
    expect(variantsOf(at("https://shop.example/chair-vc-1021"))).toHaveLength(6);
    expect(variantsOf(at("https://shop.example/vc-102/vc-103"))).toHaveLength(6);
    const short = { "@type": "ProductGroup", name: "Socks", hasVariant: ["12", "34"].map((sku) => ({ "@type": "Product", sku, name: `Socks ${sku}`, offers: offer(Number(sku)) })) };
    expect(variantsOf(at("https://shop.example/12-pack-123", short))).toHaveLength(2);
    expect(isOffer(at("https://shop.example/socks/12", short)).price).toBe(12);
    expect(isOffer(at("https://shop.example/socks/34/", short)).price).toBe(34);
    for (const url of ["/socks?page=12", "/socks?qty=34", "/socks?sku=12", "/c/12/socks"]) expect(variantsOf(at(`https://shop.example${url}`, short)), url).toHaveLength(2);
    const lamps = { "@type": "ProductGroup", name: "Lamp", hasVariant: ["FL2001", "DL-100", "DL-100-B"].map((sku, i) => ({ "@type": "Product", sku, name: `Lamp ${sku}`, offers: offer(10 + i) })) };
    for (const url of ["/desk-lamp?from=FL2001", "/lamp-dl-100-black", "/desk-lamp?ref=x&utm_id=FL2001"]) expect(variantsOf(at(`https://shop.example${url}`, lamps)), url).toHaveLength(3);
    for (const [url, price] of [["/lamp-dl-100", 11], ["/lamp-dl-100.html", 11], ["/lamp-dl-100-b", 12], ["/lamp-dl100b-x", 12], ["/lamp?pid=fl2001", 10], ["/lamp?product_id=DL-100-B", 12], ["/fl2001-brass-lamp", 10]] as const) expect(isOffer(at(`https://shop.example${url}`, lamps)).price, url).toBe(price);
    const words = { "@type": "ProductGroup", name: "Table", hasVariant: ["Walnut", "Birchwood"].map((sku) => ({ "@type": "Product", sku, name: `Table ${sku}`, offers: offer(5) })) };
    expect(variantsOf(at("https://shop.example/birchwood-table", words))).toHaveLength(2);
    expect(variantsOf(at("https://shop.example/%E0%A4%A", short))).toHaveLength(2); // an address that cannot be decoded
  });

  it("never returns a cheaper product from a carousel", () => {
    const cheap = product("Cheap Lamp", 9, { gtin13: B, sku: "CHEAP-1" });
    const list = { "@type": "ItemList", itemListElement: [{ "@type": "ListItem", item: cheap }, cheap] };
    for (const ld of [
      [product("Desk Lamp", 99, { gtin13: A, isRelatedTo: [cheap], isSimilarTo: cheap, isAccessoryOrSparePartFor: cheap })],
      [product("Desk Lamp", 99, { gtin13: A }), list],
      [list, { "@type": "ItemPage", mainEntity: product("Desk Lamp", 99, { gtin13: A }) }],
      [{ "@graph": [list, { "@type": "WebPage", mainEntity: { "@id": "#m" } }, { ...product("Desk Lamp", 99, { gtin13: A }), "@id": "#m" }, cheap] }],
    ]) {
      const p = page(ld);
      expect(isOffer(mainOffer(p)).price).toBe(99);
      expect(isOffer(mainOffer(p, { name: "Desk Lamp", gtin: A })).price).toBe(99);
      expect(isOffer(mainOffer(p, { name: "Desk Lamp" })).price).toBe(99);
      expect(mainOffer(p, { name: "Something else", gtin: C })).toBeNull();
    }
    expect(mainOffer(page([product("Desk Lamp", 99), list]), { name: "Cheap Lamp", gtin: B })).toBeNull();
    // Nothing but a carousel: not the page's product, unless the code is exactly the watch's.
    expect(mainOffer(page([list]))).toBeNull();
    expect(mainOffer(page([list]), { name: "Cheap Lamp" })).toBeNull();
    expect(isOffer(mainOffer(page([list]), { name: "Cheap Lamp", gtin: B })).price).toBe(9);
    expect(isOffer(mainOffer(page([list], { meta: { price: "99.00", currency: "GBP" } }))).price).toBe(99);
  });

  it("several unrelated top-level products are variants, the same one twice is one", () => {
    expect(variantsOf(mainOffer(page([product("Desk Lamp", 99), product("Floor Lamp", 9)])))).toHaveLength(2);
    expect(isOffer(mainOffer(page([product("Desk Lamp", 99), product("Desk lamp", 99, { sku: "S1" })]))).price).toBe(99);
    expect(isOffer(mainOffer(page([product("Desk Lamp", 99, { sku: "S1" }), product("Desk Lamp", 89, { sku: "S1" })]))).price).toBeNull();
    // The same name at another address is another product, unless a code says otherwise.
    for (const [a, b] of [[{ url: "/red" }, { url: "/blue" }], [{ "@id": "#red" }, { "@id": "#blue" }]]) {
      expect(variantsOf(mainOffer(page([product("Desk Lamp", 99, a), product("Desk Lamp", 99, b)])))).toHaveLength(2);
      expect(isOffer(mainOffer(page([product("Desk Lamp", 99, { ...a, gtin13: A }), product("Desk Lamp", 99, { ...b, gtin13: A })]))).price).toBe(99);
    }
    // A page that names its main product while the address names another: no guess.
    const other = product("Floor Lamp", 9, { sku: "FL-2001" });
    expect(variantsOf(mainOffer(page([{ "@type": "WebPage", mainEntity: product("Desk Lamp", 99, { sku: "DL-1001" }) }, other], { url: "https://shop.example/fl-2001" })))).toHaveLength(2);
  });
});

describe("mainOffer: a variant's own address", () => {
  const P = "https://shop.example/products/tee";
  const out = { availability: "https://schema.org/OutOfStock" };
  const tee = (urls: (string | undefined)[], more: (i: number) => object = () => ({})) => ({
    "@type": "ProductGroup", name: "Tee", hasVariant: urls.map((url, i) => ({ "@type": "Product", name: `Tee ${i}`, offers: offer(10 * (i + 1), { url }), ...more(i) })),
  });
  const URLS = [`${P}?variant=1`, `${P}?variant=2`, `${P}?variant=3`];

  it("picks the variant whose address is the page's", () => {
    URLS.forEach((url, i) => expect(isOffer(mainOffer(page([tee(URLS)], { url }))).price).toBe(10 * (i + 1)));
    expect(variantsOf(mainOffer(page([tee(URLS)], { url: P })))).toHaveLength(3);
    expect(variantsOf(mainOffer(page([tee(URLS)], { url: `${P}?variant=4` })))).toHaveLength(3);
    expect(variantsOf(mainOffer(page([tee(URLS)], { url: "https://other.example/products/tee?variant=1" })))).toHaveLength(3);
    // The old misreading: the one out of stock is the page's, the other is the one in stock.
    const flat = { "@type": "Product", name: "Tee", gtin13: A, offers: [offer(10, { ...out, url: URLS[0] }), offer(20, { url: URLS[1] })] };
    for (const id of [undefined, { name: "Tee" }, { name: "Tee", gtin: A }]) expect(isOffer(mainOffer(page([flat], { url: `${P}?variant=1` }), id, id && `${P}?variant=1`))).toMatchObject({ price: 10, stock: "out" });
    // Variants that state their own address, not their offer's; a top-level product among others.
    const own = { "@type": "ProductGroup", name: "Tee", hasVariant: [{ "@type": "Product", url: URLS[0], offers: offer(10) }, { url: URLS[1] }] };
    expect(isOffer(mainOffer(page([own], { url: URLS[0] as string }))).price).toBe(10);
    expect(isOffer(mainOffer(page([product("Desk Lamp", 99, { url: "/lamp" }), product("Cheap Lamp", 9, { url: "/cheap" })], { url: "https://shop.example/lamp" }))).price).toBe(99);
  });

  it("ignores tracking and the fragment, and resolves relative addresses", () => {
    expect(isOffer(mainOffer(page([tee(URLS)], { url: `${P}/?utm_source=x&gclid=1&variant=2&fbclid=3#reviews` }))).price).toBe(20);
    expect(isOffer(mainOffer(page([tee(URLS.map((u) => `${u}&utm_medium=feed#v`))], { url: `${P}?variant=2` }))).price).toBe(20);
    expect(isOffer(mainOffer(page([tee(["?variant=1", "/products/tee?variant=2", "tee?variant=3"])], { url: `${P}?variant=2` }))).price).toBe(20);
    expect(isOffer(mainOffer(page([tee(["/products/tee?variant=1&size=s", "/products/tee?size=s&variant=2"])], { url: `${P}?variant=2&size=s` }))).price).toBe(20);
    expect(variantsOf(mainOffer(page([tee([`${P}#red`, `${P}#blue`])], { url: `${P}#red` })))).toHaveLength(2);
    expect(variantsOf(mainOffer(page([tee(URLS)], { url: `${P}?variant=2&size=s` })))).toHaveLength(3);
  });

  it("two that state the page's address settle nothing, nor does an address lent by the product", () => {
    expect(variantsOf(mainOffer(page([tee([URLS[0], URLS[0], URLS[1]])], { url: URLS[0] as string })))).toHaveLength(3);
    expect(variantsOf(mainOffer(page([{ "@type": "Product", name: "Tee", url: P, offers: [offer(10, { name: "Small" }), offer(20, { name: "Large", url: URLS[1] })] }], { url: P })))).toHaveLength(2);
  });

  it("not against a code or sku in the address, or the page's own main product", () => {
    const skus = tee([`${P}/ts-1002`, "/b", "/c"], (i) => ({ sku: `TS-100${i}` }));
    expect(variantsOf(mainOffer(page([skus], { url: `${P}/ts-1002` })))).toHaveLength(3);
    expect(isOffer(mainOffer(page([tee(URLS.map((u) => u.replace("tee", "ts-1000")), () => ({ sku: "TS-1000" }))], { url: `${P.replace("tee", "ts-1000")}?variant=2` }))).price).toBe(20); // one sku for all says nothing
    const main = { "@type": "WebPage", mainEntity: product("Desk Lamp", 99) };
    expect(variantsOf(mainOffer(page([main, product("Floor Lamp", 9, { url: "/p/lamp" })])))).toHaveLength(2);
  });

  it("with an identity: only where nothing contradicts it, and only at the watch's own address", () => {
    const url = URLS[1] as string;
    const at = (more: (i: number) => object, id: Parameters<typeof mainOffer>[1], home: string | undefined = url) => mainOffer(page([tee(URLS, (i) => ({ name: undefined, ...more(i) }))], { url }), id, home);
    expect(isOffer(at(() => ({}), { name: "Tee" })).price).toBe(20);
    expect(isOffer(at(() => ({}), { name: "Tee", gtin: A })).price).toBe(20);
    expect(isOffer(at(() => ({}), { name: "Tee" }, `${url}&utm_source=x#top`)).price).toBe(20);
    expect(at((i) => ({ gtin13: GTINS[i] }), { name: "Tee", gtin: "2000000000077" })).toBeNull();
    expect(isOffer(at((i) => ({ gtin13: GTINS[i] }), { name: "Tee", gtin: C })).price).toBe(30); // the code, not the address
    expect(at((i) => ({ sku: `S${i}` }), { name: "Tee", sku: "S9" })).toBeNull();
    expect(isOffer(at((i) => ({ sku: `S${i}` }), { name: "Tee", sku: "S0" })).price).toBe(10);
    expect(at(() => ({}), { name: "Another thing" })).toBeNull();
    expect(at(() => ({}), { name: "Tee" }, URLS[0])).toBeNull(); // sent on to another variant's address
    expect(at(() => ({}), { name: "Tee" }, "https://elsewhere.example/tee")).toBeNull();
    expect(isOffer(at((i) => ({ name: `Tee ${i}` }), { name: "Tee 0" })).price).toBe(10); // its own name, not the address
    // One manufacturer number or GTIN for all: the address tells which.
    expect(isOffer(at(() => ({ brand: "N", mpn: "VC-1" }), { name: "Old", brand: "N", mpn: "VC-1" })).price).toBe(20);
    expect(isOffer(at((i) => ({ gtin13: A, sku: `S${i}` }), { name: "Old", gtin: A })).price).toBe(20);
    expect(at((i) => ({ gtin13: A, sku: `S${i}` }), { name: "Old", gtin: A, sku: "S9" })).toBeNull();
  });
});

describe("mainOffer: another variant than the address's", () => {
  const P = "https://shop.example/p/tee";
  const list = (...variants: [number, string?][]) => ({ "@type": "Product", name: "Tee", offers: variants.map(([price, url]) => offer(price, { url })) });
  const id = { name: "Tee", currency: "GBP" };

  it("is never returned once the watched one has gone", () => {
    const first = isOffer(mainOffer(page([list([10, `${P}?variant=1`], [20, `${P}?variant=2`])], { url: `${P}?variant=1` })));
    expect(first).toMatchObject({ price: 10, url: `${P}?variant=1`, identity: id });
    for (const left of [list([20, `${P}?variant=2`]), list([20, "/p/tee?variant=2"]), list([20, `http://www.shop.example/p/tee?utm_source=x&variant=2#a`]), { ...list([20, `${P}?variant=2`]), url: `${P}?variant=1` },
      { "@type": "Product", name: "Tee", url: `${P}?variant=2`, offers: offer(20) }, { ...list([20, `${P}?variant=2`]), gtin13: A }]) {
      const name = JSON.stringify(left);
      for (const url of [`${P}?variant=1`, P, `${P}?variant=2`]) {
        expect(mainOffer(page([left], { url }), id, `${P}?variant=1`), `${url} ${name}`).toBeNull();
        expect(mainOffer(page([left], { url }), { ...id, gtin: A }, `${P}?variant=1`), `${url} ${name}`).toBeNull();
      }
      expect(mainOffer(page([left], { url: `${P}?variant=1` })), name).toBeNull();
      expect(mainOffer(page([left], { url: `${P}?variant=1` }), id), name).toBeNull();
    }
    expect(mainOffer(page([list([20, `${P}?variant=2`])], { url: `https://shop.example/collections/all/p/tee?variant=1` }))).toBeNull();
    expect(variantsOf(mainOffer(page([list([20, `${P}?variant=2`], [30, `${P}?variant=3`])], { url: `${P}?variant=1` })))).toHaveLength(2);
    expect(variantsOf(mainOffer(page([list([10], [20, `${P}?variant=2`])], { url: `${P}?variant=1` })))).toHaveLength(2); // the other is not it just because this one is not
  });

  it("an ordinary single product that states a variant is read", () => {
    for (const url of [P, `${P}?variant=44`, `${P}?utm_source=x`, `https://shop.example/collections/all/p/tee`]) {
      expect(isOffer(mainOffer(page([list([99, `${P}?variant=44`])], { url })), ).price, url).toBe(99);
      expect(isOffer(mainOffer(page([list([99, `${P}?variant=44`])], { url }), id, url)).price, url).toBe(99);
    }
    expect(isOffer(mainOffer(page([list([99, `${P}?variant=44`])], { url: P }), id, "https://elsewhere.example/p/tee?variant=1")).price).toBe(99); // another shop's number
  });

  it("states where each one is, absolute, web addresses only", () => {
    const found = variantsOf(mainOffer(page([list([10, "?variant=1"], [20, "/p/tee?variant=2"], [30, "javascript:alert(1)"])], { url: P })));
    expect(found.map((o) => o.url)).toEqual([`${P}?variant=1`, `${P}?variant=2`, undefined]);
  });

  it("a fragment never picks one of several", () => {
    expect(variantsOf(mainOffer(page([list([10, "#red"], [20, "?variant=2"])], { url: P })))).toHaveLength(2);
    expect(variantsOf(mainOffer(page([list([10, "#red"], [20, "#blue"])], { url: `${P}#red` })))).toHaveLength(2);
    expect(mainOffer(page([list([10, "#red"], [20, "?variant=2"])], { url: P }), id, P)).toBeNull();
  });
});

describe("mainOffer: a variant known by its address alone", () => {
  const T = "https://shop.example/tee";
  const flat = (...v: [number, string][]) => ({ "@type": "Product", name: "Tee", url: T, offers: v.map(([n, url]) => offer(n, { url })) });
  const bunch = (...v: [number, string][]) => ({ "@type": "ProductGroup", name: "Tee", url: T, hasVariant: v.map(([n, url]) => ({ "@type": "Product", offers: offer(n, { url }) })) });
  const own = (...v: [number, string][]) => ({ "@type": "ProductGroup", name: "Tee", hasVariant: v.map(([n, url]) => ({ "@type": "Product", url, offers: offer(n) })) });

  it.each([["/tee/red", "/tee/blue"], ["?variant=1", "/tee-2"], ["?color=red", "?variant=2"], ["", "?variant=2"], ["?variant=1", "?Variant=2"], ["#red", "#blue"], ["?variant=1", "?variant=2"], ["/red", "/blue#x"]])("%s, then only %s", (a, b) => {
    const [red, blue] = [a, b].map((x) => (x.startsWith("/") ? `https://shop.example${x}` : `${T}${x}`)) as [string, string];
    for (const [kind, of] of Object.entries({ flat, bunch, own })) {
      const both = page([of([10, red], [20, blue])], { url: red });
      const found = mainOffer(both);
      // A fragment picks none: the user does.
      const first = found && "variants" in found ? (found.variants.find((o) => o.url === red) as Offer) : (found as Offer);
      expect(first, kind).toMatchObject({ price: 10, url: red, identity: { name: "Tee", at: red } });
      expect("variants" in (found ?? {}), kind).toBe(a.startsWith("#"));
      for (const url of [red, T, blue]) {
        for (const home of [red, undefined]) {
          const note = `${kind} ${url} ${home}`;
          expect(mainOffer(page([of([20, blue])], { url }), first.identity, home), note).toBeNull();
          expect(mainOffer(page([of([20, blue], [30, `${T}?z=3`])], { url }), first.identity, home), note).toBeNull();
          expect(isOffer(mainOffer(page([of([11, red])], { url }), first.identity, home)).price, note).toBe(11);
          expect(isOffer(mainOffer(page([of([20, blue], [12, red])], { url }), first.identity, home)).price, note).toBe(12);
        }
      }
      expect(mainOffer(page([of([20, blue])], { url: "https://elsewhere.example/tee" }), first.identity, red), kind).toBeNull();
    }
  });

  it("still not against a code, and not when two state the address", () => {
    const id = { name: "Tee", at: `${T}?variant=1` };
    const at = (...more: object[]) => page([{ "@type": "ProductGroup", name: "Tee", hasVariant: more.map((m, i) => ({ "@type": "Product", offers: offer(10 + i, { url: `${T}?variant=1` }), ...m })) }], { url: T });
    expect(isOffer(mainOffer(at({}), id, T)).price).toBe(10);
    expect(mainOffer(at({ gtin13: B }), { ...id, gtin: A }, T)).toBeNull();
    expect(mainOffer(at({ sku: "S2" }), { ...id, sku: "S1" }, T)).toBeNull();
    expect(mainOffer(at({}, {}), id, T)).toBeNull();
    expect(mainOffer(at({ name: "Mug" }), id, T)).toBeNull();
  });

  it("is not set where a code, sku or name of its own tells it, or it is the only one", () => {
    const kinds = (more: (i: number) => object) => page([{ "@type": "ProductGroup", name: "Tee", hasVariant: [1, 2].map((i) => ({ "@type": "Product", offers: offer(i, { url: `?variant=${i}` }), ...more(i) })) }], { url: `${T}?variant=1` });
    for (const more of [(i: number) => ({ gtin13: GTINS[i] }), (i: number) => ({ sku: `S${i}` }), (i: number) => ({ name: `Tee ${i}` })]) expect(isOffer(mainOffer(kinds(more))).identity.at).toBeUndefined();
    // What another one lacks, or shares, tells nothing once only that one is left.
    for (const more of [(i: number) => (i === 1 ? { gtin13: A } : {}), () => ({ mpn: "M-1", brand: "N" }), (i: number) => ({ name: i === 1 ? "Tee" : "Tee 2" })]) expect(isOffer(mainOffer(kinds(more))).identity.at).toBe(`${T}?variant=1`);
    expect(isOffer(mainOffer(page([flat([10, `${T}?variant=1`])], { url: T }))).identity.at).toBeUndefined();
  });

  it("another language, or a theme that states one variant for all, is not another variant", () => {
    for (const key of ["lang", "locale", "currency", "country", "page"]) {
      const p = page([flat([99, `${T}?${key}=tr`])], { url: `${T}?${key}=en` });
      expect(isOffer(mainOffer(p)).price, key).toBe(99);
      expect(isOffer(mainOffer(p, { name: "Tee" }, p.url)).price, key).toBe(99);
    }
    for (const [a, b] of [["size=M", "size=m"], ["color=Red", "color=RED"]]) {
      const p = page([flat([99, `${T}?${b}`])], { url: `${T}?${a}` });
      expect(isOffer(mainOffer(p)).price, a).toBe(99);
      expect(isOffer(mainOffer(p, isOffer(mainOffer(p)).identity, p.url)).price, a).toBe(99);
    }
    const theme = { ...flat([99, `${T}?variant=44`]), sku: "S1" };
    const p = page([theme], { url: `${T}?variant=45` });
    expect(isOffer(mainOffer(p, { name: "Tee", sku: "S1" }, p.url)).price).toBe(99);
    expect(mainOffer(p, { name: "Tee", sku: "S1" })).toBeNull(); // whose sku it is was not said
    expect(mainOffer(p, { name: "Tee" }, p.url)).toBeNull();
    for (const key of ["variant", "Variant", "color", "attribute_pa_size", "sku"]) expect(mainOffer(page([flat([99, `${T}?${key}=1`])], { url: `${T}?${key}=2` })), key).toBeNull();
  });
});

describe("mainOffer: one product stated twice", () => {
  const P = "https://shop.example/p/lamp";
  const lamp = (more: object = {}, offerMore: object = {}) => product("Lamp", 0, { offers: offer(99, offerMore), ...more });
  const review = (more: object = {}) => ({ "@type": "Product", name: "Lamp", aggregateRating: { "@type": "AggregateRating", ratingValue: 4.5 }, ...more });

  it("is one", () => {
    const cases: [string, object[], string?][] = [
      ["an offer's fragment", [lamp({ sku: "L1" }, { url: P }), lamp({ sku: "L1" }, { url: `${P}#buy` })]],
      ["http and https", [lamp({ url: P }), lamp({ url: "http://www.shop.example/p/lamp" })], `${P}?color=red`],
      ["theme and app", [lamp({ url: P, sku: "L1" }, { url: `${P}?variant=44` }), lamp({ sku: "L1", "@id": "#app" }, { url: `${P}?variant=44`, sku: "L1" })], "https://shop.example/collections/all/p/lamp"],
      ["a fragment, no sku", [lamp({ url: P }), lamp({ url: `${P}#product` })]],
      ["tracking, no sku", [lamp({ url: P }), lamp({ url: `${P}?utm_source=feed` })]],
      ["equal sku, other node", [lamp({ sku: "L1", "@id": "#a", url: P }), lamp({ sku: "L1", "@id": "#b", url: "https://shop.example/x" })]],
      ["reviews, another @id", [lamp({ "@id": "#product" }), review({ "@id": "#reviews" })]],
      ["reviews first", [review({ "@id": "#reviews", url: `${P}#reviews` }), lamp({ "@id": "#product", url: P, sku: "L1" })]],
      ["reviews with the page's address", [lamp({}, { url: `${P}?variant=44` }), review({ url: P, gtin13: A })]],
      ["reviews twice", [review({ "@id": "#r1" }), lamp({ "@id": "#product" }), review({ "@id": "#r2" })]],
    ];
    for (const [name, ld, url] of cases) {
      const p = page(ld, { url: url ?? P });
      expect(isOffer(mainOffer(p)).price, name).toBe(99);
      expect(isOffer(mainOffer(p, { name: "Lamp" }, url ?? P)).price, name).toBe(99);
    }
  });

  it("is one by its name and own address, and is read again", () => {
    const offerAt = { url: `${P}?variant=44` };
    const theme = { "@type": "Product", name: "Lamp", sku: "LAMP1", url: "/p/lamp", offers: [offer(99, { ...offerAt, sku: "LAMP1" })] };
    const app = { "@type": "Product", name: "Lamp", offers: offer(99, offerAt) };
    for (const ld of [[theme, app], [app, theme], [theme, { ...app, "@id": "#app", gtin13: A }], [{ ...theme, "@id": "#a", sku: undefined, offers: [offer(99, offerAt)] }, { ...app, "@id": "#b" }], [theme, app, product("Cheap Lamp", 9, { url: "/cheap" })], [product("Lamp", 99, { sku: "LAMP1" }), product("Lamp", 99), product("Cheap Lamp", 9)]]) {
      for (const url of [P, `${P}?variant=44`]) {
        const p = page(ld, { url });
        const found = mainOffer(p);
        const first = found && "variants" in found ? (found.variants[0] as Offer) : (found as Offer);
        expect(first, JSON.stringify(ld)).toMatchObject({ price: 99, identity: { name: "Lamp" } });
        expect(first.identity.at, JSON.stringify(ld)).toBeUndefined();
        expect(isOffer(mainOffer(p, first.identity, url)).price, JSON.stringify(ld)).toBe(99);
      }
    }
    // Two prices are none; two codes, names or addresses are two.
    expect(isOffer(mainOffer(page([theme, { ...app, offers: offer(79, offerAt) }]))).price).toBeNull();
    for (const other of [{ ...app, sku: "L2" }, { ...app, name: "Lamp 2" }, { ...app, offers: offer(99, { url: `${P}?variant=45` }) }]) expect(offers(page([theme, other])), JSON.stringify(other)).toHaveLength(2);
    // An address that another one states too never becomes the watch's.
    const twins = { "@type": "ProductGroup", name: "Lamp", url: P, hasVariant: [1, 2].map((n) => ({ "@type": "Product", offers: offer(n, offerAt) })) };
    for (const v of variantsOf(mainOffer(page([twins])))) expect(v.identity).toEqual({ name: "Lamp", currency: "GBP", told: "none" });
  });

  it("is not one where a code, name or address says otherwise", () => {
    for (const other of [review({ sku: "L2" }), review({ name: "Other" }), review({ url: "https://shop.example/p/other-lamp" }), review({ gtin13: B })]) {
      expect(variantsOf(mainOffer(page([lamp({ sku: "L1", gtin13: A }), other], { url: P }))), JSON.stringify(other)).toHaveLength(2);
    }
  });

  it("the page's own product is not handed to one of the same name elsewhere", () => {
    const bare = (more: object = {}) => ({ "@type": "Product", name: "Lamp", gtin13: A, ...more });
    const mini = product("Lamp", 79, { url: `${P}-mini` });
    const groupOf = { "@type": "ProductGroup", name: "Lamps", hasVariant: [{ "@type": "Product", name: "Lamp", sku: "a1", offers: offer(10) }, { "@type": "Product", name: "Lamp 2", sku: "a2", offers: offer(20) }] };
    const pages: [string, unknown[]][] = [
      ["elsewhere", [bare({ url: P }), mini]], ["no url", [bare(), mini]], ["mini's offer says it", [bare(), product("Lamp", 79, { offers: offer(79, { url: `${P}-mini` }) })]],
      ["a group's variant", [bare(), groupOf]], ["a group's variant, at the page's address", [bare({ url: P }), groupOf]], ["another variant", [bare({ url: `${P}?variant=1` }), product("Lamp", 79, { url: `${P}?variant=2` })]],
      ["only the last part", [bare({ url: P }), product("Lamp", 79, { url: "https://shop.example/mini/lamp" })]],
    ];
    for (const [name, ld] of pages) {
      for (const all of [ld, [...ld].reverse()]) {
        const found = [mainOffer(page(all, { url: P })), mainOffer(page(all, { url: P }), { name: "Lamp", gtin: A }, P)];
        for (const f of found) if (f && !("variants" in f)) expect(f.identity.gtin === A ? f.price : null, name).toBeNull();
        expect(offers(page(all, { url: P })).some((o) => o.identity.gtin === A && o.price !== null), name).toBe(false);
        expect(found[1], name).toMatchObject({ price: null });
      }
    }
    // Without a GTIN the last part of the path is enough (a collection, a language); with one, the same address is.
    expect(isOffer(mainOffer(page([review({ url: "https://shop.example/en/p/lamp" }), lamp({ url: P })], { url: P }))).price).toBe(99);
    expect(isOffer(mainOffer(page([bare({ url: P }), lamp({ url: P })], { url: P }), { name: "Lamp", gtin: A }, P)).price).toBe(99);
    expect(isOffer(mainOffer(page([bare(), lamp()], { url: P }), { name: "Lamp", gtin: A }, P)).price).toBe(99);
    // A review block does not stand beside variants either, unless it states a code they lack.
    const tees = { "@type": "Product", name: "Lamp", url: P, offers: [offer(1, { url: `${P}?variant=1` }), offer(2, { url: `${P}?variant=2` })] };
    expect(offers(page([tees, review()], { url: P }))).toHaveLength(2);
    expect(offers(page([tees, review({ sku: "R-9" })], { url: P }))).toHaveLength(3);
  });

  it("two prices for one sku are no price, also where the address names one of them", () => {
    const a = lamp({ sku: "LAMP1", url: P });
    const b = product("Lamp", 79, { sku: "LAMP1", url: `${P}-b` });
    for (const ld of [[a, b], [a, { ...b, brand: "Lumo" }], [a, { ...b, brand: "Lumo" }, product("Cheap Lamp", 9, { url: "/cheap" })]]) {
      for (const id of [undefined, { name: "Lamp" }, { name: "Lamp", sku: "LAMP1" }]) {
        const found = mainOffer(page(ld, { url: P }), id, P);
        if (found && "variants" in found) expect(found.variants.every((o) => o.identity.name !== "Lamp" || o.price === null)).toBe(true);
        else expect(found?.price ?? null).toBeNull();
      }
    }
    const tee = { "@type": "Product", name: "Tee", offers: [offer(10, { sku: "T", url: "?variant=1" }), offer(20, { sku: "T", url: "?variant=2" })] };
    expect(isOffer(mainOffer(page([tee], { url: `${P}?variant=1` }))).price).toBeNull();
  });
});

// What is left of a page once the watched one has gone, and the page read again as it was.
describe("mainOffer: a code the page no longer states", () => {
  const T = "https://shop.example/tee/sku1001";
  const tee = (...o: object[]) => ({ "@type": "Product", name: "Tee", offers: o });
  const bunch = (...v: object[]) => ({ "@type": "ProductGroup", name: "Tee", hasVariant: v.map((o) => ({ "@type": "Product", offers: o })) });
  const at = (ld: object, more: Partial<PageData> = {}) => page([ld], { url: T, ...more });

  it("a variant chosen by its code is not the one that states none", () => {
    for (const of of [tee, bunch]) {
      for (const code of [{ sku: "SKU1001" }, { gtin13: A }, { sku: "SKU1001", gtin13: A }]) {
        const url = `https://shop.example/tee/${"sku" in code ? "sku1001" : A}`;
        for (const other of [{ url: "?v=2" }, { url: "/tee/blue" }, { url: `${url}#blue` }, { url }, {}]) {
          const note = JSON.stringify([code, other]);
          const both = page([of(offer(10, code), offer(20, other))], { url });
          const found = mainOffer(both);
          const first = found && "variants" in found ? (found.variants[0] as Offer) : (found as Offer);
          expect(first, note).toMatchObject({ price: 10, identity: code.sku ? { sku: "SKU1001" } : { gtin: A } });
          expect(isOffer(mainOffer(both, first.identity, url)).price, note).toBe(10);
          expect(isOffer(mainOffer(page([of(offer(12, code))], { url }), first.identity, url)).price, note).toBe(12);
          for (const here of [url, `${url}?v=2`]) for (const home of [url, undefined]) expect(mainOffer(page([of(offer(20, other))], { url: here }), first.identity, home), note).toBeNull();
        }
      }
    }
  });

  it("also where the product's own code would be lent to the one left", () => {
    const own = (...o: object[]) => at({ ...tee(...o), sku: "SKU1001" });
    for (const other of [{ url: "?v=2" }, {}, { name: "Tee" }]) {
      const both = own(offer(10, { sku: "SKU1001", gtin13: A }), offer(20, other));
      const found = mainOffer(both);
      const { identity } = found && "variants" in found ? (found.variants[0] as Offer) : (found as Offer);
      expect(isOffer(mainOffer(both, identity, T)).price).toBe(10);
      for (const home of [T, undefined]) expect(mainOffer(own(offer(20, other)), identity, home), JSON.stringify(other)).toBeNull();
    }
    // Nor the product's own address.
    const both = page([{ ...tee(offer(20, { sku: "SKU2002", name: "Tee blue" }), offer(10, { url: "/tee" }), offer(30, { sku: "SKU2002" })), url: "/tee", sku: "SKU1001" }], { url: "https://shop.example/tee" });
    const first = isOffer(mainOffer(both));
    expect(first.price).toBe(10);
    expect(mainOffer(page([{ ...tee(offer(30, { sku: "SKU2002" })), url: "/tee" }], { url: "https://shop.example/tee" }), first.identity, "https://shop.example/tee")).toBeNull();
  });

  it("says what told it, never with an address no page states", () => {
    const kept = (ld: object, n = 0) => { const found = mainOffer(at(ld)); const o = found && "variants" in found ? found.variants[n] : (found as Offer); return { at: o?.identity.at, told: o?.identity.told }; };
    expect(kept(tee(offer(10, { sku: "SKU1001" }), offer(20, { url: "?v=2" })))).toEqual({ told: "offer" });
    expect(kept({ "@type": "ProductGroup", name: "Tee", hasVariant: [product("Tee", 10, { sku: "SKU1001" }), product("Tee", 20, { url: "?v=2" })] })).toEqual({ told: "page" });
    expect(kept(bunch(offer(10), offer(20, { sku: "SKU2002" })))).toEqual({ told: "none" });
    expect(kept(tee(offer(10, { sku: "SKU1001", url: T }), offer(20, { url: "?v=2" })))).toEqual({ at: T });
    expect(kept(tee(offer(10, { sku: "SKU1001" }), offer(20, { sku: "SKU2002" })))).toEqual({});
    // "none" is never read, not even by its codes; nor is anything else that is not known.
    const one = at(tee(offer(10, { sku: "SKU1001" })));
    for (const told of ["none", "x"] as "none"[]) expect(mainOffer(one, { name: "Tee", sku: "SKU1001", told }, T)).toBeNull();
    for (const told of ["page", "offer"] as const) {
      expect(isOffer(mainOffer(one, { name: "Tee", sku: "SKU1001", told }, T)).price).toBe(10);
      for (const id of [{ name: "Tee", sku: "SKU1001", gtin: A }, { name: "Tee 2", sku: "SKU1001" }, { name: "Tee" }]) expect(mainOffer(one, { ...id, told }, T)).toBeNull();
    }
    const lent = at({ ...tee(offer(10)), sku: "SKU1001" });
    expect(isOffer(mainOffer(lent, { name: "Tee", sku: "SKU1001", told: "page" }, T)).price).toBe(10);
    expect(mainOffer(lent, { name: "Tee", sku: "SKU1001", told: "offer" }, T)).toBeNull();
  });

  it("nor when the watch was kept without more than that code", () => {
    for (const id of [{ sku: "SKU1001" }, { brand: "N", mpn: "VC-1" }, { gtin: A }, { gtin: A, sku: "SKU1001" }]) {
      for (const left of [tee(offer(20, { url: "?v=2" })), { ...tee(offer(20)), url: "/tee/blue" }, tee(offer(20, { url: `${T}#blue` })), bunch(offer(20)), bunch({ ...offer(20), name: "Tee" }), { ...tee(), hasVariant: [product("Tee", 20)] }]) {
        for (const home of [T, undefined]) expect(mainOffer(at({ ...left, brand: "N" }), { name: "Tee", ...id }, home), JSON.stringify([id, left])).toBeNull();
      }
    }
    expect(mainOffer(page([tee(offer(20))], { url: "https://shop.example/tee/blue" }), { name: "Tee", sku: "SKU1001" }, T)).toBeNull(); // sent on
    // Not one that states the address either, where the shop's own code is missing.
    expect(mainOffer(at(tee(offer(20, { url: T }), offer(30, { url: "?v=3" }))), { name: "Tee", sku: "SKU1001" }, T)).toBeNull();
  });

  it("the page's one plain product still is, and so is one whose code the text names", () => {
    for (const id of [{ sku: "SKU1001" }, { gtin: A, sku: "SKU1001" }]) for (const ld of [tee(offer(11)), { ...tee(offer(11)), url: T }, tee(offer(11, { url: `${T}?utm_source=x` }))]) expect(isOffer(mainOffer(at(ld), { name: "Tee", ...id }, T)).price).toBe(11);
    const shopify = tee(offer(11, { url: "?variant=44" }));
    expect(isOffer(mainOffer(at(shopify, { whole: `Barcode: ${A}` }), { name: "Tee", gtin: A }, T)).price).toBe(11);
    expect(mainOffer(at(shopify), { name: "Tee", gtin: A }, T)).toBeNull();
    // One equal code is enough for a single product; at another shop, whatever it states.
    expect(isOffer(mainOffer(at({ ...shopify, sku: "SKU1001" }), { name: "Tee", gtin: A, sku: "SKU1001" }, T)).price).toBe(11);
    expect(isOffer(mainOffer(at(shopify), { name: "Tee", gtin: A, brand: "N", mpn: "VC-1" }, "https://elsewhere.example/tee")).price).toBe(11);
  });

  it("an equal code or name of two does not outweigh the one that tells them apart", () => {
    const first = (...v: object[]) => isOffer(variantsOf(mainOffer(page(v)))[0] as Offer).identity;
    for (const [a, b] of [[{ sku: "S1" }, { sku: "S2" }], [{ name: "Tee red" }, { name: "Tee blue" }], [{ sku: "S1" }, { sku: "S2", name: "Tee blue" }]]) {
      const [one, two] = [product("Tee", 10, { gtin13: A, ...a }), product("Tee", 20, { gtin13: A, ...b })];
      const id = first(one, two);
      expect(mainOffer(page([two]), id, "https://shop.example/p/lamp"), JSON.stringify(b)).toBeNull();
      expect(isOffer(mainOffer(page([one, two]), id, "https://shop.example/p/lamp")).price, JSON.stringify(a)).toBe(10);
    }
    const [red, blue] = ["red", "blue"].map((c, i) => product(`Tee ${c}`, 10 * (i + 1), { brand: "N", mpn: "VC-1", url: `/p/${c}` }));
    expect(mainOffer(page([blue]), first(red as object, blue as object), "https://shop.example/p/lamp")).toBeNull();
  });

  it("one of several that nothing at all tells apart is read never, not as the one left", () => {
    for (const other of [{ url: "?v=2" }, {}]) {
      const found = variantsOf(mainOffer(page([bunch(offer(10), offer(20, other))])));
      expect(mainOffer(page([tee(offer(20, other))]), found[0]?.identity, "https://shop.example/p/lamp")).toBeNull();
    }
    // Two Products that differ only in the variant their offers state are two, also at one price.
    const two = [1, 2].map((v) => ({ ...tee(offer(10, { url: `?variant=${v}` })), url: "/p/lamp" }));
    expect(variantsOf(mainOffer(page(two)))).toHaveLength(2);
  });
});

describe("ordinary shops", () => {
  const P = "https://shop.example/product/desk-lamp";
  const S = "https://shop.example/products/desk-lamp";
  const rating = { "@type": "AggregateRating", ratingValue: "4.6", reviewCount: "12" };
  const crumbs = { "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, item: { "@id": "https://shop.example/", name: "Home" } }, { "@type": "ListItem", position: 2, item: { "@id": P, name: "Desk Lamp" } }] };
  const woo = (spec: object[], more: object = {}) => ({ "@context": "https://schema.org/", "@graph": [crumbs, { "@type": "Product", "@id": `${P}/#product`, name: "Desk Lamp", url: `${P}/`, sku: "DL-7",
    offers: [{ "@type": "Offer", priceSpecification: spec, availability: "https://schema.org/InStock", url: `${P}/`, seller: { "@type": "Organization", name: "Shop" } }], ...more }] });
  const unit = (price: string, more: object = {}) => ({ "@type": "UnitPriceSpecification", price, priceCurrency: "GBP", valueAddedTaxIncluded: true, validThrough: "2027-12-31", ...more });
  const shopify = (variant: number, price: string, more: object = {}) => ({ "@type": "Product", sku: `DL-${variant}`, name: `Desk Lamp - ${variant}`, offers: { "@type": "Offer", "@id": `${S}?variant=${variant}#offer`, price, priceCurrency: "GBP", availability: "http://schema.org/InStock", url: `${S}?variant=${variant}` }, ...more });
  const magento = { "@context": "http://schema.org/", "@type": "Product", name: "Desk Lamp", sku: "24-MB01", brand: { "@type": "Brand", name: "Lumo" }, offers: { "@type": "Offer", url: P, price: "49.000000", priceCurrency: "GBP", itemCondition: "http://schema.org/NewCondition", availability: "http://schema.org/InStock" } };

  const shops: [string, Partial<PageData> & { url: string }, unknown[]][] = [
    ["a single product", { url: P }, [product("Desk Lamp", "49.00")]],
    ["Shopify, one variant", { url: S }, [{ "@context": "http://schema.org/", "@id": "/products/desk-lamp#product", ...shopify(44, "49.00"), name: "Desk Lamp", url: S }]],
    ["Shopify, one variant, in a collection", { url: "https://shop.example/collections/all/products/desk-lamp" }, [{ ...shopify(44, "49.00"), name: "Desk Lamp", url: S }]],
    ["Shopify, a group", { url: `${S}?variant=45&_pos=1&_ss=r` }, [{ "@type": "ProductGroup", "@id": "/products/desk-lamp#product", name: "Desk Lamp", url: S, productGroupID: "9", hasVariant: [shopify(44, "39.00"), shopify(45, "49.00"), shopify(46, "59.00")] }]],
    ["Shopify, offers in a list, with a review app", { url: `${S}?variant=45` }, [{ "@type": "Product", name: "Desk Lamp", url: S, offers: ["39.00", "49.00"].map((p, i) => ({ "@type": "Offer", sku: `DL-${i}`, price: p, priceCurrency: "GBP", url: `${S}?variant=${44 + i}` })) }, { "@type": "Product", "@id": `${S}#reviews`, name: "Desk Lamp", url: S, aggregateRating: rating }]],
    ["WooCommerce", { url: `${P}/` }, [woo([unit("49.00")])]],
    ["WooCommerce, older", { url: `${P}/` }, [woo([], { offers: [{ "@type": "Offer", price: "49.00", priceCurrency: "GBP", priceValidUntil: "2027-12-31", priceSpecification: { "@type": "PriceSpecification", price: "49.00", priceCurrency: "GBP" }, url: `${P}/` }] })]],
    ["WooCommerce, on sale", { url: `${P}/` }, [woo([unit("49.00"), unit("69.00", { priceType: "https://schema.org/ListPrice" })])]],
    ["WooCommerce, with an SEO plugin", { url: `${P}/`, meta: { price: "49.00", currency: "GBP" } }, [woo([unit("49.00")]), { "@graph": [{ "@type": ["WebPage", "ItemPage"], "@id": `${P}/`, url: `${P}/`, name: "Desk Lamp - Shop", breadcrumb: { "@id": `${P}/#breadcrumb` } }, { "@type": "Product", "@id": `${P}/#richSnippet`, name: "Desk Lamp", sku: "DL-7", mainEntityOfPage: { "@id": `${P}/` }, offers: { "@type": "Offer", price: "49.00", priceCurrency: "GBP", availability: "InStock", url: `${P}/` } }, { "@type": "Organization", name: "Shop" }] }]],
    ["Magento", { url: `${P}.html` }, [{ ...magento, offers: { ...magento.offers, url: `${P}.html` } }]],
    ["Magento, microdata", { url: `${P}.html`, micro: [{ price: "49", currency: "GBP", availability: "https://schema.org/InStock" }, { price: "49", currency: "GBP" }], meta: { price: "49", currency: "GBP" } }, [crumbs]],
    ["a review app's block", { url: P }, [product("Desk Lamp", "49.00", { "@id": `${P}#product`, sku: "DL-7" }), { "@type": "Product", "@id": `${P}#yo`, name: "Desk Lamp", aggregateRating: rating, review: [{ "@type": "Review", reviewBody: "Good" }] }]],
    ["microdata and a review app's block", { url: P, micro: [{ price: "49.00", currency: "GBP" }] }, [{ "@type": "Product", name: "Desk Lamp", aggregateRating: rating }]],
    ["related products in a list", { url: P }, [product("Desk Lamp", "49.00", { isRelatedTo: [product("Other", "9.00")] }), { "@type": "ItemList", itemListElement: [{ "@type": "ListItem", item: product("Cheap", "5.00") }] }]],
  ];

  it.each(shops)("%s", (_name, more, ld) => {
    const p = page(ld, more);
    const first = isOffer(mainOffer(p));
    expect(first).toMatchObject({ price: 49, currency: "GBP" });
    // And again later, for the watch made of it.
    expect(isOffer(mainOffer(p, first.identity, p.url)).price).toBe(49);
  });
});

describe("mainOffer with an identity", () => {
  it("never returns an offer of a different GTIN, even under the same name", () => {
    expect(mainOffer(page([product("Desk Lamp", 99, { gtin13: B, brand: "Lumo", mpn: "DL-100", sku: "S1" })]), { name: "Desk Lamp", gtin: A, brand: "Lumo", mpn: "DL-100", sku: "S1" }, "https://shop.example/")).toBeNull();
    expect(mainOffer(page([product("Desk Lamp", 99, { gtin13: "2000000000016" })]), { name: "Desk Lamp", gtin: A })).toBeNull(); // a GTIN that is not A, though mistyped
    expect(isOffer(mainOffer(page([product("Desk Lamp", 99, { gtin13: "N/A" })]), { name: "Desk Lamp", gtin: A })).price).toBe(99);
    // The page's own text names another code.
    expect(mainOffer(page([product("Desk Lamp", 99)], { whole: `EAN: ${B}` }), { name: "Desk Lamp", gtin: A })).toBeNull();
    expect(isOffer(mainOffer(page([product("Desk Lamp", 99)], { whole: `EAN: ${A}` }), { name: "Desk Lamp", gtin: A })).price).toBe(99);
  });

  it("then brand and manufacturer number, then sku on the same host, then the name", () => {
    const p = page([product("Desk Lamp 2026", 99, { brand: "LUMO", mpn: "dl.100", sku: "S1" }), product("Floor Lamp", 9, { brand: "Lumo", mpn: "FL-200", sku: "S2" })]);
    expect(isOffer(mainOffer(p, { name: "Old name", brand: "Lumo", mpn: "DL-100" })).price).toBe(99);
    expect(mainOffer(p, { name: "Old name", brand: "Other", mpn: "DL-100" })).toBeNull();
    expect(isOffer(mainOffer(p, { name: "Old name", sku: "S2" }, "https://www.shop.example/old")).price).toBe(9);
    expect(mainOffer(p, { name: "Old name", sku: "S2" }, "https://elsewhere.example/")).toBeNull();
    expect(mainOffer(p, { name: "Old name", sku: "S2" })).toBeNull(); // whose sku it is was not said
    expect(isOffer(mainOffer(p, { name: "FLOOR  lamp!" })).price).toBe(9);
    expect(mainOffer(p, { name: "Floor" })).toBeNull(); // no fuzzy match
    expect(mainOffer(p, { name: "" })).toBeNull();
  });

  it("a name is not enough against another sku of the same shop, or another manufacturer number", () => {
    const p = page([product("Desk Lamp", 99, { sku: "S2", brand: "Lumo", mpn: "DL-200" })]);
    expect(mainOffer(p, { name: "Desk Lamp", sku: "S1" }, "https://shop.example/")).toBeNull();
    expect(mainOffer(p, { name: "Desk Lamp", sku: "S1" })).toBeNull();
    expect(isOffer(mainOffer(p, { name: "Desk Lamp", sku: "S1" }, "https://elsewhere.example/")).price).toBe(99);
    expect(mainOffer(p, { name: "Desk Lamp", brand: "Lumo", mpn: "DL-100" })).toBeNull();
  });

  it("a name lent by the group or the product is not compared", () => {
    const g = { "@type": "ProductGroup", name: "Chair", hasVariant: [{ "@type": "Product", offers: offer(10) }] };
    expect(mainOffer(page([g]), { name: "Chair" })).toBeNull();
    expect(mainOffer(page([{ "@type": "Product", name: "Chair", mpn: "VC-1", brand: "N", offers: [offer(10, { mpn: "VC-1" }), offer(20, { mpn: "VC-2" })] }]), { name: "Chair" })).toBeNull();
  });

  it("variants that share a manufacturer number are told apart by sku or name, else by nothing", () => {
    const v = (name: string, sku: string, price: number) => ({ "@type": "Product", name, sku, mpn: "VC-1", offers: offer(price) });
    const p = page([{ "@type": "ProductGroup", name: "Chair", brand: "Norrhem", hasVariant: [v("Chair red", "R1", 10), v("Chair blue", "B1", 20)] }]);
    const id = { name: "Chair", brand: "Norrhem", mpn: "VC1" };
    expect(mainOffer(p, id)).toBeNull();
    expect(isOffer(mainOffer(p, { ...id, sku: "B1" }, "https://shop.example/")).price).toBe(20);
    expect(isOffer(mainOffer(p, { ...id, name: "Chair Red" })).price).toBe(10);
    // The watched colour has gone and another one, with the same number, is left.
    const red = { ...id, name: "Chair red", sku: "R1" };
    const blue = v("Chair blue", "B1", 20);
    for (const ld of [{ ...blue, brand: "Norrhem" }, { "@type": "ProductGroup", name: "Chair", brand: "Norrhem", hasVariant: [blue] }]) {
      expect(mainOffer(page([ld]), red, "https://shop.example/chair")).toBeNull();
      expect(mainOffer(page([ld]), red)).toBeNull();
    }
    const lone = { "@type": "ProductGroup", name: "Chair", brand: "Norrhem", hasVariant: [{ ...blue, sku: undefined }] };
    expect(mainOffer(page([lone]), { ...id, name: "Chair red", gtin: A })).toBeNull();
    expect(isOffer(mainOffer(page([lone]), { ...id, name: "Chair blue" })).price).toBe(20);
    // The same sloppy GTIN on every variant.
    const g = page([{ "@type": "ProductGroup", name: "Chair", hasVariant: [["R1", 10], ["B1", 20]].map(([sku, n]) => ({ "@type": "Product", gtin13: A, sku, offers: offer(n) })) }]);
    expect(mainOffer(g, { name: "Chair", gtin: A })).toBeNull();
    expect(isOffer(mainOffer(g, { name: "Chair", gtin: A, sku: "R1" }, "https://shop.example/")).price).toBe(10);
  });
});

describe("codes", () => {
  it("validGtin: lengths 8, 12, 13, 14 and the checksum", () => {
    for (const ok of [A, B, C, "20000004", "020000000008", `0${A}`]) expect(validGtin(ok), ok).toBe(true);
    for (const bad of ["2000000000016", "200000000001", "", "0000000000000", "00000000", "4444444444444", "20000000000154", "2000000000015 ", "x", "２０００００００００１５"]) expect(validGtin(bad), bad).toBe(false);
    expect(validGtin(5 as never)).toBe(false);
  });

  it("labelledCode finds a code its label directly precedes, on the same line or the line above", () => {
    for (const text of [`EAN: ${A}.`, `Barcode ${A}`, `Barkod: ${A}`, `BARKOD NUMARASI: ${A}`, `Barkod No ${A}`, `Ürün barkodu: ${A}`, `GTIN-13: ${A}`, `GTIN13 ${A}`, `EAN / ${A}`, `EAN 13 - ${A}`, `Manufacturer Part Number: ${A}`,
      `Manufacturer Part ${A}`, `EAN\n${A}`, `EAN\n\n${A}`, `Manufacturer Part Number (MPN)\n${A}`, `| EAN | ${A} |`, `**EAN:** ${A}`, `EAN-Code:\n  ${A}`, `EAN: 2 000000 000015`, `Штрихкод: ${A}`, `バーコード：${A}`, `Strichcode: ${A}`, `code-barres : ${A}`, `x\nUPC: ${A}\nEAN: ${A}\ny`, `EAN: 0${A} GTIN: ${A}`]) {
      expect(labelledCode(text)?.replace(/^0/, ""), text).toBe(A);
    }
    for (const text of [A, `Order ${A}`, `Ocean ${A}`, `EAN: 2000000000016`, `EAN: ${A}7`, `EAN: ${A}A`, `EAN: ${A}.50`, `EAN\nother\n${A}`, `EAN\n\n\n${A}`, `EAN MPN: ${A}`, `EAN of the box we ship: ${A}`, `${A} EAN`, "EAN", "", `Manufacturer Part: 20000004`]) expect(labelledCode(text), text).toBeNull();
    expect(labelledCode(`EAN: 2000000000016\nEAN: ${A}`)).toBe(A); // a wrong checksum is ignored
    expect(labelledCode(5 as never)).toBeNull();
  });

  it("two distinct labelled codes are none", () => {
    for (const text of [`EAN: ${A}\nlater\nEAN: ${B}`, `EAN: ${A}, ${B}`, `EAN: ${A} / ${B}`, `EAN\n${A}\n${B}`, `EAN ${A} GTIN ${B}`]) expect(labelledCode(text), text).toBeNull();
  });
});

describe("sameProduct", () => {
  const id = (name: string, more: object = {}) => ({ name, ...more });

  it("code: equal GTINs, or equal brand and manufacturer number", () => {
    expect(sameProduct(id("a", { gtin: A }), id("b", { gtin: `0${A}` }))).toBe("code");
    expect(sameProduct(id("a", { gtin: A, brand: "Lumo" }), id("b", { gtin: A, brand: "Norrhem" }))).toBe("code");
    expect(sameProduct(id("a", { brand: "Norrhem", mpn: "002.638.50" }), id("b", { brand: "NORRHEM", mpn: "00263850" }))).toBe("code");
    expect(sameProduct(id("a", { brand: "Lumo", mpn: "DL-1/B c" }), id("b", { brand: "lumo", mpn: "dl1bc" }))).toBe("code");
  });

  it("no: two different GTINs, or two brands of which neither holds the other", () => {
    expect(sameProduct(id("Lamp", { gtin: A, brand: "Lumo", mpn: "DL100" }), id("Lamp", { gtin: B, brand: "Lumo", mpn: "DL100" }))).toBe("no");
    expect(sameProduct(id("Lamp", { brand: "Lumo", mpn: "DL100" }), id("Lamp", { brand: "Norrhem", mpn: "DL100" }))).toBe("no");
  });

  it("name: no code decides, whatever the names are", () => {
    expect(sameProduct(id("Lamp", { brand: "Lumo", mpn: "DL100" }), id("Lamp", { brand: "Lumo GmbH", mpn: "DL100" }))).toBe("name");
    expect(sameProduct(id("a", { brand: "Lumo", mpn: "X100+" }), id("b", { brand: "Lumo", mpn: "X100" }))).toBe("name");
    for (const mpn of ["12", "0000", "N/A", "Does not apply", "-.-"]) expect(sameProduct(id("a", { brand: "Lumo", mpn }), id("b", { brand: "Lumo", mpn })), mpn).toBe("name");
    expect(sameProduct(id("Lamp", { mpn: "DL100" }), id("Lamp", { mpn: "DL100" }))).toBe("name");
    expect(sameProduct(id("Lamp", { brand: "N/A", mpn: "DL100" }), id("Lamp", { brand: "None", mpn: "DL100" }))).toBe("name");
    expect(sameProduct(id("a", { gtin: "0000000000000" }), id("b", { gtin: "0000000000000" }))).toBe("name");
    expect(sameProduct(id("One name"), id("Another"))).toBe("name");
  });
});

describe("names", () => {
  const same = (a: string, b: string) => mainOffer(page([product(a, 10)]), { name: b }) !== null;
  it("are equal after folding, not nearly equal", () => {
    expect(same("IŞIK Lambası – Kırmızı", "ışık lambasi kirmizi")).toBe(true);
    expect(same("İstanbul Çanta", "istanbul canta")).toBe(true);
    expect(same("Lumo® Lamp", "LUMO LAMP")).toBe(true);
    for (const [a, b] of [["Lamp", "Lamp 2"], ["Bottle 1.5 L", "Bottle 15 L"], ["Phone Q24+", "Phone Q24"], ["Pack 1 2m", "Pack 12m"], ["!!", "??"], ["バス", "ハス"], ["Watch ♂", "Watch ♀"], ["Card ★", "Card"]] as const) expect(same(a, b), a).toBe(false);
    for (const mark of ["|", "`", "´", "^", "~", "="]) expect(same(`Lamp ${mark} Red`, "Lamp Red"), mark).toBe(true);
  });
});
