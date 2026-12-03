import { describe, expect, it } from "vitest";
import { judgePrice } from "../../../src/main/watches/conditions.js";
import type { PriceCondition, PriceReading, Watch } from "../../../src/main/watches/types.js";

type State = Pick<Watch, "last" | "lastReported" | "met">;
const at = (price: number | null, more: Partial<PriceReading> = {}): PriceReading => ({ price, currency: "GBP", stock: "in", ...more });
const sold = (price: number | null = null) => at(price, { stock: "out" });

/** Set up with the first reading, then one check after another: which of them were told. */
function told(c: PriceCondition, first: PriceReading, ...then: PriceReading[]): boolean[] {
  let w: State = {};
  const start = judgePrice(c, first, w);
  expect(start.report).toBe(false);
  w = { last: first, lastReported: first, met: start.met };
  return then.map((now) => {
    const r = judgePrice(c, now, w);
    w = { last: now, lastReported: r.report || r.baseline ? now : w.lastReported, met: r.met };
    return r.report;
  });
}

describe("below", () => {
  const below: PriceCondition = { when: "below", target: 500 };
  it("is told when it is met, and again after it stopped", () => {
    expect(told(below, at(549), at(499), at(480))).toEqual([true, false]);
    expect(told(below, at(549), at(499), at(480), at(520), at(490))).toEqual([true, false, false, true]);
  });
  it("is met at the target itself", () => {
    expect(told(below, at(549), at(500))).toEqual([true]);
    expect(told(below, at(549), at(500.01), at(499.999_999_9))).toEqual([false, true]);
    expect(judgePrice({ when: "below", target: 0.3 }, at(0.1 + 0.2), { last: at(1), lastReported: at(1), met: false })).toEqual({ report: true, met: true });
  });
  it("already met at set-up is not told until it stops and holds again", () => {
    expect(judgePrice(below, at(480), {})).toEqual({ report: false, met: true });
    expect(told(below, at(480), at(470), at(520), at(490))).toEqual([false, false, true]);
  });
  it("never tells the same number twice", () => {
    expect(told(below, at(549), at(499), at(520), at(499), at(520), at(498))).toEqual([true, false, false, false, true]);
    expect(told(below, at(480), at(520), at(480))).toEqual([false, false]);
    // Told, away, back at the same number, then lower without having been away: still the same condition holding.
    expect(told(below, at(549), at(499), at(520), at(499), at(480))).toEqual([true, false, false, false]);
  });
  it("an hour without a price changes nothing", () => {
    expect(told(below, at(549), sold(), at(499), sold(), at(490), at(null, { stock: "unknown" }), at(485))).toEqual([false, true, false, false, false, false]);
    expect(judgePrice(below, sold(), { last: at(499), lastReported: at(499), met: true })).toEqual({ report: false, met: true });
    expect(judgePrice(below, at(null), { last: at(549), lastReported: at(549), met: false })).toEqual({ report: false, met: false });
  });
  it("set up without a price, the first one that meets it is told", () => {
    expect(told(below, sold(), at(499))).toEqual([true]);
    expect(told(below, at(null, { currency: "" }), at(499))).toEqual([true]);
  });
  it("another currency is not compared", () => {
    expect(judgePrice(below, at(400, { currency: "EUR" }), { last: at(549), lastReported: at(549), met: true })).toEqual({ report: false, met: true });
    // Nor does it make the next one in the watch's currency news.
    expect(told(below, at(549), at(499), at(480, { currency: "EUR" }), at(495), at(520), at(494))).toEqual([true, false, false, false, true]);
  });
  it("out of stock meets nothing, whatever price stands there", () => {
    expect(told(below, at(549), sold(499), at(498))).toEqual([false, true]);
    expect(told(below, at(549), at(499), sold(600), at(490))).toEqual([true, false, false]);
    expect(judgePrice(below, sold(499), { last: at(549), lastReported: at(549), met: false })).toEqual({ report: false, met: false });
  });
  it("a product that is gone meets nothing", () => {
    expect(told(below, at(549), at(400, { gone: true }), at(499))).toEqual([false, true]);
  });
});

describe("above", () => {
  it("is the same the other way", () => {
    const above: PriceCondition = { when: "above", target: 500 };
    expect(told(above, at(450), at(499.99), at(500), at(600), at(400), at(501))).toEqual([false, true, false, false, true]);
    expect(told(above, at(450), sold(), at(510), sold(), at(520))).toEqual([false, true, false, false]);
    expect(judgePrice(above, at(900, { currency: "TRY" }), { last: at(450), lastReported: at(450), met: false })).toEqual({ report: false, met: false });
  });
});

