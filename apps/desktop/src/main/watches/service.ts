/**
 * The watches at work: the tick starts at most one check, one at a time, and
 * a check says only what the condition asks for.
 *
 * A slot is written down before its check, as with scheduled tasks, so nothing
 * is checked twice for it; a check that comes to nothing (the network away,
 * Vunemi locked meanwhile) gives it back. What a check finds is written to the
 * stored watch only while that is still the same, and told only once written.
 * Nothing here has a timer of its own: the tick drives it.
 */

import { t } from "@vunemi/i18n";
import { CATCH_UP_MS, latestSlot, type Schedule } from "../automations.js";
import { Check, report, rung2Due, RUNG2_MS, sameDay, sane, sentenceLeft, since, type CheckOptions, type WatchDeps } from "./check.js";
import { checkList, checkMailWatch, checkText } from "./check-page.js";
import { checkPrice } from "./check-price.js";
import { firstReading, type FirstReading } from "./first.js";
import { unreadText } from "./say.js";
import { acceptCandidate, refuseCandidate, undoSwitch } from "./sellers.js";
import type { Watch, WatchEvent, WatchSpec } from "./types.js";

export type { WatchDeps } from "./check.js";
export type { FirstReading } from "./first.js";

/** After waking, the network needs a moment. */
const AFTER_WAKE_MS = 60_000;
/** How long a watch whose check came to nothing is left alone. */
const REST_MS = 5 * 60_000;

export class WatchService {
  /** `ticked`: started by the tick, not by the user; a first reading may end it. */
  private running: { check?: Check; done: Promise<void>; ticked?: boolean } | null = null;
  /** First readings waiting for the check that runs; they come before the next one. */
  private waiting = 0;
  private wokeAt: number | undefined;
  /** In memory only: a restart may look once more. */
  private readonly resting = new Map<string, number>();
  private readonly lookedAt = new Map<string, number>();

  constructor(private readonly d: WatchDeps) {}

  get busy(): boolean { return this.running !== null; }

  /** Called every half minute: ends a check that may no longer run, and starts at most one that is due. */
  tick(): void {
    try {
      const { check } = this.running ?? {};
      if (check && !check.watch()) check.abort();
      const watches = this.d.store.list().filter((w) => w.enabled && w.schedule.kind !== "once");
      const open = watches.filter((w) => this.open(w));
      if (this.running || this.waiting > 0 || this.d.locked() || !this.d.online() || this.settling()) return;
      const due = this.due(open);
      if (due) void this.start(due.w, { slot: due.slot, ticked: true });
      else {
        const doubtful = this.doubtful(open);
        if (doubtful) void this.start(doubtful, { look: true, ticked: true });
      }
    } catch (error) {
      report(error);
    }
  }

  /** The computer woke: what was running slept through it, and the network may not be back. */
  woke(): void {
    this.wokeAt = this.d.now();
    this.stop();
  }

  /** Ends the running check, which then counts for nothing: on quit, or where everything is forgotten. */
  stop(): void { this.running?.check?.abort(); }

  /**
   * After any change to the store: a check whose watch was deleted, paused or changed meanwhile ends now, not at the
   * next tick. That includes a check's own switch to another seller, which changes the source: the switch is written
   * and told first, the slot is spent (the check wrote), and what that check would have done after it is left to the
   * next check of the new page, as the tick would leave it.
   */
  settle(): void {
    const { check } = this.running ?? {};
    if (check && !check.signal.aborted && !check.watch()) check.abort();
  }

  /** "Run now": out of schedule, and no slot is spent. False where it can't be done now. */
  async checkNow(id: string): Promise<boolean> {
    const w = this.d.store.get(id);
    if (!w || this.running || this.waiting > 0 || this.d.locked() || !this.d.online() || this.d.allowed(w.spec.kind) !== null) return false;
    await this.start(w, {});
    return true;
  }

  /** Undo of the latest switch to another seller; written, told and logged as a check's event is. False where there is none to undo. */
  undoSwitch(id: string): boolean {
    return this.answer(id, (w, now) => undoSwitch(w, now));
  }

  /** "Watch this one", for the candidate at this address only (the one the user saw). */
  acceptCandidate(id: string, url: string): boolean {
    return this.answer(id, (w, now) => acceptCandidate(w, url, now));
  }

  /** "No", for the candidate at this address only; that address is never offered again. */
  refuseCandidate(id: string, url: string): boolean {
    if (this.d.locked()) return false;
    const w = this.d.store.get(id);
    if (!w || !refuseCandidate(structuredClone(w), url)) return false;
    return this.d.store.change(id, (s) => { refuseCandidate(s, url); });
  }

  /** What the user said of a watch, with the event it makes: tried on a copy first, so nothing is written for nothing. */
  private answer(id: string, edit: (w: Watch, now: number) => WatchEvent | null): boolean {
    if (this.d.locked()) return false;
    const now = this.d.now();
    const w = this.d.store.get(id);
    if (!w || !edit(structuredClone(w), now)) return false;
    let event: WatchEvent | null = null;
    const done = this.d.store.change(id, (s) => { event = edit(s, now); if (event) s.events.push(event); });
    const stored = this.d.store.get(id);
    if (!done || !event || !stored) return false;
    for (const tell of [this.d.notify, this.d.log]) {
      try { tell.call(this.d, stored, event); } catch (error) { report(error); }
    }
    return true;
  }

