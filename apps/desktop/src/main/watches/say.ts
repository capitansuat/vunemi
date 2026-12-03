// What a watch says to the user, in their language. Text from a page or a message is shown as plain text, cut short.

import { has, localeInfo, t, type MessageKey } from "@vunemi/i18n";
import { cleanText } from "./list.js";
import type { PriceCondition, PriceReading, Watch, WatchEvent } from "./types.js";

const MAX_SHOWN = 300; // characters of a page's text in one event
const MAX_PIECES = 5;

/** One line of plain text: no control, bidi or invisible characters. */
export function shown(s: string, max = MAX_SHOWN): string {
  const all = [...cleanText(s).replace(/\p{C}/gu, "").trim()];
  return all.length > max ? all.slice(0, max - 1).join("").trimEnd() + "…" : all.join("");
}

/** The first few, a line each, together no longer than one event may show; "+N" for the rest. */
export function pieces(all: string[]): string {
  const some = all.map((s) => shown(s)).filter(Boolean);
  const first = some.slice(0, MAX_PIECES);
  if (first.length === 0) return "";
  const lines = first.map((s) => shown(s, Math.floor((MAX_SHOWN - first.length + 1) / first.length)));
  return [...lines, ...(some.length > first.length ? [`+${some.length - first.length}`] : [])].join("\n");
}

export function priceText(price: number, currency: string): string {
  const tag = localeInfo().tag;
  try {
    return new Intl.NumberFormat(tag, { style: "currency", currency }).format(price);
  } catch {
    return `${new Intl.NumberFormat(tag, { maximumFractionDigits: 2 }).format(price)} ${shown(currency, 10)}`.trim();
  }
}

/** "£349.00 · in stock" */
export function readingText(r: PriceReading): string {
  const stock = r.discontinued ? t("watches.now.discontinued") : r.gone ? t("watches.now.gone") : r.stock === "in" ? t("watches.now.in") : r.stock === "out" ? t("watches.now.out") : "";
  return [r.price === null ? "" : priceText(r.price, r.currency), stock].filter(Boolean).join(" · ");
}

/** Why a check did not come to a reading (`Watch.unreadable`), as a sentence. */
export function unreadText(reason: string): string {
  const key = `watches.unread.${reason}`;
  return t(has(key) ? key : "watches.unread.failed");
}

/** Where a watch's reports lead: its page; mail has none. */
export const addressOf = (w: Pick<Watch, "spec">): string => (w.spec.kind === "mail" ? "" : w.spec.url);

/** The report of a price that meets its condition. */
export function priceEvent(w: Watch, c: PriceCondition, now: PriceReading, at: number): WatchEvent {
  const was = w.lastReported ? readingText(w.lastReported) : "";
  const price = (r: PriceReading | undefined) => (r && r.price !== null ? priceText(r.price, r.currency || now.currency) : "");
  let text: string;
  if (c.when === "back") text = now.price === null ? t("watches.event.backBare") : t("watches.event.back", { now: price(now) });
  else if (c.when === "below" || c.when === "above") text = t(`watches.event.${c.when}` satisfies MessageKey, { now: price(now), target: priceText(c.target, now.currency) });
  else text = t(`watches.event.${c.when}` satisfies MessageKey, { was: price(w.lastReported), now: price(now) });
  return { at, kind: "report", text, ...(was && { was }), now: readingText(now), url: addressOf(w) };
}
