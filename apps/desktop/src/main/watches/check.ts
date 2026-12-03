// One check of one watch: what it may write, when it counts for nothing, and the one event it may tell.

import { createHash } from "node:crypto";
import type { ChatModel } from "@vunemi/agent-core";
import { t } from "@vunemi/i18n";
import type { MailAccount } from "@vunemi/mail";
import type { PageReader } from "./reader.js";
import { addressOf, unreadText } from "./say.js";
import type { WatchStore } from "./store.js";
import type { Found, Rung2, Watch, WatchEvent, WatchSpec } from "./types.js";

export interface WatchDeps {
  store: WatchStore;
  reader: Pick<PageReader, "read">;
  mail(id: string): MailAccount | undefined;
  /**
   * The model scheduled tasks use; null only when none is chosen. Getting it must start nothing: only asking it does.
   * `loaded: false`: asking it starts it, so it is asked only while `idle()` and not `lowBattery()` (R55).
   */
  model(): Promise<(ChatModel & { loaded?: boolean }) | null>;
  /** No task, queue, recording or summary. */
  idle(): boolean;
  /** On battery, below 20%. */
  lowBattery(): boolean;
  locked(): boolean;
  online(): boolean;
  /** Why this kind can't be read now (its connection is off), in the user's words; null when it can. */
  allowed(kind: WatchSpec["kind"]): string | null;
  /**
   * What Sentinel says to page_goto opening this address, as a watch's set-up asks it. Only "deny" holds a watch
   * already set up (R56): "ask" was answered by the user's approval of its card. Mail is never put to it.
   */
  gate?(url: string): { kind: "allow" } | { kind: "ask" | "deny"; reason: string };
  notify(w: Watch, e: WatchEvent): void;
  log(w: Watch, e: WatchEvent): void;
  now(): number;
  /** Other sellers of a product that is gone; without it they are searched through `reader`. For tests. */
  sellers?: (w: Watch, signal: AbortSignal) => Promise<Found>;
  /** Hosts closed to the agent, as Sentinel matches them: never switched to, nor read for another seller. */
  blocked?(host: string): boolean;
  /** Waits this long, or until the signal; for tests. */
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** Why this watch may not be read now, in the user's words for its row; null when it may: its connection, then for a page the gate page_goto passes. */
export function held(d: Pick<WatchDeps, "allowed" | "gate">, spec: WatchSpec): string | null {
  const off = d.allowed(spec.kind);
  if (off !== null || spec.kind === "mail" || !d.gate) return off;
  return d.gate(spec.url).kind === "deny" ? t("watches.off.denied") : null;
}

const HOUR = 3_600_000;
/** The model looks at one watch's page at most once in this time. */
export const RUNG2_MS = 6 * HOUR;
const FAILURES = 3;
const SENTENCES = 4; // calls a day

/** The currency the watch's prices are in: as its product states it, else as last accepted, else as last read. */
export const currencyOf = (w: Watch): string => w.identity?.currency || w.known?.currency || w.last?.currency || "";

export const hashOf = (text: string): string => createHash("sha256").update(text).digest("hex");

function localDay(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** A stamp further ahead than this was made by a clock that was wrong, and is none. */
const SKEW = HOUR;
export const sane = (at: number | undefined, now: number): number | undefined => (at !== undefined && at <= now + SKEW ? at : undefined);
export const since = (at: number | undefined, now: number): number => now - (sane(at, now) ?? -Infinity);

/** Whether the day's calls for the watch's sentence leave one more. */
export const sentenceLeft = (w: Watch, now: number): boolean => w.sentenceCalls?.day !== localDay(now) || w.sentenceCalls.n < SENTENCES;
export const rung2Due = (w: Watch, now: number): boolean => since(w.rung2At, now) >= RUNG2_MS;
export const sameDay = (at: number | undefined, now: number): boolean => at !== undefined && localDay(at) === localDay(now);

/** The answers kept, with one more. */
const MAX_ANSWERS = 8;
export const withAnswer = (w: Watch, answer: Rung2): Rung2[] => [...(w.rung2 ?? []).filter((a) => a.hash !== answer.hash), answer].slice(-MAX_ANSWERS);
export const answerOf = (w: Watch, hash: string): Rung2 | undefined => w.rung2?.find((a) => a.hash === hash);

const MISSES = 3;
/** One more time without an answer for this text; the third time that is the answer, so it is asked no more. */
export function missedAnswer(w: Watch, hash: string): void {
  const n = (w.rung2Missed?.hash === hash ? w.rung2Missed.n : 0) + 1;
  if (n < MISSES) { w.rung2Missed = { hash, n }; return; }
  delete w.rung2Missed;
  w.rung2 = withAnswer(w, { hash });
}

/** The page was read: whatever run of failures there was, it is over. */
function readable(w: Watch): void {
  w.failures = 0;
  delete w.unreadable;
  delete w.toldUnreadable;
}

export interface CheckOptions {
  /** A second look at what is doubtful, out of schedule: a page that can't be read is not counted. */
  look: boolean;
  /** Whether the computer woke so recently that a page that can't be read says nothing. */
  settling(): boolean;
}

export class Check {
  readonly id: string;
  private readonly stop = new AbortController();
  private readonly spec: string;
  private readonly wasOn: boolean;
  private written = false;
  /** A save failed: what was found is for a later check. */
  unsaved = false;
  /** A question was put to the model and nothing came back. */
  missed = false;

  constructor(readonly d: WatchDeps, w: Watch, private readonly options: CheckOptions) {
    this.id = w.id;
    this.spec = JSON.stringify(w.spec);
    this.wasOn = w.enabled;
  }

  get signal(): AbortSignal { return this.stop.signal; }
  abort(): void { this.stop.abort(); }
  /** Whether it came to anything; one that did not counts as none. */
  get wrote(): boolean { return this.written; }
  get now(): number { return this.d.now(); }

  /**
   * The watch as it is stored now, while it is still what is being checked: there, not paused meanwhile, of the same
   * source, and Vunemi may still read it. Null: whatever the check found is nobody's. After a switch to another seller
   * written by this very check the source differs too, so the check ends there (WatchService.settle).
   */
  watch(): Watch | null {
    if (this.signal.aborted || this.d.locked()) return null;
    const w = this.d.store.get(this.id);
    if (!w || (this.wasOn && !w.enabled) || JSON.stringify(w.spec) !== this.spec || held(this.d, w.spec) !== null) return null;
    return w;
  }

  /** Writes what the check found to the stored watch and tells the event, if it is still its watch. */
  write(edit: (w: Watch) => void, event?: WatchEvent): boolean {
    if (!this.watch()) return false;
    let done: boolean;
    try {
      done = this.d.store.change(this.id, (w) => {
        edit(w);
        w.lastCheckAt = this.now;
        if (event) w.events.push(event);
      });
    } catch (error) {
      this.unsaved = true;
      throw error;
    }
    if (!done) return false;
    this.written = true;
    const w = event && this.d.store.get(this.id);
    if (event && w) for (const tell of [this.d.notify, this.d.log]) {
      try { tell.call(this.d, w, event); } catch (error) { report(error); }
    }
    return true;
  }

  /** A good reading, with what else it found. */
  good(edit?: (w: Watch) => void, event?: WatchEvent): boolean {
    return this.write((w) => {
      readable(w);
      delete w.unjudged;
      delete w.doubtful;
      edit?.(w);
    }, event);
  }

  /** Read, but to be judged by the model, which has to wait. */
  defer(why: string, edit?: (w: Watch) => void, event?: WatchEvent): boolean {
    return this.write((w) => { readable(w); w.doubtful = why; edit?.(w); }, event);
  }

  /** Whether what could not be read now counts for nothing: the network is away, or only coming back. */
  blind(): boolean { return !this.d.online() || this.options.settling(); }

  get look(): boolean { return this.options.look; }

  /** The source could not be read; the third time in a row is told, once until it reads again. */
  unread(reason: string): void {
    if (reason === "closed" && !this.look) return this.closed();
    if (this.look || this.blind() || reason === "offline" || reason === "closed") return;
    const w = this.watch();
    if (!w) return;
    const tell = w.failures + 1 >= FAILURES && !w.toldUnreadable;
    this.write((s) => {
      s.failures += 1;
      s.unreadable = reason;
      delete s.moved; // not twice in a row
      if (tell) s.toldUnreadable = true;
    }, tell ? this.unreadable(w, reason) : undefined);
  }

  /**
   * The Mac's Mail is not open: no failure, and no check (the slot is given back), but its row says so until a
   * search is made. Written beside the check, so it neither counts nor is told.
   */
  private closed(): void {
    const w = this.watch();
    if (!w || w.unreadable === "closed") return;
    this.d.store.change(this.id, (s) => { s.unreadable = "closed"; });
  }

  /** Read, but nothing can be said of it; the third time without a judgement in between is told, once until there is one. */
  unjudged(why: string, edit?: (w: Watch) => void): void {
    const w = this.watch();
    if (!w) return;
    const n = (w.unjudged?.n ?? 0) + 1;
    const tell = n >= FAILURES && !w.unjudged?.told;
    this.write((s) => {
      readable(s);
      s.unjudged = { why, n, ...((tell || w.unjudged?.told) && { told: true }) };
      edit?.(s);
    }, tell ? this.unreadable(w, why) : undefined);
  }

  private unreadable(w: Watch, reason: string): WatchEvent {
    return { at: this.now, kind: "unreadable", text: t("watches.event.unreadable", { reason: unreadText(reason) }), url: addressOf(w) };
  }

  /** The model, or null where none is chosen. */
  async model(): Promise<(ChatModel & { loaded?: boolean }) | null> {
    try { return await this.d.model(); } catch (error) { report(error); return null; }
  }

  /** Whether the model may be started now. */
  free(): boolean { return this.d.idle() && !this.d.lowBattery(); }

  /** Counts one call for the watch's sentence, before it is made; until it is answered it is to be looked at again. */
  spendSentence(): boolean {
    const day = localDay(this.now);
    return this.defer("sentence", (w) => { w.sentenceCalls = { day, n: (w.sentenceCalls?.day === day ? w.sentenceCalls.n : 0) + 1 }; });
  }
}

export function report(error: unknown): void {
  console.error("[vunemi] watches:", error instanceof Error ? error.message : String(error));
}
