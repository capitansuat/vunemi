import { describe, expect, it } from "vitest";
import { placeOf, readPrice } from "../../../src/main/watches/price.js";
import type { PageData } from "../../../src/main/watches/product.js";
import type { Identity, PriceReading } from "../../../src/main/watches/types.js";

const A = "2000000000015";
const B = "2000000000022";
const home = "https://shop.example/p/lamp";

const page = (ld: unknown[] = [], more: Partial<PageData> = {}): PageData => ({
  url: home, title: "Desk Lamp | Shop", status: 200, markdown: "", whole: "", micro: [], meta: {}, links: [], hasPassword: false,
  ld: ld.map((x) => JSON.stringify(x)), ...more,
});
const offer = (price: unknown, more: object = {}) => ({ "@type": "Offer", price, priceCurrency: "GBP", availability: "https://schema.org/InStock", ...more });
const product = (price: unknown, more: object = {}, terms: object = {}) => ({ "@context": "https://schema.org", "@type": "Product", name: "Desk Lamp", gtin13: A, offers: offer(price, terms), ...more });
const lamp: Identity = { name: "Desk Lamp", gtin: A, currency: "GBP" };
const last = (price: number | null, currency = "GBP"): PriceReading => ({ price, currency, stock: "in" });

const reading = (r: ReturnType<typeof readPrice>): PriceReading => { if ("doubt" in r) throw new Error(r.doubt); return r.reading; };
const identity = (r: ReturnType<typeof readPrice>): Identity => { if ("doubt" in r) throw new Error(r.doubt); return r.identity; };

describe("the first reading", () => {
  it("is the page's product", () => {
    expect(readPrice(page([product("549.00", { sku: "L1" })]), { home })).toEqual({
      reading: { price: 549, currency: "GBP", stock: "in" }, identity: { name: "Desk Lamp", gtin: A, sku: "L1", currency: "GBP" },
    });
  });

  it("takes the code from the text only where there is one product", () => {
    const whole = `Desk Lamp\nEAN: ${A}`;
    expect(identity(readPrice(page([product(549, { gtin13: undefined })], { whole }), { home })).gtin).toBe(A);
    const two = [product(549, { gtin13: undefined, sku: "lamp" }), product(99, { name: "Other Lamp", gtin13: undefined, sku: "other" })];
    expect(identity(readPrice(page(two, { whole }), { home })).gtin).toBeUndefined();
  });

  it("is in doubt with variants to choose from, and with nothing at all", () => {
    const variants = { "@context": "https://schema.org", "@type": "ProductGroup", name: "Desk Lamp", hasVariant: [A, B].map((gtin13, i) => ({ "@type": "Product", gtin13, name: `Desk Lamp ${i}`, offers: offer(10 + i) })) };
    expect(readPrice(page([variants]), { home })).toEqual({ doubt: "identity" });
    expect(readPrice(page(), { home })).toEqual({ doubt: "none" });
  });

  it("keeps how a variant is told", () => {
    const variants = { "@context": "https://schema.org", "@type": "ProductGroup", name: "Desk Lamp", hasVariant: ["red", "blue"].map((c, i) => ({ "@type": "Product", url: `${home}?colour=${c}`, offers: offer(10 + i) })) };
    const first = identity(readPrice(page([variants], { url: `${home}?colour=blue` }), { home: `${home}?colour=blue` }));
    expect(first.at).toBe(`${home}?colour=blue`);
    const again = readPrice(page([variants], { url: `${home}?colour=blue` }), { home: `${home}?colour=blue`, identity: first, last: last(11) });
    expect(reading(again).price).toBe(11);
    expect(identity(again).at).toBe(first.at);
    // What only its address tells is not told by text.
    expect(readPrice(page([], { whole: "# Desk Lamp\n£12\nAdd to basket" }), { home, identity: first, place: "Desk Lamp\n#!\nAdd to basket" })).toEqual({ doubt: "identity" });
  });
});

describe("what the page states", () => {
  it("gives the watched one's price, and keeps what was known", () => {
    const r = readPrice(page([product(500, { gtin13: A, name: "Desk Lamp 2" }), product(1, { name: "Bulb", gtin13: B })]), { home, identity: { ...lamp, brand: "Lumo" }, last: last(549) });
    expect(reading(r)).toEqual({ price: 500, currency: "GBP", stock: "in" });
    expect(identity(r)).toEqual({ ...lamp, brand: "Lumo" });
  });

  it("adds a code it did not know, never loses one", () => {
    expect(identity(readPrice(page([product(549, { brand: "Lumo" })]), { home, identity: { name: "Desk Lamp" } }))).toEqual({ name: "Desk Lamp", gtin: A, brand: "Lumo", currency: "GBP" });
  });

  it("another product is doubt, and the saved place is not used", () => {
    const whole = `Desk Lamp ${A}\n£549.00\nAdd to basket`;
    expect(readPrice(page([product(549, { name: "Bulb", gtin13: B })], { whole }), { home, identity: lamp, place: "Desk Lamp\n#!\nAdd to basket" })).toEqual({ doubt: "identity" });
  });

  it("out of stock is a reading, with or without a price", () => {
    const sold = { availability: "https://schema.org/OutOfStock" };
    expect(reading(readPrice(page([product(undefined, {}, sold)]), { home, identity: lamp, last: last(549) }))).toEqual({ price: null, currency: "GBP", stock: "out" });
    expect(reading(readPrice(page([product("0.00", {}, sold)]), { home, identity: lamp, last: last(549) }))).toEqual({ price: null, currency: "GBP", stock: "out" });
    expect(reading(readPrice(page([product(549, {}, sold)]), { home, identity: lamp, last: last(549) }))).toEqual({ price: 549, currency: "GBP", stock: "out" });
    expect(reading(readPrice(page([product(undefined, {}, { ...sold, priceCurrency: "EUR" })]), { home, identity: lamp })).currency).toBe("GBP");
    expect(reading(readPrice(page([product(undefined, {}, { ...sold, priceCurrency: undefined })]), { home })).currency).toBe("");
  });

  it("out of stock is a reading also where its price would be doubt", () => {
    const sold = { availability: "https://schema.org/OutOfStock" };
    const out = { price: null, currency: "GBP", stock: "out" };
    const read = (p: PageData) => reading(readPrice(p, { home, identity: lamp, last: last(549), place: "Desk Lamp\n#!\nAdd to basket" }));
    expect(read(page([product(99, {}, sold)]))).toEqual(out);
    expect(read(page([product(549, {}, { ...sold, priceCurrency: "EUR" })]))).toEqual(out);
    expect(read(page([product(549, {}, sold)], { meta: { price: "499", currency: "GBP" } }))).toEqual(out);
    expect(read(page([product(undefined, {}, sold)], { meta: { price: "549", currency: "GBP" }, whole: "# Desk Lamp\n£549\nAdd to basket" }))).toEqual(out);
    expect(read(page([product(549, { offers: [offer(549, sold), offer(499, sold)] })]))).toEqual(out);
    expect(read(page([], { micro: [{ price: "549", currency: "GBP", gtin: A, availability: "OutOfStock" }, { price: "499", currency: "GBP", gtin: A, availability: "OutOfStock" }] }))).toEqual(out);
    // Said by the tags where the JSON-LD says nothing of stock.
    expect(read(page([product(undefined, {}, { availability: undefined })], { micro: [{ price: "99", currency: "GBP", availability: "https://schema.org/SoldOut" }] }))).toEqual(out);
  });

  it("no price and not out of stock is doubt, without a place", () => {
    expect(readPrice(page([product(undefined)]), { home, identity: lamp, last: last(549) })).toEqual({ doubt: "none" });
    expect(readPrice(page([product("from 549")]), { home, identity: lamp, last: last(549) })).toEqual({ doubt: "none" });
    expect(readPrice(page([product("0")]), { home, identity: lamp, last: last(549) })).toEqual({ doubt: "none" });
  });

  it("no price, but its place: the stock is what is stated", () => {
    const whole = "# Desk Lamp\n£539.00\nAdd to basket";
    expect(reading(readPrice(page([product(undefined)], { whole }), { home, identity: lamp, last: last(549), place: "Desk Lamp\n#!\nAdd to basket" }))).toEqual({ price: 539, currency: "GBP", stock: "in" });
  });
});

