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
    expect(readPrice(page([], { whole: "Desk Lamp\n£12\nAdd to basket" }), { home, identity: first, place: "Desk Lamp\n#\nAdd to basket" })).toEqual({ doubt: "identity" });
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
    expect(readPrice(page([product(549, { name: "Bulb", gtin13: B })], { whole }), { home, identity: lamp, place: "Desk Lamp #\n#\nAdd to basket" })).toEqual({ doubt: "identity" });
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
    const read = (p: PageData) => reading(readPrice(p, { home, identity: lamp, last: last(549), place: "Desk Lamp\n#\nAdd to basket" }));
    expect(read(page([product(99, {}, sold)]))).toEqual(out);
    expect(read(page([product(549, {}, { ...sold, priceCurrency: "EUR" })]))).toEqual(out);
    expect(read(page([product(549, {}, sold)], { meta: { price: "499", currency: "GBP" } }))).toEqual(out);
    expect(read(page([product(undefined, {}, sold)], { meta: { price: "549", currency: "GBP" }, whole: "Desk Lamp\n£549\nAdd to basket" }))).toEqual(out);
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
    const whole = "Desk Lamp\n£539.00\nAdd to basket";
    expect(reading(readPrice(page([product(undefined)], { whole }), { home, identity: lamp, last: last(549), place: "Desk Lamp\n#\nAdd to basket" }))).toEqual({ price: 539, currency: "GBP", stock: "in" });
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
      readPrice(page(ld, { whole: "Desk Lamp\n£539\nAdd to basket", ...more }), { home, identity: lamp, last: last(549), place: "Desk Lamp\n#\nAdd to basket" });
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
    const w = { home, identity: lamp, last: last(549), place: "Desk Lamp\n#\nAdd to basket" };
    expect(reading(readPrice(page([product(549)], { whole: "Desk Lamp\n£499\nAdd to basket" }), w)).price).toBe(549);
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
    expect(readPrice(page([], { whole: "Desk Lamp\n£60\nAdd to basket" }), { ...back, place: "Desk Lamp\n#\nAdd to basket" })).toEqual({ doubt: "move" });
    expect(reading(readPrice(page([product(499)]), back)).price).toBe(499);
    expect(readPrice(page([product(499, {}, { priceCurrency: "EUR" })]), { ...back, identity: { name: "Desk Lamp", gtin: A }, last: { price: null, currency: "", stock: "out" } })).toEqual({ doubt: "currency" });
  });
  it("also by the saved place", () => {
    expect(readPrice(page([], { whole: "Desk Lamp\n£60\nAdd to basket" }), { home, identity: lamp, last: last(100), place: "Desk Lamp\n#\nAdd to basket" })).toEqual({ doubt: "move" });
  });
});

