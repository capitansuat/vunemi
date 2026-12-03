// What the window gets of a watch: plain text in the user's language, made here, so the page decides nothing.

import { t } from "@vunemi/i18n";
import type { WatchEventView, WatchView } from "../../shared/ipc.js";
import { describeSchedule } from "../automations.js";
import { priceText, readingText, shown, unreadText } from "./say.js";
import { reasonsText, sellerOf, undoSwitch } from "./sellers.js";
import type { WatchStore } from "./store.js";
import type { Watch, WatchEvent } from "./types.js";

const TITLE = 80;

export function watchView(w: Watch, now: number): WatchView {
  const page = w.spec.kind === "mail" ? undefined : w.spec.url;
  const schedule = w.schedule.kind === "hourly" ? { kind: "hourly" as const, every: w.schedule.every }
    : w.schedule.kind === "daily" ? { kind: "daily" as const, time: w.schedule.time, ...(w.schedule.days && { days: [...w.schedule.days] }) }
    // A watch has no "once"; one written so is shown as hourly and checked never (the tick skips it).
    : { kind: "hourly" as const, every: 1 };
  const problem = w.paused ?? (w.unreadable ? unreadText(w.unreadable) : w.unjudged ? unreadText(w.unjudged.why) : undefined);
  const c = w.candidate;
  return {
    id: w.id,
    title: shown(w.title, TITLE),
    kind: w.spec.kind,
    ...(page && { url: page }),
    ...(page && w.spec.kind === "price" && { seller: sellerOf(page) }),
    when: describeSchedule(w.schedule),
    schedule,
    enabled: w.enabled,
    ...nowOf(w),
    ...(w.lastCheckAt !== undefined && { lastCheckAt: w.lastCheckAt }),
    ...(problem && { problem }),
    ...(w.doubtful && { doubtful: t("watches.row.waiting") }),
    ...(c && { candidate: { url: c.url, seller: sellerOf(c.url), name: shown(c.name), now: priceText(c.price, c.currency), why: reasonsText(c) } }),
    // Tried on a copy: exactly what Undo would do.
    canUndoSwitch: undoSwitch(structuredClone(w), now) !== null,
    events: w.events.map(eventView).reverse(),
  };
}

function nowOf(w: Watch): { now?: string } {
  if (w.spec.kind === "price") return w.last ? { now: readingText(w.last) } : {};
  if (w.spec.kind === "mail" || w.lines === undefined) return {};
  return { now: t(w.spec.kind === "list" ? "watches.now.list" : "watches.now.text", { count: w.lines.length }) };
}

const eventView = (e: WatchEvent): WatchEventView => ({
  at: e.at,
  kind: e.kind,
  text: e.text,
  ...(e.was && { was: e.was }),
  ...(e.now && { now: e.now }),
  url: e.url,
  quote: quoteOf(e),
});

const MAX_QUOTE = 2_000; // as a quoted source may hold

/**
 * What "Ask about this" quotes of an event: its text, what it was and is now, and where; in no language of its own, so
 * a change of language between showing and sending does not make it differ.
 */
export function quoteOf(e: WatchEvent): string {
  const text = [e.text, e.was || e.now ? [e.was, e.now].filter(Boolean).join(" → ") : "", e.url].filter(Boolean).join("\n");
  return text.length <= MAX_QUOTE ? text : `${text.slice(0, MAX_QUOTE - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;
}

/** The quote of one stored event, by its watch and time; null where there is no such one (deleted, forged, two at once). */
export function watchQuoteText(store: Pick<WatchStore, "get">, watchId: string, at: number): string | null {
  const found = store.get(watchId)?.events.filter((e) => e.at === at) ?? [];
  return found.length === 1 ? quoteOf(found[0]!) : null;
}

/**
 * A watch's notification, or null for one there is none of: what the user did themselves (an undo, a candidate they
 * chose), which they are looking at. While Vunemi is locked nothing of the page is shown. `markup`: the system reads
 * the body as markup (Linux), so `<`, `>` and `&` are escaped.
 */
export function watchNotice(w: Pick<Watch, "title">, e: WatchEvent, opts: { locked: boolean; userMade: boolean; markup?: boolean }): { title: string; body: string } | null {
  if (e.kind === "undo" || opts.userMade) return null;
  const body = opts.locked ? "" : e.text;
  return { title: t("watches.notify", { title: shown(w.title, TITLE) }), body: opts.markup ? escapeMarkup(body) : body };
}

/** Where the body is read as markup (libnotify on Linux), the page's text is shown as it is. */
const escapeMarkup = (s: string): string => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** The activity log's line for a told event: kept per watch, under its title. */
export function watchNote(w: Pick<Watch, "id" | "title">, e: WatchEvent): { tool: "watch"; actionClass: "read"; preview: string; runId: string; goal: string } {
  return { tool: "watch", actionClass: "read", preview: e.text, runId: `watch-${w.id}`, goal: t("watches.notify", { title: shown(w.title, TITLE) }) };
}