describe("two prices", () => {
  const tag = (price: string, more: object = {}) => ({ price, currency: "GBP", ...more });
  const read = (more: Partial<PageData>, ld: unknown[] = [product(549)]) => readPrice(page(ld, more), { home, identity: lamp, last: last(549) });

  it("JSON-LD and the tags differ", () => {
    expect(read({ micro: [tag("499")] })).toEqual({ doubt: "two" });
    expect(read({ micro: [tag("499", { gtin: A })] })).toEqual({ doubt: "two" });
    expect(read({ micro: [{ price: "499" }] })).toEqual({ doubt: "two" });
    expect(read({ meta: tag("499") })).toEqual({ doubt: "two" });
    expect(read({ meta: { price: "499" } })).toEqual({ doubt: "two" });
    expect(read({ micro: [tag("549")], meta: tag("499") })).toEqual({ doubt: "two" });
    expect(read({ meta: { price: "549", currency: "EUR" } })).toEqual({ doubt: "two" });
    expect(readPrice(page([product(549)], { micro: [{ price: "499" }] }), { home })).toEqual({ doubt: "two" });
  });

  it("the tags among themselves", () => {
    expect(read({ micro: [tag("549", { gtin: A })], meta: tag("499") }, [])).toEqual({ doubt: "two" });
  });

  it("the tags alone, and each of them beside JSON-LD", () => {
    expect(read({ micro: [tag("549", { gtin: A }), tag("499", { gtin: A })] }, [])).toEqual({ doubt: "two" });
    expect(read({ micro: [tag("549"), tag("499")], title: "Desk Lamp" }, [])).toEqual({ doubt: "two" });
    expect(read({ micro: [tag("549"), tag("499")] })).toEqual({ doubt: "two" });
    expect(read({ micro: [tag("£499.00", { currency: undefined })] })).toEqual({ doubt: "two" });
    expect(read({ micro: [tag("549", { currency: "gbp" })], meta: { price: "549.00", currency: "£" } })).toHaveProperty("reading");
  });

  it("asked before the place", () => {
    const placed = (ld: unknown[], more: Partial<PageData> = {}) =>
      readPrice(page(ld, { whole: "# Desk Lamp\n£539\nAdd to basket", ...more }), { home, identity: lamp, last: last(549), place: "Desk Lamp\n#!\nAdd to basket" });
    const range = (more: object) => product(1, { offers: { "@type": "AggregateOffer", priceCurrency: "GBP", ...more } });
    expect(placed([product(undefined)])).toHaveProperty("reading");
    expect(placed([product(1, { offers: [offer(549), offer(499)] })])).toEqual({ doubt: "two" });
    expect(placed([product(1, { offers: [{ "@id": "#a" }, { "@id": "#b" }] }), offer(549, { "@id": "#a" }), offer(499, { "@id": "#b" })])).toEqual({ doubt: "two" });
    expect(placed([range({ lowPrice: 499, highPrice: 549 })])).toEqual({ doubt: "two" });
    expect(placed([range({ lowPrice: 539, highPrice: 539, offerCount: 4 })])).toHaveProperty("reading");
    expect(placed([range({ lowPrice: 529, highPrice: 529, offerCount: 4 })])).toEqual({ doubt: "two" });
    expect(placed([product("620 €")])).toEqual({ doubt: "none" });
    expect(placed([product("from 539")])).toEqual({ doubt: "none" });
    expect(placed([product(1, { offers: { "@type": "Offer", priceSpecification: [{ "@type": "PriceSpecification", price: 499, priceCurrency: "GBP" }, { "@type": "PriceSpecification", price: 459, priceCurrency: "GBP" }] } })])).toEqual({ doubt: "two" });
    expect(placed([product(1, { offers: { "@type": "Offer", priceSpecification: [{ "@type": "PriceSpecification", price: 600, priceCurrency: "GBP", priceType: "https://schema.org/ListPrice" }] } })])).toHaveProperty("reading");
    for (const more of [{ micro: [tag("499")] }, { micro: [tag("499", { gtin: A })] }, { meta: tag("499") }, { meta: { price: "499" } }]) expect(placed([product(undefined)], more), JSON.stringify(more)).toEqual({ doubt: "two" });
    expect(placed([product(undefined)], { meta: tag("from 499") })).toEqual({ doubt: "none" });
    expect(placed([product(undefined)], { meta: { price: "539", currency: "of no realm" } })).toEqual({ doubt: "none" });
    // The tags alone are no more than the place.
    expect(placed([], { meta: tag("499"), title: "Desk Lamp" })).toEqual({ doubt: "two" });
    expect(placed([], { meta: tag("539"), title: "Desk Lamp" })).toHaveProperty("reading");
  });

  it("two offers of one product", () => {
    expect(read({}, [product(549, { offers: [offer(549), offer("499.00")] })])).toEqual({ doubt: "two" });
    expect(read({}, [product(549, { offers: { "@type": "AggregateOffer", lowPrice: 499, priceCurrency: "GBP", offers: [offer(549), offer(499)] } })])).toEqual({ doubt: "two" });
    expect(read({}, [product(549), product(499)])).toEqual({ doubt: "two" });
  });

  it("not when they agree, or are of another product, or of a variant", () => {
    expect(reading(read({ micro: [tag("549.00")], meta: tag("549") })).price).toBe(549);
    expect(reading(read({ micro: [tag("499", { gtin: B })] })).price).toBe(549);
    expect(reading(read({ micro: [tag("549", { gtin: A }), tag("9", { gtin: B })] })).price).toBe(549);
    const variants = { "@context": "https://schema.org", "@type": "ProductGroup", name: "Desk Lamp", hasVariant: [A, B].map((gtin13, i) => ({ "@type": "Product", gtin13, name: `Desk Lamp ${i}`, offers: offer([549, 499][i]) })) };
    expect(reading(read({ meta: tag("499") }, [variants])).price).toBe(549);
    expect(read({ micro: [tag("499", { gtin: A })] }, [variants])).toEqual({ doubt: "two" });
  });

  it("the place is not asked where the price is stated", () => {
    const w = { home, identity: lamp, last: last(549), place: "Desk Lamp\n#!\nAdd to basket" };
    expect(reading(readPrice(page([product(549)], { whole: "# Desk Lamp\n£499\nAdd to basket" }), w)).price).toBe(549);
  });
});

