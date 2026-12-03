import { describe, expect, it } from "vitest";
import { findPrices, parsePrice } from "../../../src/main/watches/money.js";

const doubts = (...texts: string[]) => { for (const t of texts) expect(parsePrice(t), t).toBe("doubt"); };
const ok = (amount: number, currency: string) => ({ amount, currency });

describe("parsePrice", () => {
  it("reads prices as shops write them", () => {
    expect(parsePrice("£1,299.00")).toEqual(ok(1299, "GBP"));
    expect(parsePrice("1.299,00 TL")).toEqual(ok(1299, "TRY"));
    expect(parsePrice("₺1.299,90")).toEqual(ok(1299.9, "TRY"));
    expect(parsePrice("1 299 €")).toEqual(ok(1299, "EUR"));
    expect(parsePrice("1 299,50 €")).toEqual(ok(1299.5, "EUR"));
    expect(parsePrice("€ 55")).toEqual(ok(55, "EUR"));
    expect(parsePrice("R$ 1.299,00")).toEqual(ok(1299, "BRL"));
    expect(parsePrice("₩129,000")).toEqual(ok(129000, "KRW"));
    expect(parsePrice("12 990 ₽")).toEqual(ok(12990, "RUB"));
  });

  it("asks the watch's currency for an ambiguous sign or a bare number", () => {
    expect(parsePrice("¥12,800", { currency: "JPY" })).toEqual(ok(12800, "JPY"));
    expect(parsePrice("¥12,800")).toBe("doubt");
    expect(parsePrice("¥12,800", { currency: "GBP" })).toBe("doubt");
    expect(parsePrice("$1,299.00", { currency: "USD" })).toEqual(ok(1299, "USD"));
    expect(parsePrice("$1,299.00")).toBe("doubt");
    expect(parsePrice("249.99", { currency: "GBP" })).toEqual(ok(249.99, "GBP"));
    expect(parsePrice("249.99")).toBe("doubt");
    expect(parsePrice("kr 49,90")).toBe("doubt");
    expect(parsePrice("kr 49,90", { currency: "SEK" })).toEqual(ok(49.9, "SEK"));
    expect(parsePrice("299 kr.", { currency: "NOK" })).toEqual(ok(299, "NOK"));
    expect(parsePrice("49,-", { currency: "NOK" })).toEqual(ok(49, "NOK"));
  });

  it("returns the currency the text states, even when it differs from the watch's", () => {
    expect(parsePrice("£299.99", { currency: "EUR" })).toEqual(ok(299.99, "GBP"));
    expect(parsePrice("US$ 5.00", { currency: "GBP" })).toEqual(ok(5, "USD"));
    expect(parsePrice("$5.00", { currency: "GBP" })).toBe("doubt");
    expect(parsePrice("¥12,800 CNY")).toEqual(ok(12800, "CNY"));
    expect(parsePrice("£299 (€340)")).toBe("doubt");
  });

  it("knows the common currencies by sign or code", () => {
    expect(parsePrice("CHF 1'299.50")).toEqual(ok(1299.5, "CHF"));
    expect(parsePrice("CHF 49.–")).toEqual(ok(49, "CHF"));
    expect(parsePrice("1’299.–  CHF")).toEqual(ok(1299, "CHF"));
    expect(parsePrice("49,90 zł")).toEqual(ok(49.9, "PLN"));
    expect(parsePrice("1 299,00 SEK")).toEqual(ok(1299, "SEK"));
    expect(parsePrice("DKK 1.299,00")).toEqual(ok(1299, "DKK"));
    expect(parsePrice("CA$ 1,299.00")).toEqual(ok(1299, "CAD"));
    expect(parsePrice("A$ 99.95")).toEqual(ok(99.95, "AUD"));
    expect(parsePrice("₹1,29,999")).toEqual(ok(129999, "INR"));
    expect(parsePrice("Rs. 499")).toEqual(ok(499, "INR"));
    expect(parsePrice("99 元")).toEqual(ok(99, "CNY"));
    expect(parsePrice("12,800 円")).toEqual(ok(12800, "JPY"));
    expect(parsePrice("12.990 руб.")).toEqual(ok(12990, "RUB"));
    expect(parsePrice("EUR 55,00")).toEqual(ok(55, "EUR"));
    expect(parsePrice("1299 TRY")).toEqual(ok(1299, "TRY"));
    expect(parsePrice("1.299 TL")).toEqual(ok(1299, "TRY"));
  });

  it("copes with thin and narrow spaces, trailing ,- and .–", () => {
    expect(parsePrice("1 299,50 €")).toEqual(ok(1299.5, "EUR"));
    expect(parsePrice("1 299 €")).toEqual(ok(1299, "EUR"));
    expect(parsePrice("49,- €")).toEqual(ok(49, "EUR"));
    expect(parsePrice("1.299,– €")).toEqual(ok(1299, "EUR"));
    expect(parsePrice("49.–", { currency: "CHF" })).toEqual(ok(49, "CHF"));
  });

  it("lets opts.decimal settle the separators", () => {
    expect(parsePrice("1.299 €")).toBe("doubt");
    expect(parsePrice("1.299 €", { decimal: "," })).toEqual(ok(1299, "EUR"));
    expect(parsePrice("1,299 €", { decimal: "." })).toEqual(ok(1299, "EUR"));
    expect(parsePrice("1,299.00 TL", { decimal: "." })).toEqual(ok(1299, "TRY"));
    expect(parsePrice("12,50 €", { decimal: "." })).toBe("doubt");
  });

  it("uses a currency's convention only where it settles the number", () => {
    expect(parsePrice("1.299 USD")).toBe("doubt");
    expect(parsePrice("$1.299", { currency: "USD" })).toBe("doubt");
    expect(parsePrice("£1.299")).toBe("doubt");
    expect(parsePrice("1,299 TL")).toBe("doubt");
    expect(parsePrice("1,299.00 TL")).toBe("doubt");
    expect(parsePrice("£12,50")).toBe("doubt");
    expect(parsePrice("1.299 €", { currency: "EUR" })).toBe("doubt");
    expect(parsePrice("1.299,00 €")).toEqual(ok(1299, "EUR"));
    expect(parsePrice("1,299.00 €")).toEqual(ok(1299, "EUR"));
    expect(parsePrice("12,50 €")).toEqual(ok(12.5, "EUR"));
    expect(parsePrice("1.299.000 TL")).toEqual(ok(1299000, "TRY"));
    expect(parsePrice("1,29.00 €")).toBe("doubt");
    expect(parsePrice("1 29 €")).toBe("doubt");
    expect(parsePrice("£.99")).toBe("doubt");
  });

  it("doubts what is not plainly one price", () => {
    expect(parsePrice("12 x 49,90 TL")).toBe("doubt");
    expect(parsePrice("12x £49.99")).toBe("doubt");
    expect(parsePrice("x 12 £49.99")).toBe("doubt");
    expect(parsePrice("£49.99/month")).toBe("doubt");
    expect(parsePrice("£49.99 per month")).toBe("doubt");
    expect(parsePrice("99 TL/ay")).toBe("doubt");
    expect(parsePrice("ayda 99 TL")).toBe("doubt");
    expect(parsePrice("12 taksit 99 TL")).toBe("doubt");
    expect(parsePrice("£349.99 £299.99")).toBe("doubt");
    expect(parsePrice("£10 - £20")).toBe("doubt");
    expect(parsePrice("£10-20")).toBe("doubt");
    expect(parsePrice("from £299")).toBe("doubt");
    expect(parsePrice("ab 29,90 €")).toBe("doubt");
    expect(parsePrice("99 TL'den başlayan")).toBe("doubt");
    expect(parsePrice("100元起")).toBe("doubt");
    expect(parsePrice("£0.00")).toBe("doubt");
    expect(parsePrice("Sony WH-1000XM5 £299")).toBe("doubt");
    expect(parsePrice("max 5 £299")).toBe("doubt");
  });

  it("says nothing for text without a price", () => {
    expect(parsePrice("sold out")).toBeNull();
    expect(parsePrice("")).toBeNull();
    expect(parsePrice("   ")).toBeNull();
    expect(parsePrice("Free", { currency: "GBP" })).toBeNull();
    expect(parsePrice(undefined as unknown as string)).toBeNull();
  });

  it("does not take a percentage for a price", () => {
    expect(parsePrice("20% off")).toBeNull();
    expect(parsePrice("%20 indirim", { currency: "TRY" })).toBeNull();
    expect(parsePrice("20% off", { currency: "GBP" })).toBeNull();
    expect(parsePrice("£299.99 (20% off)")).toBe("doubt");
    expect(parsePrice("-20% £299.99")).toBe("doubt");
  });

  it("doubts a negative number", () => {
    doubts("-£5.00", "£-5.00", "−5,00 €");
    expect(parsePrice("-12.50", { currency: "GBP" })).toBe("doubt");
  });

  it("gives null for absurdly long digit strings and long input", () => {
    expect(parsePrice("£12345678901234")).toBeNull();
    expect(parsePrice("2000000000015", { currency: "GBP" })).toBeNull();
    expect(parsePrice("£99999999999")).toBeNull();
    expect(parsePrice("£" + "9".repeat(5000))).toBeNull();
    expect(parsePrice("£299 ".repeat(100))).toBeNull();
  });

  it("stays fast on hostile input", () => {
    const hostile = ["9 ".repeat(99), "1,".repeat(99), "1.".repeat(99), "£".repeat(199), "% ".repeat(99), "9".repeat(199) + "x", "9 -".repeat(66)];
    const started = Date.now();
    for (const text of hostile) parsePrice(text, { currency: "GBP" });
    expect(Date.now() - started).toBeLessThan(200);
  });
});

