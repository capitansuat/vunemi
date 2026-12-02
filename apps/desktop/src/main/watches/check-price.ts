// A price watch, once it has been read: the reading judged, the model where code is in doubt, other sellers where it is gone.

import { t } from "@vunemi/i18n";
import { askPrice } from "./ask.js";
import { answerOf, type Check, currencyOf, hashOf, missedAnswer, report, rung2Due, sameDay, withAnswer } from "./check.js";
import { gtinKey, foldName } from "./codes.js";
import { judgePrice } from "./conditions.js";
import { findPrices } from "./money.js";
import { isStruck } from "./place.js";
import { readPrice, type Doubt } from "./price.js";
import { mainOffer, type PageData } from "./product.js";
import type { ReadResult } from "./reader.js";
import { mainText } from "./reading.js";
import { priceEvent, priceText, readingText } from "./say.js";
import { applySwitch, candidateEvent, findSellers, lookAtSource, sellerOf, switchEvent } from "./sellers.js";
import type { Found, Identity, PriceReading, Watch, WatchEvent } from "./types.js";

const OUT_TWICE = 2;
const GONE_TOLD = 3;
const NEAR = 600; // characters from the product's name to its price
const MAX_TOLD = 20;

type Priced = Watch & { spec: { kind: "price" } };
const watchOf = (c: Check): Priced | null => { const w = c.watch(); return w?.spec.kind === "price" ? (w as Priced) : null; };
const isOut = (r: PriceReading) => r.gone === true || r.stock === "out";

export async function checkPrice(c: Check, r: ReadResult): Promise<void> {
  const w = watchOf(c);
  if (!w) return;
  if ("unread" in r) {
    if (r.unread !== "gone") return c.unread(r.unread);
    // A page that is not there says the product is gone, unless the network is only coming back.
    if (c.blind()) return;
    await accept(c, missing(w));
  } else {
    const result = readPrice(r.page, { identity: w.identity, place: w.place, last: w.last, known: w.known, home: w.spec.url, stockOnly: w.spec.condition.when === "back" });
    await ("doubt" in result ? doubt(c, r.page, result.doubt) : accept(c, result.reading, { identity: result.identity }));
  }
  await earlier(c);
}

const missing = (w: Watch): PriceReading => ({ price: null, currency: currencyOf(w), stock: "out", gone: true });

/** A reading, of rung 1 or 2: kept, judged, and told when it meets the condition. */
async function accept(c: Check, reading: PriceReading, more: { identity?: Identity; place?: string | undefined; also?: (w: Watch) => void } = {}): Promise<void> {
  const w = watchOf(c);
  if (!w) return;
  const out = isOut(reading);
  const gone = reading.gone === true;
  const verdict = judgePrice(w.spec.condition, reading, w);
  // Gone for good would be as silent as unreadable.
  const tellGone = gone && w.last?.gone === true && w.outStreak + 1 >= GONE_TOLD && !w.toldGone;
  const event = verdict.report ? priceEvent(w, w.spec.condition, reading, c.now) : tellGone ? goneEvent(c, w, reading) : undefined;
  const done = c.good((s) => {
    s.last = reading;
    s.met = verdict.met;
    s.outStreak = out ? s.outStreak + 1 : 0;
    if (reading.price !== null) s.known = { price: reading.price, currency: reading.currency };
    if (verdict.report || verdict.baseline) s.lastReported = reading;
    if (more.place !== undefined) s.place = more.place;
    const identity = merged(s.identity, more.identity, reading);
    if (identity) s.identity = identity;
    if (!gone) delete s.toldGone;
    else if (tellGone) s.toldGone = true;
    delete s.toldDoubt;
    delete s.moved;
    more.also?.(s);
  }, event);
  if (done && out) await elsewhere(c);
}