describe("currency", () => {
  it("another one is doubt", () => {
    const euro = page([product(549, {}, { priceCurrency: "EUR" })]);
    expect(readPrice(euro, { home, identity: lamp, last: last(549) })).toEqual({ doubt: "currency" });
    expect(readPrice(euro, { home, identity: { name: "Desk Lamp", gtin: A }, last: last(549) })).toEqual({ doubt: "currency" });
    expect(readPrice(euro, { home, identity: { ...lamp, currency: "EUR" }, last: last(549) })).toEqual({ doubt: "currency" });
    expect(reading(readPrice(euro, { home, identity: { name: "Desk Lamp", gtin: A }, last: last(null, "") })).currency).toBe("EUR");
  });

  it("none stated is the watch's only in its own shop, and only where the page names no other", () => {
    const bare = product(539, {}, { priceCurrency: undefined });
    const w = { home, identity: lamp, last: last(549) };
    const whole = "Desk Lamp\nOnly £539 today";
    expect(reading(readPrice(page([bare], { whole }), w))).toEqual({ price: 539, currency: "GBP", stock: "in" });
    expect(reading(readPrice(page([bare], { whole }), { ...w, identity: { name: "Desk Lamp", gtin: A } })).price).toBe(539);
    // The text must name that currency, and no other.
    for (const text of ["", "Desk Lamp", "$539", "539,00 €", "£539 or €600", "£539 or $700", "£539\n60 € back"]) expect(readPrice(page([bare], { whole: text }), w), text).toEqual({ doubt: "none" });
    expect(readPrice(page([bare], { whole, markdown: "Now 539 USD" }), w)).toEqual({ doubt: "none" });
    expect(reading(readPrice(page([bare], { whole, ld: [`<!-- ${JSON.stringify(bare)} -->`, "{ not json"] }), w)).price).toBe(539);
    expect(reading(readPrice(page([bare], { whole, meta: { currency: "gbp" } }), w)).price).toBe(539);
    expect(reading(readPrice(page([], { micro: [{ price: "539", gtin: A }], whole: "Now £539" }), w)).price).toBe(539);
    expect(reading(readPrice(page([bare], { whole, url: "https://www.shop.example/p/lamp" }), w)).price).toBe(539);
    expect(readPrice(page([bare], { whole, url: "https://other.example/p/lamp" }), w)).toEqual({ doubt: "none" });
    expect(readPrice(page([bare], { whole }), { identity: lamp, last: last(549) })).toEqual({ doubt: "none" });
    expect(readPrice(page([bare, product(5, { name: "Bulb", gtin13: B }, { priceCurrency: "EUR" })], { whole }), w)).toEqual({ doubt: "none" });
    expect(readPrice(page([bare], { whole, meta: { currency: "EUR" } }), w)).toEqual({ doubt: "none" });
    expect(readPrice(page([bare], { whole, ld: [JSON.stringify(bare), '{"priceCurrency":"EUR",'] }), w)).toEqual({ doubt: "none" });
    expect(readPrice(page([]), w)).toEqual({ doubt: "none" });
  });

  it("a price with its own currency in words keeps it", () => {
    expect(readPrice(page([product("549 €", {}, { priceCurrency: undefined })]), { home, identity: lamp, last: last(549) })).not.toHaveProperty("reading");
  });
});

describe("a move", () => {
  const to = (price: number, from: number | null) => readPrice(page([product(price)]), { home, identity: lamp, last: last(from) });
  it("of 40% or more is doubt", () => {
    expect(to(60, 100)).toEqual({ doubt: "move" });
    expect(reading(to(61, 100)).price).toBe(61);
    expect(to(140, 100)).toEqual({ doubt: "move" });
    expect(reading(to(139, 100)).price).toBe(139);
    expect(to(329.4, 549)).toEqual({ doubt: "move" });
    expect(to(0.06, 0.1)).toEqual({ doubt: "move" });
    expect(reading(to(329.41, 549)).price).toBe(329.41);
    expect(reading(to(60, null)).price).toBe(60);
    expect(reading(to(60, 0)).price).toBe(60);
  });
  it("is measured from the last price accepted, through readings without one", () => {
    const back = { home, identity: lamp, last: { price: null, currency: "GBP", stock: "out" } as PriceReading, known: { price: 549, currency: "GBP" } };
    expect(readPrice(page([product(60)]), back)).toEqual({ doubt: "move" });
    expect(readPrice(page([], { whole: "# Desk Lamp\n£60\nAdd to basket" }), { ...back, place: "Desk Lamp\n#!\nAdd to basket" })).toEqual({ doubt: "move" });
    expect(reading(readPrice(page([product(499)]), back)).price).toBe(499);
    expect(readPrice(page([product(499, {}, { priceCurrency: "EUR" })]), { ...back, identity: { name: "Desk Lamp", gtin: A }, last: { price: null, currency: "", stock: "out" } })).toEqual({ doubt: "currency" });
  });
  it("also by the saved place", () => {
    expect(readPrice(page([], { whole: "# Desk Lamp\n£60\nAdd to basket" }), { home, identity: lamp, last: last(100), place: "Desk Lamp\n#!\nAdd to basket" })).toEqual({ doubt: "move" });
  });
});

