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

  it("stays quick on hostile input", () => {
    const refs = Array(5000).fill({ "@id": "#x" });
    const start = Date.now();
    offers(page([{ "@graph": [...Array(3000).fill({ "@type": "Product", name: "P", offers: refs.slice(0, 4) }), ...Array(3000).fill(offer(5, { "@id": "#x" }))] }]));
    mainOffer(page([{ "@type": "Product", name: "x".repeat(200000), offers: refs }], { url: `https://shop.example/${"a-".repeat(50000)}` }));
    labelledCode("ean ".repeat(100000) + "\n" + "barcode number ".repeat(30000) + "ean: " + "1 ".repeat(100000) + "\n".repeat(100000));
    sameProduct({ name: "i-1.".repeat(50000) }, { name: "x", mpn: "-".repeat(100000) });
    expect(Date.now() - start).toBeLessThan(2500);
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
    expect(priceOf({ "@type": "AggregateOffer", lowPrice: "99.00", priceCurrency: "GBP", offers: [offer(120)] })).toBe(120);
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
    expect(of(spec(349, { priceType: "https://schema.org/ListPrice" }))).toBeNull();
    expect(of(spec(4.99, { "@type": "DeliveryChargeSpecification" }))).toBeNull();
  });

  it("several sellers: no price unless all agree or exactly one is in stock and new", () => {
    const N = { itemCondition: "https://schema.org/NewCondition" };
    const U = { itemCondition: "https://schema.org/UsedCondition" };
    const out = { availability: "https://schema.org/OutOfStock" };
    const all = (...o: object[]) => only(page([{ "@type": "Product", name: "Desk Lamp", offers: o }]));
    expect(all(offer(300), offer(300))).toMatchObject({ price: 300, stock: "in" });
    expect(all(offer(300), offer(280))).toMatchObject({ price: null, currency: "GBP", stock: "in" });
    expect(all(offer(300, N), offer(200, U), offer(250, { ...N, ...out }))).toMatchObject({ price: 300, stock: "in", condition: "new" });
    expect(only(page([{ "@type": "Product", name: "Desk Lamp", ...N, offers: [offer(300), offer(200, U)] }]))).toMatchObject({ price: 300, condition: "new" });
    expect(all(offer(300, N), offer(280, N))).toMatchObject({ price: null, condition: "new" });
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
    expect(isOffer(at("https://shop.example/socks?v=34", short)).price).toBe(34);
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
    // A page that names its main product while the address names another: no guess.
    const other = product("Floor Lamp", 9, { sku: "FL-2001" });
    expect(variantsOf(mainOffer(page([{ "@type": "WebPage", mainEntity: product("Desk Lamp", 99, { sku: "DL-1001" }) }, other], { url: "https://shop.example/fl-2001" })))).toHaveLength(2);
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

  it("variants that share a manufacturer number are told apart by sku or name, else by nothing", () => {
    const v = (name: string, sku: string, price: number) => ({ "@type": "Product", name, sku, mpn: "VC-1", offers: offer(price) });
    const p = page([{ "@type": "ProductGroup", name: "Chair", brand: "Norrhem", hasVariant: [v("Chair red", "R1", 10), v("Chair blue", "B1", 20)] }]);
    const id = { name: "Chair", brand: "Norrhem", mpn: "VC1" };
    expect(mainOffer(p, id)).toBeNull();
    expect(isOffer(mainOffer(p, { ...id, sku: "B1" }, "https://shop.example/")).price).toBe(20);
    expect(isOffer(mainOffer(p, { ...id, name: "Chair Red" })).price).toBe(10);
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
    expect(sameProduct(id("a", { brand: "Norrhem", mpn: "002.638.50" }), id("b", { brand: "NORRHEM", mpn: "00263850" }))).toBe("code");
    expect(sameProduct(id("a", { brand: "Lumo", mpn: "DL-1/B c" }), id("b", { brand: "lumo", mpn: "dl1bc" }))).toBe("code");
    expect(sameProduct(id("a", { brand: "Lumo", mpn: "X100+" }), id("b", { brand: "Lumo", mpn: "X100" }))).toBe("no");
  });

  it("two different GTINs are always no", () => {
    expect(sameProduct(id("Lamp", { gtin: A, brand: "Lumo", mpn: "DL100" }), id("Lamp", { gtin: B, brand: "Lumo", mpn: "DL100" }))).toBe("no");
  });

  it("an untidy number or no brand never makes a code match", () => {
    for (const mpn of ["12", "0000", "N/A", "Does not apply", "-.-"]) expect(sameProduct(id("a", { brand: "Lumo", mpn }), id("b", { brand: "Lumo", mpn })), mpn).toBe("no");
    expect(sameProduct(id("Lamp", { brand: "Lumo", mpn: "DL100" }), id("Lamp", { brand: "Norrhem", mpn: "DL100" }))).not.toBe("code");
    expect(sameProduct(id("Lamp", { mpn: "DL100" }), id("Lamp", { mpn: "DL100" }))).toBe("name");
    expect(sameProduct(id("Lamp", { brand: "N/A", mpn: "DL100" }), id("Lamp", { brand: "N/A", mpn: "DL100" }))).toBe("name");
    expect(sameProduct(id("a", { gtin: "0000000000000" }), id("b", { gtin: "0000000000000" }))).toBe("no");
  });

  it("name: equal after folding, not nearly equal", () => {
    expect(sameProduct(id("IŞIK Lambası – Kırmızı"), id("ışık lambasi kirmizi"))).toBe("name");
    expect(sameProduct(id("İstanbul Çanta"), id("istanbul canta"))).toBe("name");
    expect(sameProduct(id("Lumo® Lamp"), id("LUMO LAMP"))).toBe("name");
    for (const [a, b] of [["Lamp", "Lamp 2"], ["Bottle 1.5 L", "Bottle 15 L"], ["Phone S24+", "Phone S24"], ["Pack 1 2m", "Pack 12m"], ["", ""], ["!!", "??"], ["バス", "ハス"]] as const) expect(sameProduct(id(a), id(b)), a).toBe("no");
  });
});
