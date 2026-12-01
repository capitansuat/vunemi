// A list, a text or a mail watch, once it has been read: what is new, whether it meets the condition, and what is told.

import { t } from "@vunemi/i18n";
import { askList, askSentence } from "./ask.js";
import { type Check, hashOf, rung2Due, sentenceLeft } from "./check.js";
import { foldWords, items, listDoubt, newItems, withWords, type Item } from "./list.js";
import { checkMail } from "./mail.js";
import type { PageData } from "./product.js";
import { mainText } from "./reading.js";
import { pieces, shown } from "./say.js";
import { changedLines, keptLines } from "./text.js";
import type { PageCondition, Watch, WatchEvent } from "./types.js";

/** Titles kept of a list, for asking whether it is still the same one. */
const KEPT_TITLES = 30;
const TRIES = 3;
// What one question about a sentence holds (ask.ts), with room to spare: what is not shown is not judged.
const ASK_LINES = 40;
const ASK_LINE = 300;
const ASK_CHARS = 4_500;

const event = (c: Check, w: Watch, text: string, body: { was?: string; now?: string }): WatchEvent => ({
  at: c.now, kind: "report", text: body.now && !text.includes(body.now) ? `${text}\n${body.now}` : text,
  ...(body.was && { was: body.was }), ...(body.now && { now: body.now }), url: w.spec.kind === "mail" ? "" : w.spec.url,
});

/** How many of them one question holds. */
function askable(lines: string[]): number {
  let room = ASK_CHARS;
  let n = 0;
  while (n < lines.length && n < ASK_LINES && (room -= Math.min((lines[n] as string).length, ASK_LINE) + 3) >= 0) n++;
  return n;
}

type Judged = { yes: boolean; words: string };
/** `later`: the model has to wait. `failed`: why it could not be judged. */
type Asked = Judged | { later: true } | { failed: "model" | "sentence" };

/** The user's sentence put to the model, where one may be asked now; nothing new is nothing met. */
async function sentence(c: Check, text: string, was: string[], now: string[]): Promise<Asked | null> {
  if (now.length === 0) return { yes: false, words: "" };
  const model = await c.model();
  const w = c.watch();
  if (!w) return null;
  if (!model) return { failed: "model" };
  if (!c.free() || !sentenceLeft(w, c.now)) return { later: true };
  // Deferred until it is answered: an answer that never comes is asked for again.
  if (!c.spendSentence()) return null;
  const answer = await askSentence({ model, signal: c.signal }, { sentence: text, was, now });
  return c.watch() ? (answer ?? { failed: "sentence" }) : null;
}

// ---- A list ----

/** What was seen, with what stands on the page now as the newest, so that the oldest, which go first, are never these. */
export function seenWith(seen: string[], now: Item[], not?: Set<string>): string[] {
  const keys = now.map((i) => i.key).filter((k) => !not?.has(k));
  const here = new Set(keys);
  return [...seen.filter((k) => !here.has(k)), ...keys];
}
export const titlesOf = (list: Item[]): string[] => list.slice(0, KEPT_TITLES).map((i) => shown(i.text));

export async function checkList(c: Check, page: PageData): Promise<void> {
  const w = c.watch();
  if (w?.spec.kind !== "list") return;
  const { condition } = w.spec;
  const list = items(page);
  const seen = w.seen ?? [];
  const take = (s: Watch, not?: Item[]) => {
    s.seen = seenWith(s.seen ?? [], list, not && new Set(not.map((i) => i.key)));
    s.lines = titlesOf(list);
    delete s.sentenceTries;
  };
  if (list.length === 0) return c.fail("list", settled);
  if (seen.length === 0) return void c.good((s) => take(s)); // nothing to compare with yet
  if (listDoubt(list, seen) && !(await stillTheList(c, list))) return;
  const before = c.watch();
  if (!before) return;

  const fresh = newItems(list, seen);
  if (fresh.length === 0) return void c.good((s) => take(s));
  const told = (some: Item[]) => event(c, before, t("watches.event.list", { count: some.length }), { now: pieces(some.map((i) => i.text)) });
  if (condition.when !== "sentence") {
    const met = condition.when === "words" ? withWords(fresh, condition.words) : fresh;
    return void c.good((s) => take(s), met.length > 0 ? told(met) : undefined);
  }

  const asked = fresh.slice(0, askable(fresh.map((i) => i.text)));
  const rest = fresh.slice(asked.length);
  const answer = await sentence(c, condition.sentence, [], asked.map((i) => i.text));
  if (answer === null) return;
  if ("later" in answer) return void c.defer("sentence");
  if ("failed" in answer) {
    // Asked for three times in vain, they are let go: the next new ones get their turn.
    return c.fail(answer.failed, (s) => {
      settled(s);
      if (answer.failed === "model") return;
      s.sentenceTries = (s.sentenceTries ?? 0) + 1;
      if (s.sentenceTries >= TRIES) take(s, rest);
    });
  }
  c.good((s) => {
    take(s, rest);
    if (rest.length > 0) s.doubtful = "sentence";
  }, answer.yes ? event(c, before, t("watches.event.sentence", { words: shown(answer.words) }), { now: shown(answer.words) }) : undefined);
}