describe("placeOf", () => {
  const at = (text: string, what: string, id: Identity = lamp) => placeOf(text, text.indexOf(what), id);

  it("is the block from the product's name to the line after the price", () => {
    expect(at("# Desk Lamp\n\nOak and linen\n\nNow £349.00 only\n\n  Add to basket \nMore", "349")).toBe("Desk Lamp\nOak and linen\nNow #! only\nAdd to basket");
    expect(at("# Desk Lamp\nWas £549\n**£499** or £450 used\nFrom £20", "£499")).toBe("Desk Lamp\nWas #\n#! or # used\nFrom #");
    expect(at("# Desk Lamp\n£5", "£5")).toBe("Desk Lamp\n#!\n");
  });
  it("with the line before a name that is no main heading, so that Used is not New", () => {
    expect(at("Shop\nDesk Lamp\n£5\nBuy", "£5")).toBe("Shop\nDesk Lamp\n#!\nBuy");
    expect(at("Desk Lamp\n£5\nBuy", "£5")).toBe("\nDesk Lamp\n#!\nBuy");
    expect(at("New\nDesk Lamp now £5\nBuy", "£5")).toBe("New\nDesk Lamp now #!\nBuy");
  });
  it("with the price before the name, from the line before it to the name", () => {
    expect(at("Sale\n£349\nOnly today\n# Desk Lamp\nOak", "349")).toBe("Sale\n#!\nOnly today\nDesk Lamp");
    expect(at("£349\n# Desk Lamp\nOak", "349")).toBe("\n#!\nDesk Lamp");
  });
  it("from a line of its code where the name is not in reach", () => {
    expect(at(`Lamp of the year\nEAN: ${A}\n£349\nBuy`, "£349")).toBe(`Lamp of the year\nEAN: ${A}\n#!\nBuy`);
    expect(at("Top\nSKU: LMP-77\n£349\nBuy", "£349", { name: "Desk Lamp", sku: "LMP-77" })).toBe("Top\nSKU: LMP-77\n#!\nBuy");
    expect(at("Top\nA shade that fits the LMP-77 too\n£349\nBuy", "£349", { name: "Desk Lamp", sku: "LMP-77" })).toBeNull();
    for (const sku of ["77", "777", "LX7"]) expect(at(`Top\n${sku}\n£349\nBuy`, "£349", { name: "Desk Lamp", sku }), sku).toBeNull();
  });
  it("leaves out what moves: marks, link addresses, counts and ratings; keeps every other digit", () => {
    expect(at("# Desk Lamp\n- [4.5/5 (1,203)](https://shop.example/p/lamp?x=1#r) 23 reviews\n![Lamp, 40 cm](https://img.example/9.jpg) Rating: 4.5\nPack of 2 (2 pack) #1!\n£5! today\nBuy", "£5"))
      .toBe("Desk Lamp\n/ () reviews\nLamp, 40 cm Rating:\nPack of 2 (2 pack) ＃1!\n#!！ today\nBuy");
  });
  it("the name with a brand, a link, in a table; not a longer name", () => {
    expect(at("# Lumo Desk Lamp\n£5\nBuy", "£5", { ...lamp, brand: "Lumo" })).toBe("Lumo Desk Lamp\n#!\nBuy");
    expect(at("Head\n| Desk Lamp | £5 |\nFoot", "£5")).toBe("Head\nDesk Lamp #!\nFoot");
    for (const name of ["Desk Lamp Pro", "Shade for Desk Lamp", "Desk Lamp, Pro", "Desk Lamp+", "Desk Lamps"]) expect(at(`Top\n${name}\n£5\nBuy`, "£5"), name).toBeNull();
    expect(at("# Shop\n# Desk Lamp Pro\n£5\nBuy", "£5")).toBeNull();
  });
  it("from the page's first main heading, where it holds the name or its words are the name's", () => {
    expect(at("# Lumo Desk Lamp, oak\n£5\nBuy", "£5", { name: "Lumo Desk Lamp" })).toBe("Lumo Desk Lamp, oak\n#!\nBuy");
    expect(at("# Desk Lamp\n£5\nBuy", "£5", { name: "Lumo Desk Lamp 40W" })).toBe("Desk Lamp\n#!\nBuy");
    expect(at("£5\n# Lumo Desk Lamp, oak\nBuy", "£5")).toBe("\n#!\nLumo Desk Lamp, oak");
    expect(at("# Floor Lamp\n£5\nBuy", "£5")).toBeNull();
    expect(at("## Lumo Desk Lamp, oak\n£5\nBuy", "£5")).toBeNull();
    // The whole name, and a code, before a heading of some of its words.
    expect(at("# Lumo\nHome\nLumo Desk Lamp\n£5\nBuy", "£5", { name: "Lumo Desk Lamp" })).toBe("Home\nLumo Desk Lamp\n#!\nBuy");
    expect(at(`# Lumo\nHome\nEAN: ${A}\n£5\nBuy`, "£5", { name: "Lumo Desk Lamp", gtin: A })).toBe(`Home\nEAN: ${A}\n#!\nBuy`);
  });
  it("is none without a price there, or a name in reach", () => {
    for (const x of [0, 8, -1, 99, Number.NaN]) expect(placeOf("Desk Lamp\nOnly 3 left\nnow", x, lamp)).toBeNull();
    expect(at("Bulb\n£5\nBuy", "£5")).toBeNull();
    expect(at(`# Desk Lamp\n${"x ".repeat(560)}\n£5\nBuy`, "£5")).not.toBeNull();
    expect(at(`# Desk Lamp\n${"x ".repeat(620)}\n£5\nBuy`, "£5")).toBeNull();
    expect(placeOf("Desk Lamp £5", 11, { name: "" })).toBeNull();
  });
});

