// When a price watch is told: code compares with what was told last, so one number is never told twice and slow drift is.

import type { PriceCondition, PriceReading, Watch } from "./types.js";

const cents = (n: number) => Math.round(n * 100);
// An empty currency is one nobody stated: it stands against none.
const otherCurrency = (a: PriceReading, b: PriceReading) => a.currency !== "" && b.currency !== "" && a.currency !== b.currency;

/** `met`: the condition holds now (kept as it was where the reading cannot say). Without `lastReported` it is the first reading, which the card shows. */
export function judgePrice(c: PriceCondition, now: PriceReading, w: Pick<Watch, "last" | "lastReported" | "met">): { report: boolean; met: boolean } {
  const was = w.met ?? false;
  const told = w.lastReported;

  if (c.when === "back") {
    if (now.gone || now.stock === "out") return { report: false, met: false };
    if (now.stock === "unknown") return { report: false, met: was };
    // Between out and in there may have been one that could not say: then it is `met` that remembers out.
    const wasOut = w.last?.stock === "out" || (w.last?.stock === "unknown" && w.met === false && told !== undefined && told.stock !== "unknown");
    return { report: wasOut, met: true };
  }

  if (now.gone || now.price === null) return { report: false, met: was };
  const price = cents(now.price);
  if (told && otherCurrency(now, told)) return { report: false, met: false };
  const toldPrice = told && told.price !== null ? cents(told.price) : undefined;

  if (c.when === "below" || c.when === "above") {
    const target = cents(c.target);
    const met = c.when === "below" ? price <= target : price >= target;
    return { report: met && !was && told !== undefined && price !== toldPrice, met };
  }

  // Nothing told yet (set up while it had no price): against the last one seen.
  const base = toldPrice ?? (w.last && w.last.price !== null && !otherCurrency(now, w.last) ? cents(w.last.price) : undefined);
  const report = told !== undefined && base !== undefined && (c.when === "change" ? price !== base : price < base);
  return { report, met: report };
}