const goneEvent = (c: Check, w: Priced, r: PriceReading): WatchEvent =>
  ({ at: c.now, kind: "unreadable", text: t(r.discontinued ? "watches.event.discontinued" : "watches.event.gone"), url: w.spec.url });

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
  if (!id || id.at !== undefined || id.told !== undefined) return unasked(c, page, why);
  const text = mainText(page);
  const hash = hashOf(text);
  // The same text gives the same answer: it is not asked again.
  const before = answerOf(w, hash);
  if (before) return before.read && !contradicted(page, w, before.read) ? accept(c, before.read) : c.unjudged("price", settled);
  const model = await c.model();
  if (!watchOf(c)) return;
  if (!model) return unchecked(c, page, why);
  if (!c.free() || !rung2Due(w, c.now)) return void c.defer(why);
  // Written first: whatever happens during the call, there is none for the next six hours.
  if (!c.defer(why, (s) => { s.rung2At = c.now; })) return;
  const last = w.known ?? (w.last && { price: w.last.price, currency: w.last.currency });
  let missed: "call" | "answer" | undefined;
  const answer = await askPrice({ model, signal: c.signal, missed: (x) => { missed = x; } }, { identity: id, last, text });
  if (!watchOf(c)) return;
  // No answer is none for the text: it is doubtful still, and asked of again.
  if (missed !== undefined) return c.unjudged("price", (s) => { if (missed === "answer") missedAnswer(s, hash); });
  const answered = (read?: PriceReading) => (s: Watch) => { s.rung2 = withAnswer(s, { hash, ...(read && { read }) }); };
  let read: PriceReading | undefined;
  if (answer?.kind === "price") read = answer.reading;
  else if (answer?.kind === "out") read = { price: null, currency: currencyOf(w), stock: "out" };
  else if (answer?.kind === "gone") read = { ...missing(w), discontinued: true };
  if (!read || contradicted(page, w, read)) return c.unjudged("price", (s) => { settled(s); answered()(s); });
  await accept(c, read, { ...(answer?.kind === "price" && { place: answer.place }), also: answered(read) });
}

/** Whether the page states of the product, in its structured data, what the model's answer is not. */
function contradicted(page: PageData, w: Priced, read: PriceReading): boolean {
  const offer = mainOffer(page, w.identity, w.spec.url);
  if (!offer || "variants" in offer) return false;
  if (isOut(read)) return offer.stock === "in";
  return offer.price !== null && (Math.round(offer.price * 100) !== Math.round((read.price ?? 0) * 100) || (offer.currency !== null && offer.currency !== read.currency));
}

/** Of a variant the model is not asked of: a price doubtful only for its move is taken the second time running. */
async function unasked(c: Check, page: PageData, why: Doubt): Promise<void> {
  const w = watchOf(c);
  if (!w) return;
  const found = why === "move" ? readPrice(page, { identity: w.identity, place: w.place, home: w.spec.url }) : undefined;
  const reading = found && "reading" in found && found.reading.price !== null ? found.reading : undefined;
  if (reading && found && "identity" in found && w.moved?.price === reading.price && w.moved?.currency === reading.currency) return accept(c, reading, { identity: found.identity });
  c.unjudged("price", (s) => {
    settled(s);
    if (reading && reading.price !== null) s.moved = { price: reading.price, currency: reading.currency };
    else delete s.moved;
  });
}

/** Judged, for what that was worth: nothing waits for the model any more. */
function settled(w: Watch): void { delete w.doubtful; }

/** No model to ask: what the page seems to show is told as not checked, once for the doubt and once more where it would meet the condition; a page without a price could not be read. */
function unchecked(c: Check, page: PageData, why: Doubt): void {
  const w = watchOf(c);
  if (!w) return;
  const seen = seemingPrice(page, w);
  if (!seen) return c.unjudged("price", settled);
  const key = `${seen.price} ${seen.currency}`;
  const is = (r: { price: number | null; currency: string } | undefined) => r !== undefined && r.price !== null && `${r.price} ${r.currency}` === key;
  if (is(w.known) || is(w.lastReported) || w.toldDoubts?.includes(key)) return void c.defer(why);
  const { met } = judgePrice(w.spec.condition, { ...seen, stock: "unknown" }, { last: w.last, lastReported: w.lastReported, met: false });
  if (w.toldDoubt && (w.toldDoubt.met || !met)) return void c.defer(why);
  const now = priceText(seen.price, seen.currency);
  const event: WatchEvent = { at: c.now, kind: "report", text: t("watches.event.doubt", { now }), ...(w.last && { was: readingText(w.last) }), now, url: w.spec.url };
  c.defer(why, (s) => { s.toldDoubts = [...(s.toldDoubts ?? []), key].slice(-MAX_TOLD); s.toldDoubt = { met }; }, event);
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
      const at = lines[j] as string;
      for (const { start, price } of findPrices(at, { currency })) if (price !== "doubt" && !isStruck(at, start)) return { price: price.amount, currency: price.currency };
    }
  }
  return null;
}