describe("the saved place", () => {
  const words = "Delivery in two days\nReturns in a month\nOak and linen\nTwo years of guarantee";
  const text = (price: string, more = "") => `# Desk Lamp\n${price}\nAdd to basket\n${words}\n${more}`;
  const place = "Desk Lamp\n#!\nAdd to basket";
  const w = { home, identity: lamp, last: last(549), place };
  const read = (markdown: string, over: object = {}, more: Partial<PageData> = {}) => readPrice(page([], { whole: markdown, ...more }), { ...w, ...over });
  const none = { doubt: "none" };
  /** The place as it was saved on the page with `£549`. */
  const saved = (was: string, over: object = {}, what = "£549") => {
    const p = placeOf(was, was.lastIndexOf(what), { ...lamp, ...over });
    if (p === null) throw new Error(`no place: ${was}`);
    return { place: p };
  };

  it("is read where nothing is stated", () => {
    expect(read(text("£539.00"))).toEqual({ reading: { price: 539, currency: "GBP", stock: "unknown" }, identity: lamp });
    expect(reading(read("", {}, { markdown: text("£539.00") })).price).toBe(539);
    expect(identity(read(text("£539.00"), { identity: { name: "Desk Lamp" } }))).toEqual({ name: "Desk Lamp", currency: "GBP" });
  });

  it("wherever it has moved to, spaces aside", () => {
    expect(reading(read(`A new banner\n\n${words}\n# Desk  Lamp\n\n £539.00 \n\nAdd to basket`)).price).toBe(539);
  });

  it("gone or changed is doubt", () => {
    expect(read(text("Sold out"))).toEqual(none);
    expect(read("# Desk Lamp\nOther words\n£539\nMore words")).toEqual(none);
    expect(read(text("£539"), { place: undefined })).toEqual(none);
    for (const broken of ["", "#", "#!", "Desk Lamp\n#", "Desk Lamp\n#\nAdd to basket", "Free delivery\n#\nAdd to basket", "Bulb\n#!\nAdd to basket", "Desk Lamp\n#!\n#!"]) expect(read(text("£539"), { place: broken }), broken).toEqual(none);
    expect(read("# Desk Lamp\n£539\nAdd to basket", { place: "Desk Lamp\n#!\n" })).toEqual(none);
    expect(read("Banner\n£539\n# Desk Lamp", { place: "\n#!\nDesk Lamp" })).toEqual(none);
    expect(reading(read("£539\n# Desk Lamp", { place: "\n#!\nDesk Lamp" })).price).toBe(539);
  });

  it("a number that is not plainly a price is doubt", () => {
    for (const price of ["12 x £49.90", "£1.299", "£499 - £539", "~~£549~~"]) expect(read(text(price)), price).toEqual(none);
    expect(read(text("539"))).toEqual(none);
  });

  const related = "## You may also like";
  it.each([
    ["a name that holds ours", `${related}\n[Desk Lamp Pro](https://shop.example/p/pro)\nFree delivery\n£499\nAdd to basket`],
    ["an accessory", `${related}\n[Shade for Desk Lamp](https://shop.example/p/shade)\nFree delivery\n£499\nAdd to basket`],
    ["plain words", `Desk Lamp Pro\nIn stock\n£499`],
    ["plain words, same lines", `Desk Lamp Pro\nFree delivery\n£499\nAdd to basket`],
    ["a whole-card link", `[Floor Lamp\nFree delivery\n£499\nIn stock\n4 reviews](https://shop.example/p/floor)`],
    ["a whole-card link in a list", `- [Floor Lamp\nFree delivery\n£499\nAdd to basket\n4 reviews](https://shop.example/p/floor)`],
    ["another product", `${words}\nFloor Lamp\nFree delivery\n£499\nAdd to basket`],
    ["another product, close", `Floor Lamp\nFree delivery\n£499\nAdd to basket`],
    ["another product, its price on a label", `Floor Lamp\nNow £499\nAdd to basket`],
    ["no name at all", `Free delivery\n£499\nAdd to basket`],
  ])("never another product's price: %s", (_what, rest) => {
    const was = ["# Desk Lamp\nFree delivery\n£549\nAdd to basket", "Shop\nDesk Lamp\nFree delivery\n£549\nAdd to basket", "# Desk Lamp\nNow £549\nAdd to basket", "# Desk Lamp\nIn stock\n£549"];
    const heads = ["# Desk Lamp\nSold out", "Shop\nDesk Lamp\nSold out", "# Desk Lamp\nSoon again", "# Desk Lamp\nClearance"];
    for (const [i, x] of was.entries()) for (const head of heads) expect(read(`${head}\n${rest}`, saved(x)), `${i} ${head}`).toEqual(none);
    for (const old of ["Free delivery\n#\nAdd to basket", "Free delivery\n#!\nAdd to basket", "Desk Lamp\nNow #\nAdd to basket"]) expect(read(`${heads[0]}\n${rest}`, { place: old }), old).toEqual(none);
  });

  it("never a member's, a multibuy or a clearance price", () => {
    const now = saved("# Desk Lamp\nNow £549\nAdd to basket");
    expect(read("# Desk Lamp\nNow £400\nwith a member card\n£549\nAdd to basket", now)).toEqual(none);
    expect(read(`# Desk Lamp\nClearance £399\nAdd to basket\n${words}\nFloor Lamp\nNow £499\nAdd to basket`, now)).toEqual(none);
    expect(read("# Desk Lamp\nOur price: £450\neach when you buy 2\n£549\nAdd to basket", saved("# Desk Lamp\nOur price: £549\nAdd to basket"))).toEqual(none);
    const euro = { identity: { ...lamp, currency: "EUR" }, last: last(549, "EUR"), ...saved("# Desk Lamp\n549 € TTC\nAjouter au panier", {}, "549 €") };
    expect(read("# Desk Lamp\nÉpuisé\nFloor Lamp\n499 € TTC\nAjouter au panier", euro)).toEqual(none);
    expect(reading(read("# Desk Lamp\n539 € TTC\nAjouter au panier", euro)).price).toBe(539);
  });

  it("never another number of it, a pack, a size or a used one", () => {
    const k = { identity: { name: "Kettle 1000", currency: "GBP" }, ...saved("# Kettle 1000\n£549\nAdd to basket", { name: "Kettle 1000", gtin: undefined }) };
    expect(read("# Kettle 1000\nSoon again\n# Kettle 2000\n£499\nAdd to basket", k)).toEqual(none);
    expect(reading(read("# Kettle 1000\n£499\nAdd to basket", k)).price).toBe(499);
    expect(read("# Desk Lamp\nPack of 4\n£699\nAdd to basket", saved("# Desk Lamp\nPack of 2\n£549\nAdd to basket"))).toEqual(none);
    expect(read("# Desk Lamp\n60 cm\n£699\nAdd to basket", saved("# Desk Lamp\n40 cm\n£549\nAdd to basket"))).toEqual(none);
    expect(read("# Desk Lamp\n(Pack of 4)\n£699\nAdd to basket", saved("# Desk Lamp\n(Pack of 2)\n£549\nAdd to basket"))).toEqual(none);
    expect(read("# Desk Lamp\n£699\nAdd 4 to basket", saved("# Desk Lamp\n£549\nAdd 2 to basket"))).toEqual(none);
    for (const [now, was] of [["Used\nDesk Lamp £400\nAdd to basket", "New\nDesk Lamp £549\nAdd to basket"], ["Used\nDesk Lamp\n£400\nAdd to basket", "New\nDesk Lamp\n£549\nAdd to basket"]] as const) {
      expect(read(`Shop\n${now}`, saved(`Shop\n${was}`))).toEqual(none);
      expect(read(`Shop\n${was.replace("549", "539")}\n${now}`, saved(`Shop\n${was}\n${now}`, {}))).toEqual({ reading: { price: 539, currency: "GBP", stock: "unknown" }, identity: lamp });
      expect(read(now, saved(was.slice(4)))).toEqual(none); // saved at the very top
    }
  });

  it.each([
    ["h1 then price", "# Desk Lamp\n£549\nAdd to basket"],
    ["was, then now", "# Desk Lamp\nWas £649\nNow £549\nIn stock"],
    ["RRP and saving", "# Desk Lamp\nRRP £649\nSave £100\n£549\nAdd to basket"],
    ["delivery offer above", "# Desk Lamp\nFree delivery over £50\n£549\nAdd to basket"],
    ["a long description between", `# Desk Lamp\n${"A lamp of oak and linen for a quiet desk. ".repeat(20)}\n£549\nAdd to basket`],
    ["a brand link and a review link", "# Desk Lamp\n[Lumo](https://shop.example/b/lumo)\n[4.5 (1,203 reviews)](https://shop.example/r/lamp)\n£549\nAdd to basket"],
    ["a brand and a SKU line", "# Desk Lamp\nBy [Lumo](https://shop.example/b/lumo)\nSKU: LMP-77\n£549\nAdd to basket"],
    ["a subheading and a code", `# Desk Lamp\n## Oak edition\nEAN: ${A}\n£549\nAdd to basket`],
    ["colour swatches", "# Desk Lamp\n[Red](https://shop.example/p/lamp-red)\n[Blue](https://shop.example/p/lamp-blue)\n£549\nAdd to basket"],
    ["no click and collect", "# Desk Lamp\nClick and collect unavailable\n£549\nAdd to basket"],
    ["price before the h1", "Sale\n£549\nOnly this week\n# Desk Lamp\nOak and linen"],
    ["was and now on one line", "# Desk Lamp\nWas £649 Now £549\nAdd to basket"],
    ["a reviews anchor", `# Desk Lamp\n[Reviews](${home}#reviews)\n£549\nAdd to basket`],
    ["image alts", "# Desk Lamp\n![Desk Lamp](https://img.example/1.jpg)\n![Desk Lamp from the side](https://img.example/2.jpg)\n£549\nAdd to basket"],
    ["a table row", "# Lamps\n| Name | Price |\n| --- | --- |\n| Desk Lamp | £549 |\n| Bulb | £9 |"],
    ["a list", "# Lamps\n- Desk Lamp: £549\n- Bulb: £9"],
    ["VAT", "# Desk Lamp\n**£549** inc. VAT\nAdd to basket"],
    ["related cards with the same lines", `# Desk Lamp\nFree delivery\n£549\nAdd to basket\n${related}\nFloor Lamp\nFree delivery\n£499\nAdd to basket\nDesk Lamp Pro\nFree delivery\n£599\nAdd to basket`],
    ["plain text", `Home\nDesk Lamp\n4.5 stars\n£549\nAdd to basket`],
  ])("an ordinary shop is read: %s", (_what, was) => {
    expect(reading(read(`${was}\n${words}`.replace("£549", "£529"), saved(`${was}\n${words}`))).price).toBe(529);
    expect(reading(read(`${was}\n${words}`, saved(`${was}\n${words}`))).price).toBe(549);
  });

  it("an ordinary shop in Turkish", () => {
    const was = "# Masa Lambası\n4,5 puan\n23 değerlendirme\n549,00 TL\nSepete ekle";
    const id = { name: "Masa Lambası", currency: "TRY" };
    const p = placeOf(was, was.indexOf("549"), id);
    expect(p).not.toBeNull();
    expect(reading(read(was.replace("549,00", "529,90").replace("23", "41"), { identity: id, last: last(549, "TRY"), place: p }, { title: "Masa Lambası" })).price).toBe(529.9);
  });

  it("a heading that says more than the name, or less", () => {
    const id = { name: "Lumo Desk Lamp", currency: "GBP" };
    const was = "# Lumo Desk Lamp, oak\nFree delivery\n£549\nAdd to basket";
    const p = saved(was, { name: id.name, gtin: undefined });
    const title = "Lumo Desk Lamp | Shop";
    expect(reading(read(was.replace("549", "529"), { identity: id, ...p }, { title })).price).toBe(529);
    for (const h of ["# Lumo Desk Lamp, pine", "# Lumo Desk Lamp", "Lumo Desk Lamp, oak", "## Lumo Desk Lamp, oak"]) {
      expect(read(was.replace("# Lumo Desk Lamp, oak", h).replace("549", "529"), { identity: id, ...p }, { title }), h).toEqual(none);
    }
    // Less than the name is any of the brand's: only under the product's own title.
    const brand = "# Lumo\nFree delivery\n£549\nAdd to basket";
    const q = saved(brand, { name: id.name, gtin: undefined });
    expect(reading(read(brand.replace("549", "529"), { identity: id, ...q }, { title })).price).toBe(529);
    expect(read(`${brand.replace("549", "529")}\nRelated: Lumo Desk Lamp`, { identity: id, ...q }, { title: "Lumo Floor Lamp | Shop" })).toEqual(none);
  });

  it("what only looks like a count may not", () => {
    for (const [a, b] of [["Pack of 10 notes", "Pack of 20 notes"], ["Pack (2)", "Pack (4)"], ["Pack (2) with 9 reviews", "Pack (4) with 9 reviews"], ["Size 4/5", "Size 3/5"], ["Size 4/5, see 9 reviews", "Size 3/5, see 9 reviews"], ["4/5 3/5", "4/5 2/5"], ["Galaxy Note 4", "Galaxy Note 5"], ["Size 8/10", "Size 4/10"], ["Rating 40 cm", "Rating 60 cm"], ["Rated 4 kg", "Rated 6 kg"]] as const) {
      expect(read(`# Desk Lamp\n${b}\n£529\nBuy`, saved(`# Desk Lamp\n${a}\n£549\nBuy`)), a).toEqual(none);
    }
    expect(read("# Desk Lamp £529 (40)\nBuy", saved("# Desk Lamp £549 (20)\nBuy"))).toEqual(none); // on the name's own line
  });

  it("marks aside, also on a line with a price", () => {
    expect(reading(read("# Desk Lamp\n**Now £529!**\nBuy", saved("# Desk Lamp\n## Now £549!\nBuy"))).price).toBe(529);
    expect(saved("# Desk Lamp\nWas £649! Now £549! \u0001\nBuy").place).toBe("Desk Lamp\nWas #！ Now #!！\nBuy");
    expect(saved("# Desk Lamp £549").place).toBe("Desk Lamp #!\n".replace(/^/, "\n"));
  });

  it("counts and ratings may move", () => {
    const was = "# Desk Lamp\n4.5 (1,203 reviews)\n4.5/5\n(88)\nRated 4.5 out of 5\n£549\nAdd to basket";
    const now = "# Desk Lamp\n4.5 (1,204 reviews)\n4.6/5\n(91)\nRated 4.6 out of 5\n£529\nAdd to basket";
    expect(reading(read(now, saved(was))).price).toBe(529);
    for (const [a, b] of [["Reviews (12)", "Reviews (13)"], ["4.5 stars (1,203)", "4.6 stars (1,204)"], ["★★★★ (12)", "★★★★ (13)"], ["(12) reviews", "(13) reviews"], ["Rated 4/5", "Rated 5/5"], ["★ 4.5/5", "★ 4.6/5"], ["4.5/5 stars", "4.6/5 stars"]] as const) {
      expect(reading(read(`# Desk Lamp\n${b}\n£529\nBuy`, saved(`# Desk Lamp\n${a}\n£549\nBuy`))).price, a).toBe(529);
    }
    expect(reading(read("# Desk Lamp\nReviews: 12\n£529\nBuy", saved("# Desk Lamp\nReviews: 9\n£549\nBuy"))).price).toBe(529);
    expect(read("# Desk Lamp\nReviewed 4 reviews 60 cm\n£529\nBuy", saved("# Desk Lamp\nReviewed 4 reviews 40 cm\n£549\nBuy"))).toEqual(none);
  });

  it("a heading's place is the heading's only", () => {
    const p = saved("# Desk Lamp\n£549\nAdd to basket");
    for (const now of ["# Desk Lamp\nSold out\nUsed\nDesk Lamp\n£400\nAdd to basket", "Used\nDesk Lamp\n£400\nAdd to basket"]) expect(read(now, p), now).toEqual(none);
  });

  it("other prices in the block may move", () => {
    expect(reading(read("# Desk Lamp\nWas £600\nNow £539 (RRP £700)\nBuy", saved("# Desk Lamp\nWas £649\nNow £549 (RRP £680)\nBuy"))).price).toBe(539);
  });

  it("two alike that differ are doubt", () => {
    const again = (price: string) => text("£539", `# Desk Lamp\n${price}\nAdd to basket`);
    expect(read(again("£529"))).toEqual({ doubt: "two" });
    expect(read(again("€539"))).toEqual({ doubt: "two" });
    expect(read(again("£1.299"))).toEqual(none);
    expect(reading(read(again("£539.00"))).price).toBe(539);
  });

  it("another currency is doubt; an unclear sign is the watch's only in its own shop", () => {
    expect(read(text("€539"))).toEqual({ doubt: "currency" });
    const dollars = { identity: { ...lamp, currency: "USD" }, last: last(549, "USD") };
    expect(reading(read(text("$539"), dollars)).currency).toBe("USD");
    expect(read(text("$539"), dollars, { url: "https://other.example/p/lamp" })).toEqual(none);
  });

  it("only where the product's name or code is on the page, and no other's", () => {
    const named = { identity: { name: "Desk Lamp", gtin: A, mpn: "DL-100X", currency: "GBP" } };
    const on = (more: string, title = "Shop") => read(`${more}\n${words}`, named, { title });
    // "none": of the product, but the place is not there.
    expect(on("Best of all")).toEqual({ doubt: "identity" });
    for (const more of ["The desk-lamp of the year", `EAN: ${A}`, "EAN 2 000000 000015", "Model DL100X", "Model DL-100X."]) expect(on(more), more).toEqual(none);
    expect(on("", "DESK LAMP™ – Shop")).toEqual(none);
    for (const more of ["Desk Lamps", "Desk Lamp+", "A lamp for a desk", `9${A}`, "DL-100XL", `Desk Lamp\nEAN: ${B}`]) expect(on(more), more).toEqual({ doubt: "identity" });
    expect(on("新品電気ケトルです")).toEqual({ doubt: "identity" });
    expect(read("新品電気ケトルです", { identity: { name: "電気ケトル", currency: "GBP" } }, { title: "Shop" })).toEqual(none);
    expect(read(text("£539"), { identity: undefined })).toEqual({ doubt: "identity" });
    expect(read("Best of all 100", { identity: { name: "Kettle", mpn: "100", currency: "GBP" } })).toEqual({ doubt: "identity" });
    // The place of a product that is no longer the watch's.
    expect(read(text("£539", "Floor Lamp"), { identity: { name: "Floor Lamp", currency: "GBP" } })).toEqual(none);
  });

  it("is not used where the page states several variants", () => {
    const variants = { "@context": "https://schema.org", "@type": "ProductGroup", name: "Desk Lamp", hasVariant: [A, B].map((gtin13, i) => ({ "@type": "Product", gtin13, name: `Desk Lamp ${i}`, offers: offer(undefined) })) };
    const id = { name: "Desk Lamp 0", gtin: A, currency: "GBP" };
    expect(readPrice(page([variants], { whole: "# Desk Lamp 0\n£539\nAdd to basket" }), { home, identity: id, last: last(549), place: "Desk Lamp 0\n#!\nAdd to basket" })).toEqual(none);
  });

  it("is used where only a list's products are stated", () => {
    const list = { "@context": "https://schema.org", "@type": "ItemList", itemListElement: [{ "@type": "ListItem", item: product(9, { name: "Bulb", gtin13: B }) }, { "@type": "ListItem", item: product(19, { name: "Shade", gtin13: undefined }) }] };
    expect(reading(readPrice(page([list], { whole: text("£539") }), w))).toEqual({ price: 539, currency: "GBP", stock: "unknown" });
    expect(readPrice(page([list], { whole: "Other words", title: "Shop" }), w)).toEqual({ doubt: "identity" });
    expect(readPrice(page([list]), { home })).toEqual({ doubt: "identity" });
  });

  it("costs little on a long page", () => {
    const long = "£1 Desk Lamp x\n".repeat(13_000) + text("£539");
    const t = Date.now();
    expect(reading(read(long)).price).toBe(539);
    const at = long.lastIndexOf("£539");
    for (let i = 0; i < 50; i++) placeOf(long, at, lamp);
    expect(Date.now() - t).toBeLessThan(30_000); // a machine's speed aside: not quadratic
  }, 60_000);
});