const GBP = { currency: "GBP" };

describe("parsePrice: a cell, not a sentence", () => {
  it("never merges a number before the price into a thousands group", () => {
    doubts("Sony XM5 299 TL", "iPhone 15 799 €", "Only 3 299 TL", "Size 4 299 TL", "Pack of 2 299 €", "Sony XM5 299 GBP", "Fiyat 1 299 TL");
    expect(parsePrice("15 799 €")).toEqual(ok(15799, "EUR"));
    expect(parsePrice("Price: 1 299 €")).toEqual(ok(1299, "EUR"));
  });

  it("never merges a footnote or raised digit into the number", () => {
    doubts("£299¹", "£299⁹⁹", "299₂ €", "£299②", "£299½");
  });

  it("doubts a number with a role: old price, saving, delivery, deposit", () => {
    doubts("was £349", "Save £50", "£50 off", "+ £4.99 delivery", "+£4.99", "Kargo 29,90 TL", "Versand 4,99 €", "Deposit £50", "RRP £349", "statt 1.499,00 €", "Önceki fiyat 1.499 TL");
  });

  it("doubts a price per unit or period", () => {
    doubts("£299 per week", "£12.99/wk", "£99/yr", "£299 pcm", "£2.50 / kg", "£2.50 per litre", "£99 per user", "299 TL/adet", "299 € / Jahr", "299 € pro Stück", "2,99 € le kg", "1 299 ₽ в месяц");
  });

  it("doubts an open-ended price", () => {
    doubts("299円〜", "299円~", "£299+", "£299 and up", "Min £299");
  });

  it("does not take a bare number with words for a price", () => {
    doubts("Only 3 left", "299 in stock", "Item 12345", "Rated 4.5");
    expect(parsePrice("Only 3 left", GBP)).toBe("doubt");
    expect(parsePrice("299 in stock", GBP)).toBe("doubt");
    expect(parsePrice("Item 12345", GBP)).toBe("doubt");
    expect(parsePrice("Rated 4.5", GBP)).toBe("doubt");
  });

  it("doubts several numbers even when one is negative; a lone negative stays null", () => {
    doubts("Angebot 12.05.2024 1.299,00 €", "£299 (-£50)", "£299 -£50", "-£50 £299");
    doubts("-£50");
  });

  it("still reads an ordinary cell in every UI language", () => {
    expect(parsePrice("Price: £299.00")).toEqual(ok(299, "GBP"));
    expect(parsePrice("Now £299.00")).toEqual(ok(299, "GBP"));
    expect(parsePrice("£299.00 inc. VAT")).toEqual(ok(299, "GBP"));
    expect(parsePrice("Preis: 1.299,00 €")).toEqual(ok(1299, "EUR"));
    expect(parsePrice("1.299,00 € inkl. MwSt.")).toEqual(ok(1299, "EUR"));
    expect(parsePrice("Prix : 299,00 €")).toEqual(ok(299, "EUR"));
    expect(parsePrice("299,00 € TTC")).toEqual(ok(299, "EUR"));
    expect(parsePrice("Precio: 299,00 € IVA incluido")).toEqual(ok(299, "EUR"));
    expect(parsePrice("Prezzo: 299,00 € IVA inclusa")).toEqual(ok(299, "EUR"));
    expect(parsePrice("Preço: R$ 1.299,00")).toEqual(ok(1299, "BRL"));
    expect(parsePrice("Fiyat: 1.299,00 TL")).toEqual(ok(1299, "TRY"));
    expect(parsePrice("1.299,00 TL (KDV dahil)")).toEqual(ok(1299, "TRY"));
    expect(parsePrice("Цена: 12 990 ₽")).toEqual(ok(12990, "RUB"));
    expect(parsePrice("12 990 ₽ с НДС")).toEqual(ok(12990, "RUB"));
    expect(parsePrice("価格：12,800円（税込）")).toEqual(ok(12800, "JPY"));
    expect(parsePrice("12,800円（税込）")).toEqual(ok(12800, "JPY"));
    expect(parsePrice("가격: ₩129,000")).toEqual(ok(129000, "KRW"));
    expect(parsePrice("价格：¥99.00", { currency: "CNY" })).toEqual(ok(99, "CNY"));
    expect(parsePrice("现价 99 元 含税")).toEqual(ok(99, "CNY"));
    expect(parsePrice("£299.-")).toEqual(ok(299, "GBP"));
    expect(parsePrice("299,- €")).toEqual(ok(299, "EUR"));
  });
});

