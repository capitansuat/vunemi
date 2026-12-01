// The first reading of a watch that is being set up. It has to work before the user is asked anything; what it found is on the card.

import { t } from "@vunemi/i18n";
import type { WatchDeps } from "./check.js";
import { seenWith, titlesOf } from "./check-page.js";
import { judgePrice } from "./conditions.js";
import { items } from "./list.js";
import { checkMail } from "./mail.js";
import { findPrices } from "./money.js";
import { placeOf, readPrice } from "./price.js";
import { mainOffer, type Offer, type PageData } from "./product.js";
import { mainText } from "./reading.js";
import { priceText, readingText, shown, unreadText } from "./say.js";
import { calibrate } from "./text.js";
import type { Identity, Watch, WatchSpec } from "./types.js";

/** `now`: the value it has. `lines`: what the set-up card says of it. `patch`: what the watch is to be made with. */
export type FirstReading = { ok: true; now: string; patch: Partial<Watch>; lines: string[] } | { ok: false; reason: string };

const AGAIN_MS = 60_000;
const MAX_VARIANTS = 10;
const MAX_TITLES = 3;
const NAME = 120; // characters of a name shown

const refuse = (reason: string): FirstReading => ({ ok: false, reason });
/** One whole address and nothing else. */
const ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

export async function firstReading(d: WatchDeps, spec: WatchSpec, signal: AbortSignal): Promise<FirstReading> {
  if (spec.kind === "mail") return firstMail(d, spec, signal);
  const r = await d.reader.read(spec.url, signal);
  if (signal.aborted) return refuse(unreadText("load"));
  if ("unread" in r) return refuse(unreadText(r.unread));
  if (spec.kind === "price") return firstPrice(r.page, spec);
  if (spec.kind === "list") return firstList(r.page, spec);
  await (d.wait ?? waited)(AGAIN_MS, signal);
  if (signal.aborted) return refuse(unreadText("load"));
  const again = await d.reader.read(r.page.url, signal);
  if (signal.aborted) return refuse(unreadText("load"));
  if ("unread" in again) return refuse(unreadText(again.unread));
  let learnt: ReturnType<typeof calibrate>;
  // It says why not, in the user's language.
  try { learnt = calibrate(mainText(r.page), mainText(again.page)); } catch (error) { return refuse((error as Error).message); }
  const now = t("watches.now.text", { count: learnt.lines.length });
  return { ok: true, now, patch: { spec: { ...spec, url: r.page.url }, lines: learnt.lines, noise: learnt.noise }, lines: [t("watches.card.now", { now })] };
}

function waited(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
    if (signal.aborted) done();
  });
}

function firstPrice(page: PageData, spec: Extract<WatchSpec, { kind: "price" }>): FirstReading {
  const main = mainOffer(page, undefined, page.url);
  if (main && "variants" in main) return refuse(t("watches.refuse.variants", { list: main.variants.slice(0, MAX_VARIANTS).map(variantLine).join("\n") }));
  const r = readPrice(page, { home: page.url });
  if ("doubt" in r) return refuse(t("watches.refuse.price"));
  const { reading, identity } = r;
  if (identity.told === "none") return refuse(t("watches.refuse.told"));
  if (reading.price === null ? reading.stock !== "out" : reading.currency === "") return refuse(t("watches.refuse.price"));

  const { met } = judgePrice(spec.condition, reading, {});
  const now = readingText(reading);
  const place = placeIn(page, reading, identity);
  return {
    ok: true,
    now,
    patch: {
      spec: { ...spec, url: page.url }, identity, last: reading, lastReported: reading, met,
      ...(reading.price !== null && { known: { price: reading.price, currency: reading.currency } }),
      ...(place !== null && { place }),
    },
    lines: [
      t("watches.card.product", { name: shown(identity.name, NAME) }),
      t("watches.card.now", { now }),
      ...(identity.gtin ? [t("watches.card.code", { code: shown(identity.gtin) })] : []),
      ...(met ? [t("watches.card.met")] : []),
    ],
  };
}

function variantLine(o: Offer): string {
  const price = o.price === null || !o.currency ? "" : `: ${priceText(o.price, o.currency)}`;
  return `- ${shown(o.identity.name, NAME)}${price}${o.url ? ` (${shown(o.url)})` : ""}`;
}

/** Where its price stands in the page's text, if that is only one place: it is read there where the page stops stating it. */
function placeIn(page: PageData, reading: { price: number | null; currency: string }, identity: Identity): string | null {
  if (reading.price === null) return null;
  const text = mainText(page);
  const found: number[] = [];
  let at = 0;
  for (const line of text.split("\n")) {
    for (const s of findPrices(line, { currency: reading.currency })) {
      if (s.price !== "doubt" && s.price.currency === reading.currency && Math.round(s.price.amount * 100) === Math.round(reading.price * 100)) found.push(at + s.start);
    }
    at += line.length + 1;
  }
  return found.length === 1 ? placeOf(text, found[0] as number, identity) : null;
}

function firstList(page: PageData, spec: Extract<WatchSpec, { url: string; kind: "list" | "text" }>): FirstReading {
  const list = items(page);
  if (list.length === 0) return refuse(t("watches.refuse.list"));
  const now = t("watches.now.list", { count: list.length });
  return { ok: true, now, patch: { spec: { ...spec, url: page.url }, seen: seenWith([], list), lines: titlesOf(list) }, lines: [t("watches.card.now", { now }), ...list.slice(0, MAX_TITLES).map((i) => `- ${shown(i.text, NAME)}`)] };
}

async function firstMail(d: WatchDeps, spec: Extract<WatchSpec, { kind: "mail" }>, signal: AbortSignal): Promise<FirstReading> {
  const from = spec.from?.trim() ?? "";
  if ((from === "" && !spec.words?.trim()) || (from !== "" && !ADDRESS.test(from))) return refuse(t("watches.refuse.mail"));
  const account = d.mail(spec.account);
  if (!account) return refuse(unreadText("mail"));
  // From now on: what arrives while the card waits for the user is new to the watch.
  const createdAt = d.now();
  const r = await checkMail(account, { id: "", title: "", spec, schedule: { kind: "hourly", every: 1 }, enabled: true, createdAt, failures: 0, outStreak: 0, sources: [], refused: [], events: [] });
  if (signal.aborted) return refuse(unreadText("load"));
  if ("unread" in r) return refuse(unreadText(r.unread));
  const now = t("watches.now.mail", { count: r.seen.length });
  return { ok: true, now, patch: { seen: r.seen, createdAt }, lines: [t("watches.card.now", { now })] };
}