describe("placeOf", () => {
  it("is the line before, the line with the price out, and the line after", () => {
    const text = "Desk Lamp\n\nNow £349.00 only\n\n  Add to basket ";
    expect(placeOf(text, text.indexOf("349"))).toBe("Desk Lamp\nNow # only\nAdd to basket");
    expect(placeOf(text, text.indexOf("£"))).toBe("Desk Lamp\nNow # only\nAdd to basket");
    expect(placeOf("£5", 0)).toBe("\n#\n");
  });
  it("prices beside it are #, other prices on its own line stay", () => {
    const text = "Was £549\nToday £499 or £450 used\nFrom £20 a month";
    expect(placeOf(text, text.indexOf("499"))).toBe("Was #\nToday # or £450 used\nFrom # a month");
  });
  it("is none where there is no price, or the line is no line", () => {
    for (const at of [0, 8, -1, 99, Number.NaN]) expect(placeOf("Only 3 left\nnow", at)).toBe("");
    expect(placeOf(`${"x ".repeat(300)}£5`, 601)).toBe("");
    expect(placeOf(`${"x ".repeat(300)}\n£5\nb`, 601)).toMatch(/^[x ]{1,200}\n#\nb$/);
  });
});

describe("the saved place", () => {
  const words = "Delivery in two days\nReturns in a month\nOak and linen\nTwo years of guarantee";
  const text = (price: string, more = "") => `Shop\nDesk Lamp\n${price}\nAdd to basket\n${words}\n${more}`;
  const place = "Desk Lamp\n#\nAdd to basket";
  const w = { home, identity: lamp, last: last(549), place };
  const read = (whole: string, over: object = {}, more: Partial<PageData> = {}) => readPrice(page([], { whole, ...more }), { ...w, ...over });

  it("is read where nothing is stated", () => {
    expect(read(text("£539.00"))).toEqual({ reading: { price: 539, currency: "GBP", stock: "unknown" }, identity: lamp });
    expect(reading(read("", {}, { markdown: text("£539.00") })).price).toBe(539);
    expect(identity(read(text("£539.00"), { identity: { name: "Desk Lamp" } }))).toEqual({ name: "Desk Lamp", currency: "GBP" });
  });

  it("wherever it has moved to, spaces aside", () => {
    expect(reading(read(`A new banner\n\n${words}\nDesk  Lamp\n\n £539.00 \n\nAdd to basket`)).price).toBe(539);
  });

  it("gone is doubt", () => {
    expect(read(text("Sold out"))).toEqual({ doubt: "none" });
    expect(read("Desk Lamp\nOther words\n£539\nMore words")).toEqual({ doubt: "none" });
    expect(read(text("£539"), { place: undefined })).toEqual({ doubt: "none" });
    for (const broken of ["", "#", "Desk Lamp\n#", "a\n#\nb\nc"]) expect(read(text("£539"), { place: broken })).toEqual({ doubt: "none" });
  });

  it("a number that is not plainly a price is doubt", () => {
    for (const price of ["12 x £49.90", "£1.299", "£499 - £539", "~~£549~~"]) expect(read(text(price)), price).toEqual({ doubt: "none" });
    expect(read(text("539"))).toEqual({ doubt: "none" });
  });

  it("never another product's price", () => {
    const card = (name: string, ...rest: string[]) => `Desk Lamp\nSold out\n${words}\n${name}\n${rest.join("\n")}`;
    const now = { place: "Desk Lamp\nNow #\nAdd to basket" };
    const none = { doubt: "none" };
    expect(read(card("Floor Lamp", "Now £499", "Add to basket"), now)).toEqual(none);
    expect(read(`Desk Lamp\nClearance £399\nAdd to basket\n${words}\nFloor Lamp\nNow £499\nAdd to basket`, now)).toEqual(none);
    expect(read(card("Floor Lamp", "Free delivery", "£499", "Add to basket"), { place: "Free delivery\n#\nAdd to basket" })).toEqual(none);
    expect(read("Desk Lamp\nSold out\nFloor Lamp\nFree delivery\n£499\nAdd to basket", { place: "Free delivery\n#\nAdd to basket" })).toEqual(none);
    const euro = { identity: { ...lamp, currency: "EUR" }, last: last(549, "EUR"), place: "Desk Lamp\n# TTC\nAjouter au panier" };
    expect(read("Desk Lamp\nÉpuisé\nFloor Lamp\n499 € TTC\nAjouter au panier", euro)).toEqual(none);
    expect(reading(read("Desk Lamp\n539 € TTC\nAjouter au panier", euro)).price).toBe(539);
    expect(read(`Desk Lamp\nNow £400\nwith a member card\n£549\nAdd to basket`, now)).toEqual(none);
    expect(read("Desk Lamp\nOur price: £450\neach when you buy 2\n£549\nAdd to basket", { place: "Desk Lamp\nOur price: #\nAdd to basket" })).toEqual(none);
    // A model of another number has the same lines, digits out.
    const k = { identity: { name: "Kettle 1000", currency: "GBP" }, place: "Kettle 1000\n#\nAdd to basket" };
    expect(read("Kettle 1000\nSoon again\nKettle 2000\n£499\nAdd to basket", k)).toEqual(none);
    expect(reading(read("Kettle 1000\n£499\nAdd to basket", k)).price).toBe(499);
  });

  it("belongs to the name or code before it, with no other price between", () => {
    const p = { place: "Rated 4.5 by 120\n#\nAdd to basket" };
    const on = (between: string, more: Partial<PageData> = {}) => read(`Desk Lamp\n${between}Rated 4.6 by 121\n£539\nAdd to basket\n${words}`, p, more);
    expect(reading(on("")).price).toBe(539);
    expect(reading(on("Oak and linen\n")).price).toBe(539);
    expect(on("Was £600\n")).toEqual({ doubt: "none" });
    expect(on("From £1.299 a set\n")).toEqual({ doubt: "none" });
    expect(on(`${"Long words of no meaning. ".repeat(30)}\n`)).toEqual({ doubt: "none" });
    for (const sold of ["Currently out of stock", "Tükendi", "Ausverkauft", "売り切れ"]) expect(on(`${sold}\n`), sold).toEqual({ doubt: "none" });
    // Another product's name between: a heading, or a link to another page.
    expect(on("## Floor Lamp\n")).toEqual({ doubt: "none" });
    expect(on("[Floor Lamp](https://shop.example/p/floor)\n")).toEqual({ doubt: "none" });
    expect(on("Floor Lamp\n", { links: [{ href: "https://shop.example/p/floor", text: "Floor  Lamp", main: true }] })).toEqual({ doubt: "none" });
    expect(reading(on("Reviews\n", { links: [{ href: `${home}#reviews`, text: "Reviews", main: true }] })).price).toBe(539);
    // Another price on the number's own line, or on the name's.
    const was = { place: "Rated 4.5\nWas £600, today #\nAdd to basket" };
    expect(read(`Desk Lamp\nRated 4.5\nWas £600, today £539\nAdd to basket`, was)).toEqual({ doubt: "none" });
    expect(read(`Desk Lamp from £500\nRated 4.6\n£539\nAdd to basket\n${words}`, { place: "Rated 4.5\n#\nAdd to basket" })).toEqual({ doubt: "none" });
    // Lines that say nothing.
    expect(read(`Desk Lamp\n★★★\n£539\n★\n${words}`, { place: "★★★\n#\n★" })).toEqual({ doubt: "none" });
    // A number in the title alone does not say where on the page it is.
    expect(read(`Best of all\nRated 4.6 by 121\n£539\nAdd to basket\n${words}`, p)).toEqual({ doubt: "none" });
    expect(reading(read(`EAN: ${A}\nRated 4.6 by 121\n£539\nAdd to basket\n${words}`, p)).price).toBe(539);
  });

  it("a bare number needs both lines round it", () => {
    expect(read(`Desk Lamp\n£539\nPay later\n${words}`)).toEqual({ doubt: "none" });
    expect(read(`Desk Lamp\n£549\n£499\nAdd to basket\n${words}`)).toEqual({ doubt: "none" });
    expect(read("Desk Lamp\n£539", { place: "\n#\n" })).toEqual({ doubt: "none" });
    expect(read("Desk Lamp\n£1\n£2\n£3", { place: "#\n#\n#" })).toEqual({ doubt: "none" });
  });

  it("with words on its line too, unless they name the product", () => {
    const p = "Desk Lamp\nOur best offer: #\nAdd to basket";
    expect(reading(read(`Desk Lamp\nOur best offer: £539\nAdd to basket`, { place: p })).price).toBe(539);
    for (const t of ["Desk Lamp\nOur best offer: £539\nPay later", "Desk Lamp\nBuy now\nOur best offer: £539\nAdd to basket"]) expect(read(t, { place: p }), t).toEqual({ doubt: "none" });
    expect(read("Our best offer: £539", { place: "\nOur best offer: #\n" }, { title: "Desk Lamp" })).toEqual({ doubt: "none" });
    const named = "Home\nDesk Lamp now #\nBuy";
    expect(reading(read(`Start\nDesk Lamp now £539\nOrder\n${words}`, { place: named })).price).toBe(539);
    expect(read(`Start\nDesk Lamp now £539\nOrder\nEnd\nDesk Lamp now £529\n${words}`, { place: named })).toEqual({ doubt: "two" });
  });

  it("two alike that differ are doubt", () => {
    const other = "Bulb\nOur price: £9\nAdd to basket";
    expect(reading(read(`${other}\nDesk Lamp\nOur price: £539\nAdd to basket`, { place: "Desk Lamp\nOur price: #\nAdd to basket" })).price).toBe(539);
    expect(read(text("£539", "Desk Lamp\n£529\nAdd to basket"))).toEqual({ doubt: "two" });
    expect(read(text("£539", "Desk Lamp\n€539\nAdd to basket"))).toEqual({ doubt: "two" });
    expect(read(text("£539", "Desk Lamp\n£1.299\nAdd to basket"))).toEqual({ doubt: "none" });
    expect(reading(read(text("£539", "Desk Lamp\n£539.00\nAdd to basket"))).price).toBe(539);
  });

  it("prices beside it may move, the others on its line may not", () => {
    const p = "Desk Lamp, was #\nNow # (RRP £600)\nAdd to basket";
    expect(reading(read("Desk Lamp, was £580\nNow £539 (RRP £600)\nAdd to basket", { place: p })).price).toBe(539);
    expect(read("Desk Lamp, was £580\nNow £539 (RRP £650)\nAdd to basket", { place: p })).toEqual({ doubt: "none" });
  });

  it("another currency is doubt; an unclear sign is the watch's only in its own shop", () => {
    expect(read(text("€539"))).toEqual({ doubt: "currency" });
    const dollars = { identity: { ...lamp, currency: "USD" }, last: last(549, "USD") };
    expect(reading(read(text("$539"), dollars)).currency).toBe("USD");
    expect(read(text("$539"), dollars, { url: "https://other.example/p/lamp" })).toEqual({ doubt: "none" });
  });

  it("only where the product's name or code is on the page", () => {
    const strange = { title: "Shop" };
    const p = { place: "Best of all\n#\nAdd to basket" };
    const body = (more: string) => `${more}\nBest of all\n£539\nAdd to basket\n${words}`;
    const named = { identity: { name: "Desk Lamp", gtin: A, mpn: "DL-100X", currency: "GBP" } };
    const on = (more: string, title = "Shop") => read(body(more), { ...p, ...named }, { ...strange, title });
    expect(on("")).toEqual({ doubt: "identity" });
    for (const more of ["The desk-lamp of the year", `EAN: ${A}`, "EAN 2 000000 000015", "Model DL100X", "Model DL-100X."]) expect(on(more), more).toHaveProperty("reading");
    expect(on("", "DESK LAMP™ – Shop")).toEqual({ doubt: "none" }); // of the product, but the place is not
    // Part of a longer word or code, or another product's code.
    for (const more of ["Desk Lamps", "Desk Lamp+", "A lamp for a desk", `9${A}`, "DL-100XL", `Desk Lamp\nEAN: ${B}`]) expect(on(more), more).toEqual({ doubt: "identity" });
    expect(read(body("Desk Lamp"), { ...p, identity: undefined })).toEqual({ doubt: "identity" });
  });

  it("a name without spaces is found within a line", () => {
    expect(read("新品電気ケトルです\n£539\nAdd to basket", { identity: { name: "電気ケトル", currency: "GBP" }, place: "新品電気ケトルです\n#\nAdd to basket" })).toHaveProperty("reading");
  });

  it("a short number is no code", () => {
    expect(read(text("£539").replaceAll("Desk Lamp", "Best of all 100"), { identity: { name: "Kettle", mpn: "100", currency: "GBP" }, place: "Best of all 100\n#\nAdd to basket" })).toEqual({ doubt: "identity" });
  });

  it("is not used where the page states several variants", () => {
    const variants = { "@context": "https://schema.org", "@type": "ProductGroup", name: "Desk Lamp", hasVariant: [A, B].map((gtin13, i) => ({ "@type": "Product", gtin13, name: `Desk Lamp ${i}`, offers: offer(undefined) })) };
    expect(readPrice(page([variants], { whole: text("£539") }), w)).toEqual({ doubt: "none" });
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
  });

  it("only a tag left, with the name intact", () => {
    const w = { home, identity: { ...lamp, sku: "L1" }, last: last(549), place: "Desk Lamp\n#\nAdd to basket" };
    const whole = "Desk Lamp\n£539\nAdd to basket";
    expect(reading(readPrice(page([], { meta: tag("539"), whole, title: "Great lamps" }), w)).price).toBe(539);
    expect(readPrice(page([], { meta: tag("539"), whole: "Bulb", title: "Great lamps" }), w)).toEqual({ doubt: "identity" });
    expect(readPrice(page([], { micro: [{ ...tag("539"), gtin: B }], whole }), w)).toEqual({ doubt: "identity" });
    expect(readPrice(page([], { meta: tag("539"), whole: `${whole}\nEAN: ${B}` }), w)).toEqual({ doubt: "identity" });
    // Another address, where its name is only somewhere on the page.
    expect(readPrice(page([], { url: "https://shop.example/p/floor", meta: tag("539"), whole, title: "Floor Lamp" }), w)).toEqual({ doubt: "identity" });
    expect(reading(readPrice(page([], { url: "https://shop.example/p/lamp-2", meta: tag("539"), whole, title: "Desk Lamp" }), w)).price).toBe(539);
    // What only its address or stated codes tell from its siblings is not told by words.
    expect(readPrice(page([], { meta: tag("539"), whole, title: "Great lamps" }), { ...w, identity: { ...lamp, told: "page" } })).toEqual({ doubt: "identity" });
    // JSON-LD names another product: the tag is that one's.
    expect(readPrice(page([{ "@type": "Product", name: "Bulb" }], { meta: tag("539"), whole }), w)).toEqual({ doubt: "identity" });
  });

  it("an offer without a price, and the page's tag with one", () => {
    const w = { home, identity: lamp, last: last(549) };
    expect(reading(readPrice(page([product(undefined)], { meta: tag("539") }), w))).toEqual({ price: 539, currency: "GBP", stock: "in" });
    expect(reading(readPrice(page([product(undefined)], { micro: [{ ...tag("539"), gtin: A }], meta: tag("539") }), w)).price).toBe(539);
    expect(reading(readPrice(page([product(undefined)], { meta: tag("539"), whole: "Desk Lamp\n£539\nAdd to basket" }), { ...w, place: "Desk Lamp\n#\nAdd to basket" })).price).toBe(539);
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