describe("parsePrice: words before and after the number", () => {
  it("takes only a label before the number", () => {
    doubts("с 299 ₽", "с 50 ₽", "VAT £50", "KDV 50 TL", "Toplam KDV 50 TL", "MwSt. 50 €", "TVA 50 €", "НДС 50 ₽", "Tax £5", "税 500円", "부가세 500원", "Included VAT £50", "Incl. £5 VAT", "included £50", "dahil 50 TL");
  });

  it("takes tax words after the number only as an inclusion phrase", () => {
    doubts("£50 VAT", "50 TL KDV", "50 € MwSt.", "£50 included", "£50 inc.", "299 ₽ с");
    expect(parsePrice("299 ₽ с НДС")).toEqual(ok(299, "RUB"));
    expect(parsePrice("£299 inc. VAT")).toEqual(ok(299, "GBP"));
    expect(parsePrice("£299 VAT included")).toEqual(ok(299, "GBP"));
    expect(parsePrice("299 € TTC")).toEqual(ok(299, "EUR"));
    expect(parsePrice("299 € toutes taxes comprises")).toEqual(ok(299, "EUR"));
    expect(parsePrice("1.299,00 TL (KDV dahil)")).toEqual(ok(1299, "TRY"));
    expect(parsePrice("12,800円（税込）")).toEqual(ok(12800, "JPY"));
    expect(parsePrice("129,000원 부가세 포함")).toEqual(ok(129000, "KRW"));
  });
});

