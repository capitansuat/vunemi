/**
 * The watches, on the Automations page and, without the library, in Settings:
 * what each one watches, what it found and what the user can do about it.
 * Every text comes from the main process (watches/view.ts); what came from a
 * page is rendered as text only, never as markup. A candidate is answered for
 * the address shown on it, and nothing here reaches a model: "Ask about this"
 * only leaves a quoted source in a new conversation's composer, for the user
 * to ask about or not. Main takes its text from the stored event (R52).
 */

import { useEffect, useRef, useState } from "react";
import { MessageSquare, Play, Trash2, Undo2 } from "lucide-react";
import { formatDate, t } from "@vunemi/i18n";
import type { WatchQuote } from "@vunemi/agent-core";
import type { WatchEventView, WatchView } from "../../../shared/ipc.js";
import { composerDrafts } from "../lib/composer-drafts.js";
import { useStore } from "../store.js";
import { Switch } from "./ConnectionsView.js";

const when = (at: number) => formatDate(at, { dateStyle: "medium", timeStyle: "short" });

/** How often, as the picker offers it; a daily watch keeps its own time. */
const HOURS = [1, 3, 6, 12, 24];
const DAILY_AT = "09:00";

type Result = WatchView[] | boolean;
export type WatchAct = (id: string, fn: () => Promise<Result>) => void;

/** The watches, kept current, and a way to change one that shows what went wrong and holds its row while it runs. */
export function useWatches(): { rows: WatchView[] | null; error: string | null; busy: ReadonlySet<string>; act: WatchAct } {
  const [rows, setRows] = useState<WatchView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Each row is held while its own action runs; another row's may run meanwhile.
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    let live = true;
    void window.vunemi.listWatches().then((list) => live && setRows(list)).catch(() => {});
    const off = window.vunemi.onWatches(setRows);
    return () => {
      live = false;
      off();
    };
  }, []);

  const act: WatchAct = (id, fn) => {
    setError(null);
    setBusy((b) => new Set(b).add(id));
    fn()
      .then((result) => {
        if (result === false) setError(t("watches.row.notNow"));
        else if (Array.isArray(result)) setRows(result);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() =>
        setBusy((b) => {
          const next = new Set(b);
          next.delete(id);
          return next;
        }),
      );
  };
  return { rows, error, busy, act };
}

/** The report as a quoted source: the watch and the event's time, which main looks up; the text only to show it here. */
export function watchQuote(watchId: string, e: WatchEventView): WatchQuote {
  return Object.freeze({ version: 1 as const, kind: "watch" as const, watchId, at: e.at, text: e.quote });
}

/** A new conversation with the report quoted in its composer, not sent: the user writes the question. */
async function askAbout(watchId: string, e: WatchEventView): Promise<boolean> {
  await useStore.getState().newSession();
  composerDrafts.change(useStore.getState().sessions.current, "quote", watchQuote(watchId, e));
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>("[data-composer-question]")?.focus());
  return true;
}

function hostOf(url: string | undefined): string {
  if (!url) return "";
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return "";
  }
}

const buttonClass = "inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-50";

