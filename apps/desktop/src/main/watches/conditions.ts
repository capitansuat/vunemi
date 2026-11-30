// When a price watch is told: code compares with what was told last, so one number is never told twice and slow drift is.

import type { PriceCondition, PriceReading, Watch } from "./types.js";

const cents = (n: number) => Math.round(n * 100);
// An empty currency is one nobody stated: it stands against none.
const otherCurrency = (a: PriceReading, b: PriceReading) => a.currency !== "" && b.currency !== "" && a.currency !== b.currency;
const isOut = (r: PriceReading) => r.gone === true || r.stock === "out";

/**
 * `met`: the condition holds now, kept as it was where the reading cannot say. `baseline`: nothing is told, but the
 * caller keeps the reading as `lastReported`, which had no price (for "back", no known stock) to compare with.
 * Without `lastReported` it is the first reading, which the card shows.
 */
export function judgePrice(c: PriceCondition, now: PriceReading, w: Pick<Watch, "last" | "lastReported" | "met">): { report: boolean; met: boolean; baseline?: true } {
  const was = w.met ?? false;
  const told = w.lastReported;
  const quiet = { report: false, met: was };

  if (c.when === "back") {
    // `met` is false once it was out, through what could not say; before any known stock it is false too, and says nothing.
    const blind = told !== undefined && !isOut(told) && told.stock === "unknown";
    const baseline = blind ? { baseline: true as const } : {};
    if (isOut(now)) return { report: false, met: false, ...baseline };
    if (now.stock === "unknown") return quiet;
    const wasOut = told !== undefined && w.last !== undefined && (isOut(w.last) || (w.last.stock === "unknown" && w.met === false && !blind));
    return wasOut ? { report: true, met: true } : { report: false, met: true, ...baseline };
  }

  if (isOut(now) || now.price === null || (told && otherCurrency(now, told))) return quiet;
  const price = cents(now.price);
  const toldPrice = told && told.price !== null ? cents(told.price) : undefined;
  let met: boolean;
  let report: boolean;
  if (c.when === "below" || c.when === "above") {
    met = c.when === "below" ? price <= cents(c.target) : price >= cents(c.target);
    report = told !== undefined && met && !was && price !== toldPrice;
  } else {
    met = report = toldPrice !== undefined && (c.when === "change" ? price !== toldPrice : price < toldPrice);
  }
  return told && toldPrice === undefined && !report ? { report, met, baseline: true } : { report, met };
}