describe("findPrices", () => {
  const texts = (s: string, o?: Parameters<typeof findPrices>[1]) => findPrices(s, o).map((x) => s.slice(x.start, x.end));

  it("lists the price-shaped spans of running text", () => {
    const s = "Was £349 now £299. Delivery 4,99 € extra, or 1.299,00 TL in Turkey.";
    expect(findPrices(s)).toEqual([
      { start: 4, end: 8, price: ok(349, "GBP") },
      { start: 13, end: 17, price: ok(299, "GBP") },
      { start: 28, end: 34, price: ok(4.99, "EUR") },
      { start: 45, end: 56, price: ok(1299, "TRY") },
    ]);
    expect(texts(s)).toEqual(["£349", "£299", "4,99 €", "1.299,00 TL"]);
  });

  it("leaves out numbers without a currency mark", () => {
    expect(findPrices("Only 3 left, item 12345, 20% off")).toEqual([]);
  });

  it("gives each mark to the number it belongs to", () => {
    expect(texts("299 £349 and 12 £349")).toEqual(["£349", "£349"]);
    expect(findPrices("£349 €299").map((x) => x.price)).toEqual([ok(349, "GBP"), ok(299, "EUR")]);
  });

  it("calls a risky span doubt, never a number", () => {
    const prices = (s: string, o?: Parameters<typeof findPrices>[1]) => findPrices(s, o).map((x) => x.price);
    expect(prices("Sony XM5 299 GBP")).toEqual(["doubt"]);
    expect(prices("iPhone 15 799 €")).toEqual(["doubt"]);
    expect(prices("£299¹ today")).toEqual(["doubt"]);
    expect(prices("£299 TL")).toEqual(["doubt"]);
    expect(prices("£299 GBP")).toEqual([ok(299, "GBP")]);
    // Two numbers a space apart between two marks are not one grouped number.
    expect(prices("£299 349 £")).toEqual(["doubt"]);
    expect(prices("€1 299 €")).toEqual(["doubt"]);
    expect(prices("€ 1 299")).toEqual([ok(1299, "EUR")]);
    expect(prices("1 299 €")).toEqual([ok(1299, "EUR")]);
    expect(prices("12£299")).toEqual(["doubt", "doubt"]);
    expect(prices("£299£349")).toEqual(["doubt", "doubt"]);
    expect(prices("299 € 349 €")).toEqual(["doubt", "doubt"]);
    expect(prices("299 £ 349")).toEqual(["doubt", "doubt"]);
    expect(prices("£299 per week")).toEqual([ok(299, "GBP")]);
    expect(prices("£12.99/wk")).toEqual(["doubt"]);
    expect(prices("£299+")).toEqual(["doubt"]);
    expect(prices("£10 - £20")).toEqual(["doubt", "doubt"]);
    expect(prices("12 x £49.99")).toEqual(["doubt"]);
    expect(prices("+ £4.99")).toEqual(["doubt"]);
    expect(prices("£299 (-£50)")).toEqual([ok(299, "GBP"), "doubt"]);
    expect(prices("1.299 USD")).toEqual(["doubt"]);
    expect(prices("$5", GBP)).toEqual(["doubt"]);
    expect(prices("$5", { currency: "USD" })).toEqual([ok(5, "USD")]);
    expect(prices("Angebot 12.05.2024 1.299,00 €")).toEqual(["doubt"]);
  });

  it("is safe on hostile and huge input", () => {
    const started = Date.now();
    findPrices("£1 ".repeat(5000));
    findPrices("9 ".repeat(9000));
    findPrices("£".repeat(30000));
    expect(findPrices(undefined as unknown as string)).toEqual([]);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe("struck-out text", () => {
  it("is no part of a number, and a single ~ is still about", () => {
    expect(findPrices("~~£499.00~~ £349.00").map((s) => s.price)).toEqual([{ amount: 499, currency: "GBP" }, { amount: 349, currency: "GBP" }]);
    expect(findPrices("~~499,00 €~~ 349,00 €").map((s) => s.price)).toEqual([{ amount: 499, currency: "EUR" }, { amount: 349, currency: "EUR" }]);
    for (const s of ["¥349~~499", "~~£499.00", "£349~~\n~~£299"]) expect(findPrices(s, { currency: "JPY" }).map((x) => x.price), s).toEqual(findPrices(s.replace(/~~/g, "~"), { currency: "JPY" }).map((x) => x.price));
    expect(findPrices("¥349~~499", { currency: "JPY" })[0]?.price).toBe("doubt");
    expect(findPrices("~£349").map((s) => s.price)).toEqual(["doubt"]);
  });
});