// ---- Other sellers ----

/** Gone or out of stock on two checks in a row: other sellers, at most once a day, and not while one waits for the user's answer. */
async function elsewhere(c: Check): Promise<void> {
  const w = watchOf(c);
  if (!w || w.outStreak < OUT_TWICE || w.candidate) return;
  // One search a day. One the model could not be asked for is made once more, by a look while Vunemi is idle.
  const again = sameDay(w.rung3At, c.now);
  if (again && !sameDay(w.rung3Owed, c.now)) return;
  if (again && !c.look) return void c.defer("sellers");
  if (!c.write((s) => { s.rung3At = c.now; delete s.rung3Owed; })) return;
  const given = watchOf(c);
  if (!given) return;
  let found: Found;
  try { found = await (c.d.sellers ?? sellersOf(c))(given, c.signal); } catch (error) { return report(error); }
  if ("later" in found) return again ? undefined : void c.defer("sellers", (s) => { s.rung3Owed = c.now; });
  if ("report" in found) return foundElsewhere(c, found.report);
  if ("switch" in found || "candidate" in found) return changeSeller(c, found);
}

/** In stock elsewhere, for a watch that stays with its page: told once for an address. */
function foundElsewhere(c: Check, offer: Extract<Found, { report: unknown }>["report"]): void {
  const w = watchOf(c);
  if (!w || w.elsewhere?.includes(offer.url)) return;
  const seller = sellerOf(offer.url);
  if (seller === "") return;
  const now = offer.price === null || !offer.currency ? "" : priceText(offer.price, offer.currency);
  const text = now === "" ? t("watches.event.elsewhereBare", { seller }) : t("watches.event.elsewhere", { seller, now });
  c.write((s) => { s.elsewhere = [...(s.elsewhere ?? []), offer.url].slice(-MAX_TOLD); }, { at: c.now, kind: "report", text, ...(now !== "" && { now }), url: offer.url });
}

/** The search through the same hidden reader; the model is asked only while it may be started. */
const sellersOf = (c: Check) => async (w: Watch, signal: AbortSignal): Promise<Found> =>
  findSellers(w, { read: (url, s) => c.d.reader.read(url, s), model: await c.model(), free: () => c.free(), blocked: blockedOf(c), now: c.now, signal });

const blockedOf = (c: Check) => (host: string): boolean => c.d.blocked?.(host) ?? false;

/** The watch moves to another seller and says so, with an undo; or a candidate waits for the user's answer, told once. */
function changeSeller(c: Check, found: Extract<Found, { switch: unknown } | { candidate: unknown }>): void {
  const w = watchOf(c);
  // A "back in stock" watch stays with its page; a candidate the user has not answered is not replaced.
  if (!w || w.spec.condition.when === "back" || w.refused.includes("switch" in found ? found.switch.url : found.candidate.url)) return;
  if ("switch" in found) return void c.good((s) => applySwitch(s, found.switch, c.now), switchEvent(w, found.switch, c.now));
  if (w.candidate) return;
  c.write((s) => { s.candidate = found.candidate; }, candidateEvent(found.candidate, c.now));
}

/** The sellers it moved away from, once a day each, told where they meet the condition; never moved back to by itself. */
async function earlier(c: Check): Promise<void> {
  for (const { url } of watchOf(c)?.sources ?? []) {
    const w = watchOf(c);
    const source = w?.sources.find((s) => s.url === url);
    if (!w) return;
    if (!source) continue;
    const look = await lookAtSource(w, source, { read: (u, s) => c.d.reader.read(u, s), blocked: blockedOf(c), now: c.now, signal: c.signal });
    if (!look) continue;
    c.write((s) => { const at = s.sources.find((x) => x.url === url); if (at) Object.assign(at, look.source); }, look.event);
  }
}