describe("ordinary shops", () => {
  const tag = (price: string) => ({ price, currency: "GBP" });

  it.each([
    ["Desk Lamp £549.00 | Shop", "Desk Lamp £539.00 | Shop"],
    ["Desk Lamp - £549 - In stock - Shop", "Desk Lamp - £539 - Only 3 left - Shop"],
    ["(2) Desk Lamp now £549 | Shop", "Desk Lamp | Shop"],
    ["Shop | Desk Lamp, £549", "Shop | Desk Lamp, £539"],
    ["Desk Lamp (in stock) | shop.example", "Desk Lamp (low stock) | shop.example"],
  ])("a price or stock in the title: %s", (before, after) => {
    const first = readPrice(page([], { title: before, meta: tag("549") }), { home });
    expect(identity(first)).toEqual({ name: "Desk Lamp", currency: "GBP" });
    expect(reading(readPrice(page([], { title: after, meta: tag("539") }), { home, identity: identity(first), last: reading(first) })).price).toBe(539);
  });

  it("a title that is nothing but its name stays, and one of only a price", () => {
    const name = (title: string) => identity(readPrice(page([], { title, meta: tag("549") }), { home })).name;
    expect(name("Workshop Lamp")).toBe("Workshop Lamp");
    expect(name("Shop | Workshop Lamp")).toBe("Workshop Lamp");
    expect(name("Desk Lamp - Oak | Lumo")).toBe("Desk Lamp Oak Lumo");
    expect(name("£549")).toBe("£549");
    expect(name("Desk Lamp -20% off | Shop")).toBe("Desk Lamp");
    expect(name("Masa Lambası %20 indirim - 549 TL | Shop")).toBe("Masa Lambası");
    expect(name("Shirt 100% cotton")).toBe("Shirt 100% cotton");
  });

  it("a name is the cleaned title, never only the heading", () => {
    const name = (title: string, markdown: string) => identity(readPrice(page([], { title, markdown, meta: tag("549") }), { home })).name;
    expect(name("Lumo Desk Lamp", "# Lumo\n£549")).toBe("Lumo Desk Lamp");
    expect(name("Desk Lamp | Lamps | Shop", "# Lamps")).toBe("Desk Lamp Lamps");
    expect(name("Desk Lamp - Pack of 2", "# Desk Lamp")).toBe("Desk Lamp Pack of 2");
    expect(name("Desk Lamp (12 reviews) | Shop", "")).toBe("Desk Lamp");
    expect(name("Desk Lamp (4.5 stars, 1,203 ratings)", "")).toBe("Desk Lamp");
    for (const kept of ["Desk Lamp (2)", "Desk Lamp (Pack of 2)", "Desk Lamp (2 notes)"]) expect(name(kept, "")).toBe(kept);
  });

  it.each([
    ["a brand as the heading", "Lumo Desk Lamp", "# Lumo", "Lumo Floor Lamp", "# Lumo"],
    ["a category as the heading", "Desk Lamp | Lamps | Shop", "# Lamps", "Floor Lamp | Lamps", "# Lamps"],
    ["another model", "Desk Lamp Pro 40W", "# Desk Lamp", "Desk Lamp Max 60W", "# Desk Lamp"],
    ["another pack", "Desk Lamp - Pack of 2", "# Desk Lamp", "Desk Lamp - Pack of 4", "# Desk Lamp"],
    ["a logo as the heading", "Lumo Store | Desk Lamp", "# Lumo Store", "Lumo Store | Floor Lamp", "# Lumo Store"],
  ])("a tag of another product is not read: %s", (_what, title, h1, then, h1Then) => {
    const md = (h: string) => `${h}\nFree delivery\n£549\nAdd to basket\nMore\nAnd more`;
    const first = readPrice(page([], { title, markdown: md(h1), meta: tag("549") }), { home });
    const w = { home, identity: identity(first), last: reading(first), place: placeOf(md(h1), md(h1).indexOf("£549"), identity(first)) ?? undefined };
    expect(reading(readPrice(page([], { title, markdown: md(h1).replace("549", "529"), meta: tag("529") }), w)).price).toBe(529);
    for (const price of ["499", "649"]) for (const url of [home, "https://shop.example/p/other"]) {
      const markdown = `${md(h1Then).replace("549", price)}\nRelated: ${identity(first).name}`;
      expect(readPrice(page([], { url, title: then, markdown, meta: tag(price) }), w), `${price} ${url}`).toEqual({ doubt: "identity" });
      // Nor by its place, when the tag is gone.
      expect(readPrice(page([], { url, title: then, markdown }), w), `${price} ${url}`).toEqual({ doubt: "none" });
    }
  });

  it("a title that is only the shop's is of any product: not at another address", () => {
    const w = { home, identity: { name: "Lumo Store", currency: "GBP" }, last: last(549) };
    expect(reading(readPrice(page([], { title: "Lumo Store", meta: tag("539") }), w)).price).toBe(539);
    for (const more of [{ meta: tag("499") }, { micro: [tag("499")] }]) expect(readPrice(page([], { url: "https://shop.example/p/floor", title: "Lumo Store", ...more }), w)).toEqual({ doubt: "identity" });
    expect(readPrice(page([], { title: "Lumo Store", meta: tag("539") }), { ...w, home: undefined })).toEqual({ doubt: "identity" });
    // Its code says so anywhere.
    const coded = { ...w, identity: { ...w.identity, gtin: A } };
    expect(reading(readPrice(page([], { url: "https://shop.example/p/floor", title: "Lumo Store", micro: [{ ...tag("539"), gtin: A }] }), coded)).price).toBe(539);
    expect(reading(readPrice(page([], { url: "https://shop.example/p/floor", title: "Lumo Store", meta: tag("539"), whole: `EAN: ${A}` }), coded)).price).toBe(539);
  });

  it("only a tag left, with the name intact", () => {
    const w = { home, identity: { ...lamp, sku: "L1" }, last: last(549), place: "Desk Lamp\n#!\nAdd to basket" };
    const whole = "# Desk Lamp\n£539\nAdd to basket";
    const on = (title: string, text = whole, more: Partial<PageData> = {}, over: object = {}) => readPrice(page([], { meta: tag("539"), whole: text, title, ...more }), { ...w, ...over });
    for (const title of ["Desk Lamp | Shop", "DESK LAMP", "Desk Lamp £539 -20% off", "Desk Lamp – Shop"]) expect(reading(on(title)).price, title).toBe(539);
    expect(reading(on("Desk Lamp (13 reviews) | Shop", whole)).price).toBe(539);
    expect(on("Desk Lamp | Shop", whole, { url: "https://shop.example/p/lamp-2" })).toEqual({ doubt: "identity" });
    expect(reading(on("Great lamps", `${whole}\nEAN: ${A}`)).price).toBe(539);
    // Its name is only somewhere on the page, or part of another: at its own address too.
    const related = `${whole}\nRelated: Desk Lamp`;
    for (const title of ["Great lamps", "Desk Lamp Pro", "Desk Lamp Pro | Shop", "Floor Lamp | Shop", "Lamps | Shop", "Shade for Desk Lamp | Shop", "Shop", ""]) {
      for (const url of [home, "https://shop.example/p/other"]) expect(on(title, related, { url, meta: tag("499") }), title).toEqual({ doubt: "identity" });
    }
    expect(on("Desk Lamp Pro | Shop", related, { url: "https://shop.example/p/pro", meta: tag("599") })).toEqual({ doubt: "identity" });
    expect(on("Desk Lamp", whole, { micro: [{ ...tag("539"), gtin: B }], meta: {} })).toEqual({ doubt: "identity" });
    expect(on("Desk Lamp | Shop", `${whole}\nEAN: ${B}`)).toEqual({ doubt: "identity" });
    // What only its address or stated codes tell from its siblings is not told by words.
    expect(on("Desk Lamp | Shop", whole, {}, { identity: { ...lamp, told: "page" } })).toEqual({ doubt: "identity" });
    // JSON-LD names another product: the tag is that one's.
    expect(readPrice(page([{ "@type": "Product", name: "Bulb" }], { meta: tag("539"), whole }), w)).toEqual({ doubt: "identity" });
  });

  it("an offer without a price, and the page's tag with one", () => {
    const w = { home, identity: lamp, last: last(549) };
    expect(reading(readPrice(page([product(undefined)], { meta: tag("539") }), w))).toEqual({ price: 539, currency: "GBP", stock: "in" });
    expect(reading(readPrice(page([product(undefined)], { micro: [{ ...tag("539"), gtin: A }], meta: tag("539") }), w)).price).toBe(539);
    expect(reading(readPrice(page([product(undefined)], { meta: tag("539"), whole: "# Desk Lamp\n£539\nAdd to basket" }), { ...w, place: "Desk Lamp\n#!\nAdd to basket" })).price).toBe(539);
    expect(readPrice(page([product(undefined)], { micro: [tag("539")], meta: tag("529") }), w)).toEqual({ doubt: "two" });
    expect(readPrice(page([product(undefined)], { meta: { price: "539" } }), w)).toEqual({ doubt: "none" });
    expect(readPrice(page([product(undefined)], { meta: tag("60") }), w)).toEqual({ doubt: "move" });
    expect(readPrice(page([product(undefined, {}, { priceCurrency: "EUR" })], { meta: tag("539") }), { home })).toEqual({ doubt: "none" });
    // Another product beside it: whose tag it is cannot be told, unless it says so.
    const two = [product(undefined), product(99, { name: "Bulb", gtin13: B })];
    expect(readPrice(page(two, { meta: tag("539") }), w)).toEqual({ doubt: "none" });
    expect(reading(readPrice(page(two, { micro: [{ ...tag("539"), gtin: A }] }), w)).price).toBe(539);
  });
});

describe("where only the stock counts", () => {
  it("a price in doubt does not hide that the page states it is in stock", () => {
    const w = { home, identity: lamp, last: last(549), known: { price: 549, currency: "GBP" } };
    expect(readPrice(page([product(300)]), w)).toEqual({ doubt: "move" });
    expect(reading(readPrice(page([product(300)]), { ...w, stockOnly: true }))).toEqual({ price: null, currency: "GBP", stock: "in" });
    expect(reading(readPrice(page([product(300, {}, { priceCurrency: "EUR" })]), { ...w, stockOnly: true }))).toMatchObject({ price: null, stock: "in" });
    expect(reading(readPrice(page([product(549)]), { ...w, stockOnly: true }))).toEqual({ price: 549, currency: "GBP", stock: "in" });
    expect(readPrice(page([product(300, {}, { availability: undefined })]), { ...w, stockOnly: true })).toEqual({ doubt: "move" });
    expect(readPrice(page([]), { ...w, stockOnly: true })).toMatchObject({ doubt: expect.any(String) });
  });
});
