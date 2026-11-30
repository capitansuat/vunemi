import { describe, expect, it } from "vitest";
import { parsePrice } from "../../../src/main/watches/money.js";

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

  it("does not take a model name or a wide max for an instalment", () => {
    expect(parsePrice("Maximum £299")).toEqual(ok(299, "GBP"));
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
    expect(parsePrice("£299.99 (20% off)")).toEqual(ok(299.99, "GBP"));
    expect(parsePrice("-20% £299.99")).toEqual(ok(299.99, "GBP"));
  });

  it("gives null for a negative number", () => {
    expect(parsePrice("-£5.00")).toBeNull();
    expect(parsePrice("£-5.00")).toBeNull();
    expect(parsePrice("−5,00 €")).toBeNull();
    expect(parsePrice("-12.50", { currency: "GBP" })).toBeNull();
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