  /** Reads what is to be watched, before the user is asked; with a schedule, whether a watch can have it. */
  async first(spec: WatchSpec, signal: AbortSignal, schedule?: Schedule): Promise<FirstReading> {
    const refused = this.d.allowed(spec.kind) ?? (schedule?.kind === "once" ? t("watches.refuse.once") : null);
    if (refused !== null) return { ok: false, reason: refused };
    let stop = (): void => {};
    const aborted = new Promise<void>((resolve) => { stop = () => resolve(); });
    signal.addEventListener("abort", stop, { once: true });
    this.waiting++;
    try {
      // The user is waiting for the card: a check the tick started (minutes, with other sellers) ends and gives its slot back.
      if (this.running?.ticked) this.running.check?.abort();
      while (this.running && !signal.aborted) await Promise.race([this.running.done, aborted]);
    } finally {
      this.waiting--;
      signal.removeEventListener("abort", stop);
    }
    if (signal.aborted) return { ok: false, reason: unreadText("load") };
    let ended = (): void => {};
    this.running = { done: new Promise((resolve) => { ended = resolve; }) };
    try {
      return await firstReading(this.d, spec, signal);
    } catch (error) {
      report(error);
      return { ok: false, reason: unreadText("failed") };
    } finally {
      this.running = null;
      ended();
    }
  }

  private settling(): boolean {
    const since = this.wokeAt === undefined ? -1 : this.d.now() - this.wokeAt;
    return since >= 0 && since < AFTER_WAKE_MS;
  }

  /** Whether it may be read now; why not is kept for its row. */
  private open(w: Watch): boolean {
    const why = this.d.allowed(w.spec.kind);
    if ((w.paused ?? null) !== why) this.d.store.change(w.id, (s) => { if (why === null) delete s.paused; else s.paused = why; });
    return why === null;
  }

  /** The watch that has been due longest. A slot noticed too late is spent without a check. */
  private due(open: Watch[]): { w: Watch; slot: number } | null {
    const now = this.d.now();
    let longest: { w: Watch; slot: number } | null = null;
    for (const w of open) {
      const slot = latestSlot(w.schedule, sane(w.lastSlot, now) ?? sane(w.createdAt, now) ?? 0, now);
      if (slot === null) continue;
      if (now - slot > CATCH_UP_MS) this.d.store.change(w.id, (s) => { s.lastSlot = slot; });
      else if (since(this.resting.get(w.id), now) >= REST_MS && (!longest || slot < longest.slot)) longest = { w, slot };
    }
    return longest;
  }

  /** A watch whose doubt the model could settle now; its page is read again for that at most once in six hours. */
  private doubtful(open: Watch[]): Watch | null {
    if (!open.some((w) => w.doubtful) || !this.d.idle() || this.d.lowBattery()) return null;
    const now = this.d.now();
    return open.find((w) => {
      if (!w.doubtful || since(this.lookedAt.get(w.id), now) < RUNG2_MS) return false;
      if (w.doubtful === "sellers") return sameDay(w.rung3Owed, now);
      return w.doubtful === "sentence" ? sentenceLeft(w, now) : rung2Due(w, now);
    }) ?? null;
  }

  /** Never rejects. */
  private start(w: Watch, how: { slot?: number; look?: boolean; ticked?: boolean }): Promise<void> {
    const options: CheckOptions = { look: how.look === true, settling: () => this.settling() };
    const check = new Check(this.d, w, options);
    const { slot } = how;
    if (slot !== undefined) this.d.store.change(w.id, (s) => { s.lastSlot = slot; });
    let ended = (): void => {};
    const done = new Promise<void>((resolve) => { ended = resolve; });
    this.running = { check, done, ...(how.ticked && { ticked: true }) };
    const run = async (): Promise<void> => {
      try {
        await (how.look ? this.look(check) : this.check(check));
      } catch (error) {
        report(error);
        // What could not be saved is no fault of the page.
        try { if (!check.unsaved) check.unread("failed"); } catch (again) { report(again); }
      }
      if (check.missed) this.lookedAt.set(w.id, this.d.now());
      try { if (slot !== undefined && (!check.wrote || check.unsaved)) this.giveBack(w, slot); } catch (error) { report(error); }
      this.running = null;
      ended();
    };
    void run();
    return done;
  }

  private async check(check: Check): Promise<void> {
    const w = check.watch();
    if (!w) return;
    if (w.spec.kind === "mail") return checkMailWatch(check);
    const r = await this.d.reader.read(w.spec.url, check.signal);
    if (!check.watch()) return;
    if (w.spec.kind === "price") return checkPrice(check, r);
    if ("unread" in r) return check.unread(r.unread);
    return w.spec.kind === "list" ? checkList(check, r.page) : checkText(check, r.page);
  }

  /** Reads a doubtful watch again, if there is a model to ask. */
  private async look(check: Check): Promise<void> {
    // Looked at either way: without a model it is not asked for again at every tick.
    this.lookedAt.set(check.id, this.d.now());
    if ((await check.model()) === null) return;
    return this.check(check);
  }

  /** A check that came to nothing is not one; the watch is due again, a little later. */
  private giveBack(w: Watch, slot: number): void {
    this.resting.set(w.id, this.d.now());
    const now = this.d.store.get(w.id);
    if (!now?.enabled || now.lastSlot !== slot) return;
    this.d.store.change(w.id, (s) => {
      if (w.lastSlot === undefined) delete s.lastSlot;
      else s.lastSlot = w.lastSlot;
    });
  }
}

/**
 * Windows and Linux quit with the main window; the reader's hidden window would keep Vunemi running until its read
 * ends, so a read under way ends when the main window closes (R21). On a Mac closing it only hides it.
 */
export function stopWithWindow(window: { once(event: "closed", listener: () => void): unknown }, platformId: string, service: Pick<WatchService, "stop">): void {
  if (platformId === "darwin") return;
  window.once("closed", () => service.stop());
}