function settled(w: Watch): void { delete w.doubtful; }

/** Nearly all new at once: whether it is still the list that is watched. Not asked, or not so: the check ends here. */
async function stillTheList(c: Check, list: Item[]): Promise<boolean> {
  const hash = hashOf(list.map((i) => `${i.key} ${i.text}`).join("\n"));
  const w = c.watch();
  if (!w) return false;
  if (hash === w.rung2Hash) {
    if (!w.rung2Same) c.fail("list", settled);
    return w.rung2Same === true;
  }
  const model = await c.model();
  if (!c.watch()) return false;
  if (!model) { c.fail("list", settled); return false; }
  if (!c.free() || !rung2Due(w, c.now)) { c.defer("list"); return false; }
  if (!c.defer("list", (s) => { s.rung2At = c.now; })) return false;
  const same = await askList({ model, signal: c.signal }, { title: w.title, before: w.lines ?? [], now: list.map((i) => i.text) });
  if (!c.watch()) return false;
  const answered = (s: Watch) => { s.rung2Hash = hash; s.rung2Same = same; };
  if (!same) { c.fail("list", (s) => { settled(s); answered(s); }); return false; }
  return c.write(answered);
}

// ---- A text ----

export async function checkText(c: Check, page: PageData): Promise<void> {
  const w = c.watch();
  if (w?.spec.kind !== "text") return;
  const { condition } = w.spec;
  const text = mainText(page);
  const kept = keptLines(text, w.noise);
  if (kept.length === 0) return c.unread("empty");
  if (w.lines === undefined) return void c.good((s) => { s.lines = kept; });
  const before = new Set(w.lines);
  const fresh = kept.filter((l) => !before.has(l));
  const { was } = changedLines(text, w);
  const take = (s: Watch) => { s.lines = kept; };
  if (fresh.length === 0 && was.length === 0) return void c.good();

  const told = (now: string[]) => event(c, w, t(now.length > 0 ? "watches.event.text" : "watches.event.textGone"), { was: pieces(was), now: pieces(now) });
  if (condition.when === "any") return void c.good(take, told(fresh));
  if (condition.when === "words") {
    const met = withAnyWord(fresh, condition);
    return void c.good(take, met.length > 0 ? told(met) : undefined);
  }

  const asked = fresh.slice(0, askable(fresh));
  const rest = new Set(fresh.slice(asked.length));
  const answer = await sentence(c, condition.sentence, was, asked);
  if (answer === null) return;
  if ("later" in answer) return void c.defer("sentence");
  if ("failed" in answer) return c.fail(answer.failed, settled);
  c.good((s) => {
    s.lines = kept.filter((l) => !rest.has(l)); // what was not shown to the model is still new
    if (rest.size > 0) s.doubtful = "sentence";
  }, answer.yes ? event(c, w, t("watches.event.sentence", { words: shown(answer.words) }), { was: pieces(was), now: shown(answer.words) }) : undefined);
}

function withAnyWord(lines: string[], condition: Extract<PageCondition, { when: "words" }>): string[] {
  const words = condition.words.map(foldWords).filter(Boolean);
  if (words.length === 0) return lines; // as in a list
  return lines.filter((l) => { const f = foldWords(l); return words.some((w) => f.includes(w)); });
}

// ---- Mail ----

export async function checkMailWatch(c: Check): Promise<void> {
  const w = c.watch();
  if (w?.spec.kind !== "mail") return;
  const account = c.d.mail(w.spec.account);
  if (!account) return c.unread("mail");
  const r = await checkMail(account, w);
  if ("unread" in r) return c.unread(r.unread);
  const lines = r.fresh.map((m) => `${shown(m.from.name || m.from.address)}: ${shown(m.subject)}`).reverse(); // newest first
  c.good((s) => { s.seen = r.seen; }, lines.length > 0 ? event(c, w, t("watches.event.mail", { count: lines.length }), { now: pieces(lines) }) : undefined);
}