describe("change and drop", () => {
  const change: PriceCondition = { when: "change" };
  const drop: PriceCondition = { when: "drop" };
  it("change tells another number, either way", () => {
    expect(told(change, at(549), at(549))).toEqual([false]);
    expect(told(change, at(549), at(550), at(550), at(549))).toEqual([true, false, true]);
    expect(told(change, at(0.3), at(0.1 + 0.2))).toEqual([false]);
  });
  it("drop tells each lower one, against the last told", () => {
    expect(told(drop, at(100), at(99), at(98))).toEqual([true, true]);
    expect(told(drop, at(100), at(120), at(110), at(100), at(99))).toEqual([false, false, false, true]);
    expect(told(drop, at(100), at(99), at(100), at(99))).toEqual([true, false, false]);
  });
  it("neither tells a price while it is out of stock", () => {
    expect(told(change, at(549), sold(499), at(549))).toEqual([false, false]);
    expect(told(drop, at(549), sold(499), at(499))).toEqual([false, true]);
  });
  it("neither tells stock, a missing price, another currency or a gone product", () => {
    for (const c of [change, drop]) {
      expect(told(c, at(549), sold(549), at(549), sold(), at(549))).toEqual([false, false, false, false]);
      expect(told(c, at(549), at(400, { currency: "EUR" }), at(400, { gone: true }))).toEqual([false, false]);
      expect(judgePrice(c, at(400), {})).toEqual({ report: false, met: false });
    }
  });
  it("set up without a price, the first one seen is where it starts", () => {
    expect(told(change, sold(), at(549), at(549), at(540))).toEqual([false, false, true]);
    expect(told(drop, sold(), at(549), at(560), at(540))).toEqual([false, false, true]);
    expect(told(change, sold(), at(549), sold(), at(540))).toEqual([false, false, true]);
    expect(told(drop, sold(), at(100), at(120), at(110))).toEqual([false, false, false]);
    expect(judgePrice(change, at(549), { last: sold(), lastReported: sold(), met: false })).toEqual({ report: false, met: false, baseline: true });
    expect(judgePrice(change, sold(549), { last: sold(), lastReported: sold(), met: false })).toEqual({ report: false, met: false });
  });
});

describe("back", () => {
  const back: PriceCondition = { when: "back" };
  const unknown = at(549, { stock: "unknown" });
  it("tells each return, whatever the price", () => {
    expect(told(back, sold(549), at(549), at(549), sold(549), at(549))).toEqual([true, false, false, true]);
    expect(told(back, sold(), at(null))).toEqual([true]);
    expect(told(back, sold(), at(549, { currency: "EUR" }))).toEqual([true]);
  });
  it("is nothing new where it was not known to be out", () => {
    expect(told(back, unknown, at(549))).toEqual([false]);
    expect(told(back, at(549), unknown, at(549))).toEqual([false, false]);
    expect(judgePrice(back, at(549), {})).toEqual({ report: false, met: true });
    expect(judgePrice(back, at(549), { last: unknown, lastReported: unknown, met: false })).toEqual({ report: false, met: true, baseline: true });
  });
  it("is told also when what came between could not say", () => {
    expect(told(back, sold(), unknown, at(549))).toEqual([false, true]);
    expect(told(back, at(549), sold(), unknown, at(549))).toEqual([false, false, true]);
    expect(told(back, unknown, sold(), unknown, unknown, at(549))).toEqual([false, false, false, true]);
    expect(told(back, unknown, at(null, { stock: "unknown", gone: true }), at(549))).toEqual([false, true]);
    expect(told(back, unknown, at(null, { stock: "unknown", gone: true }), unknown, at(549))).toEqual([false, false, true]);
    expect(told(back, unknown, at(549), unknown, at(549))).toEqual([false, false, false]);
  });
  it("gone is out, and not back", () => {
    expect(judgePrice(back, at(null, { gone: true }), { last: sold(), lastReported: sold(), met: false })).toEqual({ report: false, met: false });
    expect(told(back, at(549), at(null, { gone: true, stock: "out" }), at(549))).toEqual([false, true]);
  });
});

describe("any history", () => {
  /** What should be told, worked out from the whole history by itself. */
  function oracle(c: PriceCondition, history: PriceReading[]): boolean[] {
    if (c.when === "back") {
      let known: "in" | "out" | undefined;
      return history.map((r) => {
        const now = r.gone || r.stock === "out" ? "out" : r.stock === "in" ? "in" : undefined;
        const tell = known === "out" && now === "in";
        known = now ?? known;
        return tell;
      }).slice(1);
    }
    const holds = (p: number) => (c.when === "below" ? p <= c.target : c.when === "above" ? p >= c.target : false);
    const first = history[0] as PriceReading;
    let price = first.price;
    let currency = first.currency;
    let holding = first.price !== null && !first.gone && first.stock !== "out" && holds(first.price);
    return history.slice(1).map((r) => {
      if (r.price === null || r.gone || r.stock === "out" || (currency !== "" && r.currency !== currency)) return false;
      let tell = false;
      if (c.when === "change") tell = price !== null && r.price !== price;
      else if (c.when === "drop") tell = price !== null && r.price < price;
      else { tell = holds(r.price) && !holding && r.price !== price; holding = holds(r.price); }
      if (tell || price === null) { price = r.price; currency = r.currency; }
      return tell;
    });
  }

  it.each<PriceCondition>([{ when: "below", target: 500 }, { when: "above", target: 500 }, { when: "change" }, { when: "drop" }, { when: "back" }])("is told as it should be: $when", (c) => {
    let seed = 20261130;
    const random = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
    let all = 0;
    for (let i = 0; i < 3_000; i++) {
      const history = Array.from({ length: 2 + random(9) }, (): PriceReading => {
        const stock = (["in", "in", "in", "out", "unknown"] as const)[random(5)] as PriceReading["stock"];
        if (random(12) === 0) return at(null, { stock, gone: true });
        if (random(5) === 0) return at(null, { stock, currency: random(3) === 0 ? "" : "GBP" });
        return at([480, 499, 500, 500.01, 520, 549][random(6)] as number, { stock, currency: random(8) === 0 ? "EUR" : "GBP" });
      });
      const [start, ...then] = history as [PriceReading, ...PriceReading[]];
      const got = told(c, start, ...then);
      if (JSON.stringify(got) !== JSON.stringify(oracle(c, history))) expect({ history, told: got }).toEqual({ history, told: oracle(c, history) });
      all += got.filter(Boolean).length;
    }
    expect(all).toBeGreaterThan(300); // the histories do hold something to tell
  });
});