/** One watch's row. */
export function WatchRow({ row, busy, act, focused = false, onDeleted }: { row: WatchView; busy: boolean; act: WatchAct; focused?: boolean; onDeleted?: (row: WatchView) => void }) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: "center" });
  }, [focused]);
  const [latest, ...older] = row.events;
  const c = row.candidate;
  const every = row.schedule.kind === "hourly" ? `h${row.schedule.every}` : "daily";
  const ask = (e: WatchEventView) => act(row.id, () => askAbout(row.id, e));
  const event = (e: WatchEventView, i: number) => (
    <li key={`${e.at}-${i}`} className="rounded-lg bg-surface-2 px-2.5 py-2 text-[12px]">
      <div className="text-[11px] text-faint">{when(e.at)}</div>
      <p className="selectable whitespace-pre-line break-words text-fg">{e.text}</p>
      {e.was && <p className="selectable whitespace-pre-line break-words text-muted">{t("watches.row.was", { was: e.was })}</p>}
      {e.now && <p className="selectable whitespace-pre-line break-words text-muted">{t("watches.card.now", { now: e.now })}</p>}
      <button type="button" disabled={busy} onClick={() => ask(e)} className={`mt-1 ${buttonClass}`}>
        <MessageSquare size={12} /> {t("watches.row.ask")}
      </button>
    </li>
  );

  return (
    <li ref={ref} className={`rounded-xl border bg-surface p-3 ${focused ? "border-ember" : "border-line"}`}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13.5px] font-medium text-fg">{row.title}</div>
          <div className="truncate text-[12px] text-muted">{[row.seller || hostOf(row.url), row.when].filter(Boolean).join(" · ")}</div>
          {row.now && <div className="mt-1 text-[12.5px] text-fg">{t("watches.card.now", { now: row.now })}</div>}
          <div className="mt-0.5 text-[11.5px] text-faint">{row.lastCheckAt !== undefined ? t("watches.row.checked", { at: when(row.lastCheckAt) }) : t("watches.row.never")}</div>
          {row.problem && <p className="mt-1 text-[12px] text-danger">{row.problem}</p>}
          {row.doubtful && <p className="mt-1 text-[12px] text-muted">{row.doubtful}</p>}
        </div>
        <Switch on={row.enabled} label={row.title} disabled={busy} onChange={(next) => act(row.id, () => window.vunemi.setWatchEnabled(row.id, next))} />
      </div>

      {c && (
        <div className="mt-2 rounded-lg border border-line p-2.5 text-[12px]">
          <p className="break-words text-fg">{t("watches.row.candidate", { seller: c.seller, name: c.name, now: c.now })}</p>
          <p className="mt-0.5 break-words text-muted">{c.why}</p>
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={busy} onClick={() => act(row.id, () => window.vunemi.acceptWatchCandidate(row.id, c.url))} className="rounded-md border border-line px-2.5 py-1 text-[12px] text-fg hover:bg-surface-2 disabled:opacity-50">
              {t("watches.row.accept")}
            </button>
            <button type="button" disabled={busy} onClick={() => act(row.id, () => window.vunemi.refuseWatchCandidate(row.id, c.url))} className="rounded-md px-2.5 py-1 text-[12px] text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-50">
              {t("watches.row.refuse")}
            </button>
          </div>
        </div>
      )}

      {row.canUndoSwitch && (
        <button type="button" disabled={busy} onClick={() => act(row.id, () => window.vunemi.undoWatchSwitch(row.id))} className={`mt-2 ${buttonClass}`}>
          <Undo2 size={12} /> {t("watches.row.undoSwitch")}
        </button>
      )}

      {latest && <ul className="mt-2 space-y-1.5">{event(latest, 0)}</ul>}
      {older.length > 0 && (
        <details className="mt-1.5">
          <summary className="cursor-pointer text-[11.5px] text-faint hover:text-fg">{t("watches.row.events")}</summary>
          <ul className="mt-1.5 space-y-1.5">{older.map((e, i) => event(e, i + 1))}</ul>
        </details>
      )}

      <div className="mt-2 flex flex-wrap items-center justify-end gap-1">
        <label className="mr-auto inline-flex items-center gap-1.5 text-[11.5px] text-faint">
          {t("watches.row.every")}
          <select
            value={every}
            disabled={busy}
            onChange={(e) => {
              const v = e.target.value;
              if (v === every) return;
              const next: WatchView["schedule"] = v === "daily" ? { kind: "daily", time: DAILY_AT } : { kind: "hourly", every: Number(v.slice(1)) };
              act(row.id, () => window.vunemi.setWatchEvery(row.id, next));
            }}
            className="rounded-md border border-line bg-surface px-1.5 py-0.5 text-[12px] text-fg disabled:opacity-50"
          >
            {HOURS.map((n) => <option key={n} value={`h${n}`}>{t("automations.when.hourly", { count: n })}</option>)}
            {row.schedule.kind === "hourly" && !HOURS.includes(row.schedule.every) && <option value={every}>{row.when}</option>}
            <option value="daily">{row.schedule.kind === "daily" ? row.when : t("automations.when.daily", { time: DAILY_AT })}</option>
          </select>
        </label>
        <button type="button" disabled={busy} onClick={() => act(row.id, () => window.vunemi.runWatch(row.id))} className={buttonClass}>
          <Play size={12} /> {t("automations.runNow")}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            act(row.id, async () => {
              const rows = await window.vunemi.deleteWatch(row.id);
              onDeleted?.(row);
              return rows;
            })
          }
          className={`${buttonClass} hover:text-danger`}
        >
          <Trash2 size={12} /> {t("common.delete")}
        </button>
      </div>
    </li>
  );
}

/** The watches' section: set up from chat, looked after here. */
export function Watches({ heading = "text-[12px] font-medium text-muted" }: { heading?: string }) {
  const { rows, error, busy, act } = useWatches();
  const focus = useStore((s) => s.watchFocus);
  const [deleted, setDeleted] = useState<WatchView | null>(null);
  // The mark is for the visit the notification started.
  useEffect(() => () => useStore.setState({ watchFocus: null }), []);

  return (
    <section aria-labelledby="watches-heading" className="mt-7">
      <h2 id="watches-heading" className={heading}>{t("watches.row.heading")}</h2>
      {rows !== null && rows.length === 0 && !deleted && <p className="mt-2 text-[13px] text-faint">{t("watches.row.empty")}</p>}
      <ul className="mt-2 space-y-2">
        {rows?.map((row) => <WatchRow key={row.id} row={row} busy={busy.has(row.id)} act={act} focused={focus === row.id} onDeleted={setDeleted} />)}
      </ul>
      {deleted && (
        <div role="status" className="mt-2 flex items-center gap-3 rounded-lg bg-surface-2 px-3 py-2 text-[12.5px] text-muted">
          <span className="min-w-0 flex-1 truncate">{t("watches.row.deleted", { title: deleted.title })}</span>
          <button
            type="button"
            onClick={() => {
              setDeleted(null);
              act(deleted.id, () => window.vunemi.undoDeleteWatch());
            }}
            className="shrink-0 rounded-md px-2 py-0.5 font-medium text-fg hover:bg-surface-3"
          >
            {t("common.undo")}
          </button>
        </div>
      )}
      {error && <p role="alert" className="mt-3 text-[12.5px] text-danger">{error}</p>}
    </section>
  );
}
