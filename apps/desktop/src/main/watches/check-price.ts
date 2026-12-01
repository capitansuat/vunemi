// A price watch, once it has been read: the reading judged, the model where code is in doubt, other sellers where it is gone.

import { t } from "@vunemi/i18n";
import { askPrice } from "./ask.js";
import { type Check, hashOf, report, rung2Due } from "./check.js";
import { gtinKey, foldName } from "./codes.js";
import { judgePrice } from "./conditions.js";
import { findPrices } from "./money.js";
import { readPrice, type Doubt } from "./price.js";
import type { PageData } from "./product.js";
import type { ReadResult } from "./reader.js";
import { mainText } from "./reading.js";
import { priceEvent, priceText, readingText } from "./say.js";
import type { Found, Identity, PriceReading, Watch, WatchEvent } from "./types.js";

const DAY = 24 * 3_600_000;
const OUT_TWICE = 2;
const GONE_TOLD = 3;
const NEAR = 600; // characters from the product's name to its price
const MAX_TOLD = 20;

type Priced = Watch & { spec: { kind: "price" } };
const watchOf = (c: Check): Priced | null => { const w = c.watch(); return w?.spec.kind === "price" ? (w as Priced) : null; };
const isOut = (r: PriceReading) => r.gone === true || r.stock === "out";
const currencyOf = (w: Watch) => w.identity?.currency ?? w.known?.currency ?? w.last?.currency ?? "";

export async function checkPrice(c: Check, r: ReadResult): Promise<void> {
  const w = watchOf(c);
  if (!w) return;
  if ("unread" in r) {
    if (r.unread !== "gone") return c.unread(r.unread);
    // A page that is not there says the product is gone, unless the network is only coming back.
    return c.blind() ? undefined : accept(c, missing(w));
  }
  const result = readPrice(r.page, { identity: w.identity, place: w.place, last: w.last, known: w.known, home: w.spec.url });
  return "doubt" in result ? doubt(c, r.page, result.doubt) : accept(c, result.reading, { identity: result.identity });
}

const missing = (w: Watch): PriceReading => ({ price: null, currency: currencyOf(w), stock: "out", gone: true });

/** A reading, of rung 1 or 2: kept, judged, and told when it meets the condition. */
async function accept(c: Check, reading: PriceReading, more: { identity?: Identity; place?: string | undefined; also?: (w: Watch) => void } = {}): Promise<void> {
  const w = watchOf(c);
  if (!w) return;
  const out = isOut(reading);
  const gone = reading.gone === true;
  const verdict = judgePrice(w.spec.condition, reading, w);
  // Gone for good is as silent as unreadable, and is told the same way.
  const tellGone = gone && w.last?.gone === true && w.outStreak + 1 >= GONE_TOLD && !w.toldUnreadable;
  const event = verdict.report ? priceEvent(w, w.spec.condition, reading, c.now) : tellGone ? c.unreadable(w, "gone") : undefined;
  const toldBefore = w.toldUnreadable;
  const done = c.good((s) => {
    s.last = reading;
    s.met = verdict.met;
    s.outStreak = out ? s.outStreak + 1 : 0;
    if (reading.price !== null) s.known = { price: reading.price, currency: reading.currency };
    if (verdict.report || verdict.baseline) s.lastReported = reading;
    if (more.place !== undefined) s.place = more.place;
    const identity = merged(s.identity, more.identity, reading);
    if (identity) s.identity = identity;
    if (gone && (tellGone || toldBefore)) s.toldUnreadable = true;
    more.also?.(s);
  }, event);
  if (done && out) await elsewhere(c);
}

/** What was known of it stays; a reading adds what was not, and the currency its price was accepted in. */
function merged(stored: Identity | undefined, read: Identity | undefined, reading: PriceReading): Identity | undefined {
  if (!stored && !read) return undefined;
  const id = { ...(read ?? { name: "" }) };
  for (const [k, v] of Object.entries(stored ?? {})) if (v !== undefined && v !== "") Object.assign(id, { [k]: v });
  if (reading.price !== null && reading.currency !== "") id.currency = reading.currency;
  return id;
}

// ---- Doubt ----

async function doubt(c: Check, page: PageData, why: Doubt): Promise<void> {
  const w = watchOf(c);
  if (!w) return;
  const id = w.identity;
  // What only its address or its stated codes tell from its siblings is not told by words on the page.
  if (!id || id.at !== undefined || id.told !== undefined) return c.fail("price", settled);
  const text = mainText(page);
  const hash = hashOf(text);
  // The same text gives the same answer: it is not asked again.
  if (hash === w.rung2Hash) return w.rung2Read ? accept(c, w.rung2Read) : c.fail("price", settled);
  const model = await c.model();
  if (!watchOf(c)) return;
  if (!model) return unchecked(c, page, why);
  if (!c.free() || !rung2Due(w, c.now)) return void c.defer(why);
  // Written first: whatever happens during the call, there is none for the next six hours.
  if (!c.defer(why, (s) => { s.rung2At = c.now; })) return;
  const last = w.known ?? (w.last && { price: w.last.price, currency: w.last.currency });
  const answer = await askPrice({ model, signal: c.signal }, { identity: id, last, text });
  if (!watchOf(c)) return;
  const answered = (read?: PriceReading) => (s: Watch) => {
    s.rung2Hash = hash;
    if (read) s.rung2Read = read;
    else delete s.rung2Read;
  };
  if (!answer || answer.kind === "other") return c.fail("price", (s) => { settled(s); answered()(s); });
  const read: PriceReading = answer.kind === "price" ? answer.reading : answer.kind === "gone" ? missing(w) : { price: null, currency: currencyOf(w), stock: "out" };
  await accept(c, read, { ...(answer.kind === "price" && { place: answer.place }), also: answered(read) });
}

/** Judged, for what that was worth: nothing waits for the model any more. */
function settled(w: Watch): void { delete w.doubtful; }

/** No model to ask: what the page seems to show is told as not checked, once each; a page without a price could not be read. */
function unchecked(c: Check, page: PageData, why: Doubt): void {
  const w = watchOf(c);
  if (!w) return;
  const seen = seemingPrice(page, w);
  if (!seen) return c.fail("price", settled);
  const key = `${seen.price} ${seen.currency}`;
  const is = (r: { price: number | null; currency: string } | undefined) => r !== undefined && r.price !== null && `${r.price} ${r.currency}` === key;
  if (is(w.known) || is(w.lastReported) || w.toldDoubts?.includes(key)) return void c.defer(why);
  const now = priceText(seen.price, seen.currency);
  const event: WatchEvent = { at: c.now, kind: "report", text: t("watches.event.doubt", { now }), ...(w.last && { was: readingText(w.last) }), now, url: w.spec.url };
  c.defer(why, (s) => { s.toldDoubts = [...(s.toldDoubts ?? []), key].slice(-MAX_TOLD); }, event);
}

/** The price that only its move, or its currency, put in doubt; else the first after the product's name. */
function seemingPrice(page: PageData, w: Priced): { price: number; currency: string } | null {
  const { currency, ...identity } = w.identity ?? { name: "" };
  const free = readPrice(page, { identity, place: w.place, home: w.spec.url });
  if ("reading" in free && free.reading.price !== null && free.reading.currency !== "") return { price: free.reading.price, currency: free.reading.currency };
  const name = foldName(identity.name);
  const gtin = gtinKey(identity.gtin);
  const lines = mainText(page).split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    if (!(name !== "" && foldName(line).includes(name)) && !(gtin !== undefined && line.includes(gtin))) continue;
    for (let j = i, room = NEAR; j < lines.length && room > 0; room -= (lines[j] as string).length + 1, j++) {
      for (const { price } of findPrices(lines[j] as string, { currency })) if (price !== "doubt") return { price: price.amount, currency: price.currency };
    }
  }
  return null;
}

// ---- Other sellers ----

/** Gone or out of stock on two checks in a row: other sellers, at most once a day, and not while one waits for the user's answer. */
async function elsewhere(c: Check): Promise<void> {
  const w = watchOf(c);
  if (!w || !c.d.sellers || w.outStreak < OUT_TWICE || w.candidate) return;
  if (w.rung3At !== undefined && c.now - w.rung3At < DAY) return;
  if (!c.write((s) => { s.rung3At = c.now; })) return;
  const given = watchOf(c);
  if (!given) return;
  let found: Found;
  try { found = await c.d.sellers(given, c.signal); } catch (error) { return report(error); }
  if ("report" in found) return foundElsewhere(c, found.report);
  if ("switch" in found || "candidate" in found) return changeSeller(c, found);
}

/** In stock elsewhere, for a watch that stays with its page: told once for an address. */
function foundElsewhere(c: Check, offer: Extract<Found, { report: unknown }>["report"]): void {
  const w = watchOf(c);
  if (!w || w.events.some((e) => e.kind === "report" && e.url === offer.url)) return;
  let seller = "";
  try { seller = new URL(offer.url).hostname.replace(/^www\./, ""); } catch { return; }
  const now = offer.price === null || !offer.currency ? "" : priceText(offer.price, offer.currency);
  const text = now === "" ? t("watches.event.elsewhereBare", { seller }) : t("watches.event.elsewhere", { seller, now });
  c.write(() => {}, { at: c.now, kind: "report", text, ...(now !== "" && { now }), url: offer.url });
}

/** Where a watch moves to another seller, or a candidate is kept for the user's answer. Task 10 fills this in. */
function changeSeller(_c: Check, _found: Exclude<Found, { none: true } | { report: unknown }>): void {}
