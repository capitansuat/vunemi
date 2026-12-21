import { BrowserKeyboardBridge } from "./components/BrowserKeyboardBridge.js";
import { BrowserSelectionBridge } from "./components/BrowserSelectionBridge.js";
import { NativeLayoutBoundary } from "./components/NativeLayoutBoundary.js";
import { RecoveryActions } from "./components/RecoveryActions.js";
import { taskSummary } from "./lib/task-summary.js";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowLeft, BookMarked, Bug, TriangleAlert, Lock, MessageSquare, Minimize2, PanelLeftClose, PanelLeftOpen, PanelRight, Settings2, SquarePen, CalendarClock, Trash2, Users } from "lucide-react";
import { MemoryView } from "./components/MemoryView.js";
import { AutomationsView } from "./components/AutomationsView.js";
import { MeetingsView } from "./components/MeetingsView.js";
import { BackgroundBrowsing, BrowserPane } from "./components/BrowserPane.js";
import { BrowserWorkspace } from "./components/BrowserWorkspace.js";
import { PicturePane } from "./components/PicturePane.js";
import { SitePane } from "./components/SitePane.js";
import { Composer } from "./components/Composer.js";
import { EngineBanner, EngineSetup } from "./components/EngineSetup.js";
import { ModelPicker } from "./components/ModelPicker.js";
import { Mochi } from "./components/Mochi.js";
import { SessionsNav } from "./components/SessionsNav.js";
import { SettingsView } from "./components/SettingsView.js";
import { useShallow } from "zustand/react/shallow";
import { createEventBatcher, schedulePresentation } from "./lib/event-batcher.js";
import { nearBottom } from "./lib/task-summary.js";
import { Turn } from "./components/Turn.js";
import { openReplies, runStats } from "./lib/fold.js";
import type { LedgerKind } from "@vunemi/agent-core";
import { available, GOALS, IDEAS, PROJECT_GOALS, PROJECT_IDEAS, switchable } from "./lib/suggestions.js";
import { usePlatform } from "./lib/platform.js";
import { ICONS } from "./components/ConnectionsView.js";
import { formatTokens } from "./lib/labels.js";
import { clock, dayLabel } from "./lib/time.js";
import { startTaskPermissionsWatch, useStore, type View } from "./store.js";
import { t } from "@vunemi/i18n";
import type { UpdateStatus } from "../../shared/ipc.js";
import { UpdateAction } from "./components/UpdateAction.js";


/** What navigator.getBattery() gives; not in every DOM typing. */
interface BatteryLike extends EventTarget { level: number }

export function App() {
  const { hasRuns, pendingStart, ingest, refreshProviders, setEmbedded, setQueue, setSessions, setArtefacts, setEngine, refreshEngine } = useStore(useShallow(s => ({ hasRuns: s.runs.length > 0, pendingStart: s.pendingStart, ingest: s.ingest, refreshProviders: s.refreshProviders, setEmbedded: s.setEmbedded, setQueue: s.setQueue, setSessions: s.setSessions, setArtefacts: s.setArtefacts, setEngine: s.setEngine, refreshEngine: s.refreshEngine, locale: s.locale })));
  const navFolded = useStore(s => s.navFolded);
  const locale = useStore(s => s.locale);
  const showPane = useStore((s) => s.paneOpen);
  const viewer = useStore((s) => s.viewer);
  const preview = useStore((s) => s.preview);
  const view = useStore((s) => s.view);

  // A watch's notification opens its row; and the battery's level, which only this window can read, tells the
  // watches whether a model may be started (not on battery below 20%).
  useEffect(() => {
    const offWatch = window.vunemi.onWatchOpen((id) => useStore.getState().openWatch(id));
    // One asked for before this page was listening (a cold start from a notification).
    void window.vunemi.takeWatchOpen().then((id) => id && useStore.getState().openWatch(id)).catch(() => {});
    let battery: BatteryLike | null = null;
    const tell = () => window.vunemi.sendBattery(battery ? battery.level : null);
    void (navigator as Navigator & { getBattery?: () => Promise<BatteryLike> }).getBattery?.()
      .then((b) => {
        battery = b;
        b.addEventListener("levelchange", tell);
        tell();
      })
      .catch(() => {});
    return () => {
      offWatch();
      battery?.removeEventListener("levelchange", tell);
    };
  }, []);

  useEffect(() => {
    // Once the model is known, a meeting Vunemi quit during can be finished and summarised.
    void refreshProviders().finally(() => void window.vunemi.meetingsRecover(useStore.getState().model));
    // Subscribed here, not in the pane, so a tab the agent opens can bring
    // the closed pane up.
    void window.vunemi.getEmbedded().then(setEmbedded);
    const offNativeRecipes = useStore.getState().watchNativeRecipes();
    const offTaskPermissions = startTaskPermissionsWatch();
    const offEmbedded = window.vunemi.onEmbeddedState(setEmbedded);
    const presentation = createEventBatcher(ingest, schedulePresentation, useStore.getState().ingestReads);
    const offEvents = window.vunemi.onEvent(presentation.push);
    let receivedArtefacts = false;
    const offArtefacts = window.vunemi.onArtefacts(rows => { receivedArtefacts = true; setArtefacts(rows); });
    void window.vunemi.listArtefacts().then(rows => { if (!receivedArtefacts) setArtefacts(rows); }).catch(() => {});
    // The queue lives in main, so a window reload finds it still there.
    void window.vunemi.listQueued().then(setQueue);
    const offQueue = window.vunemi.onQueue(setQueue);
    void window.vunemi.listSessions().then((list) => {
      setSessions(list);
      // After a crash, come back to the task it cut short, unless a conversation is already open.
      const cut = list.sessions.find((s) => s.interrupted);
      const fresh = !list.sessions.some((s) => s.id === list.current);
      if (cut && fresh) void useStore.getState().openSession(cut.id).catch(() => {});
    });
    const offSessions = window.vunemi.onSessions(list => { presentation.flush(); setSessions(list); });
    void refreshEngine();
    void useStore.getState().refreshLibrary();
    const offEngine = window.vunemi.onEngine(setEngine);
    return () => {
      offTaskPermissions();
      offNativeRecipes();
      offEngine();
      offEmbedded();
      offEvents();
      presentation.dispose();
      offArtefacts();
      offQueue();
      offSessions();
    };
  }, [ingest, refreshProviders, setEmbedded, setQueue, setSessions, setArtefacts, setEngine, refreshEngine]);

  return (
    <div className="flex h-full">
      <NativeLayoutBoundary cause="app" layoutKey={JSON.stringify([navFolded, view, showPane, !!viewer, !!preview, locale])}>
      <BrowserKeyboardBridge />
      <BrowserSelectionBridge />
      <Sidebar />
      <BrowserWorkspace enabled={view === "chat" && showPane && !viewer && !preview}
        renderBrowser={(expanded, onToggleExpand) => <BrowserPane expanded={expanded} onToggleExpand={onToggleExpand} />}>
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-bg">
          <DebugPortWarning />
          {view === "chat" ? <TopBar /> : <PageBar />}
          {view === "memory" ? (
            <MemoryView />
          ) : view === "meetings" ? (
            <MeetingsView />
          ) : view === "automations" ? (
            <AutomationsView />
          ) : view === "settings" ? (
            <SettingsView />
          ) : (
            <>
              {!hasRuns && !pendingStart ? <Empty /> : <Conversation />}
              <div className="browser-composer mx-auto w-full max-w-[760px] shrink-0 px-6 pb-5">
                <EngineBanner />
                <BackgroundBrowsing />
                <Composer />
              </div>
            </>
          )}
        </main>
        {/* The browser belongs to the conversation; Settings and what Vunemi made get the whole window. */}
        {/* A picture opened from a card sits where the browser would; closing it brings the browser back. */}
        {view === "chat" && (viewer ? <PicturePane /> : preview ? <SitePane /> : null)}
      </BrowserWorkspace>
      </NativeLayoutBoundary>
    </div>
  );
}

/** Always on screen while remote debugging is open: another program could be answering the cards. */
function DebugPortWarning() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    void window.vunemi.debugPortOpen().then(setOpen, () => setOpen(false));
  }, []);
  if (!open) return null;
  return (
    <div role="alert" className="border-b border-danger/40 bg-danger/10 px-4 py-1.5 text-[12px] text-danger">
      {t("app.debugPort.warning")}
    </div>
  );
}

/**
 * Kept short on purpose: the conversation, what it made, and the projects
 * it happened in. Everything else — connections, the vault, the outbox, the
 * activity log — lives in Settings. Folds down to a strip of icons.
 */
function Sidebar() {
  const { newSession, running, navFolded, setNavFolded } = useStore(useShallow(s => ({ newSession: s.newSession, running: s.running, navFolded: s.navFolded, setNavFolded: s.setNavFolded, locale: s.locale })));
  // The Automations page exists only in a build with the library switched on.
  const library = useStore((s) => s.library?.enabled === true);
  if (navFolded) {
    return (
      <aside className="drag flex w-[60px] shrink-0 flex-col items-center border-r border-line bg-surface">
        {/* Space for the macOS traffic lights. */}
        <div className="h-[52px]" />
        <div className="no-drag flex flex-col items-center gap-1">
          <IconButton label={t("app.nav.unfold")} icon={PanelLeftOpen} onClick={() => setNavFolded(false)} />
          <IconButton label={t("app.newSession")} icon={SquarePen} onClick={() => void newSession()} disabled={running} />
          <ViewButton view="chat" label={t("app.nav.chat")} icon={MessageSquare} folded />
          <ViewButton view="memory" label={t("app.nav.memory")} icon={BookMarked} folded />
          <ViewButton view="meetings" label={t("app.nav.meetings")} icon={Users} folded />
          {library && <ViewButton view="automations" label={t("app.nav.automations")} icon={CalendarClock} folded />}
        </div>
        <div className="no-drag mt-auto flex flex-col items-center gap-1 pb-4">
          <IconButton label={t("app.reportProblem")} icon={Bug} onClick={() => void window.vunemi.reportProblem()} />
          <ViewButton view="settings" label={t("app.nav.settings")} icon={Settings2} folded />
        </div>
      </aside>
    );
  }
  return (
    <aside className="drag flex w-[232px] shrink-0 flex-col border-r border-line bg-surface">
      {/* Space for the macOS traffic lights. */}
      <div className="h-[52px]" />
      <div className="flex items-center gap-2 pb-4 pl-4 pr-2">
        <div className="grid size-7 place-items-center rounded-lg bg-ember-soft">
          <Mochi size={18} className="text-ember" />
        </div>
        <span className="flex-1 text-[15px] font-semibold tracking-tight text-fg">Vunemi</span>
        <div className="no-drag">
          <IconButton label={t("app.nav.fold")} icon={PanelLeftClose} onClick={() => setNavFolded(true)} />
        </div>
      </div>

      <div className="no-drag px-2.5">
        <button
          type="button"
          onClick={() => void newSession()}
          disabled={running}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] text-fg transition-colors hover:bg-surface-2 disabled:opacity-50"
        >
          <SquarePen size={14} className="text-muted" />
          {t("app.newSession")}
        </button>
      </div>

      <div className="no-drag mt-3 px-2.5">
        <ViewButton view="chat" label={t("app.nav.chat")} icon={MessageSquare} />
        <ViewButton view="memory" label={t("app.nav.memory")} icon={BookMarked} />
        <ViewButton view="meetings" label={t("app.nav.meetings")} icon={Users} />
        {library && <ViewButton view="automations" label={t("app.nav.automations")} icon={CalendarClock} />}
      </div>

      <SessionsNav />

      <div className="no-drag flex items-center gap-1 border-t border-line px-2.5 pt-2">
        <div className="min-w-0 flex-1">
          <ViewButton view="settings" label={t("app.nav.settings")} icon={Settings2} />
        </div>
        <IconButton label={t("app.reportProblem")} icon={Bug} onClick={() => void window.vunemi.reportProblem()} />
      </div>
      <AppVersion />
    </aside>
  );
}

/** Which Vunemi this is, so nobody has to guess after an update, and whether a newer one is out. */
function AppVersion() {
  const [version, setVersion] = useState<string | null>(null);
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  useEffect(() => {
    void window.vunemi.appVersion().then(setVersion, () => setVersion(null));
    void window.vunemi.updatesStatus().then(setUpdate, () => setUpdate(null));
    return window.vunemi.onUpdates(setUpdate);
  }, []);
  const offer = update && ["available", "downloading", "ready", "failed"].includes(update.phase) ? update.offer : null;
  return (
    <div className="px-4 pb-4 pt-1.5 pl-[42px] text-[11px] text-faint">
      {offer && update && (
        <details className="no-drag mb-2 rounded-lg border border-line bg-surface px-2.5 py-2 text-[12px] text-fg">
          <summary className="cursor-pointer font-medium">{t("updates.available", { version: offer.version })}</summary>
          {offer.notes.length > 0 && (
            <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-muted">
              {offer.notes.map((note) => <li key={note}>{note}</li>)}
            </ul>
          )}
          <UpdateAction status={update} />
        </details>
      )}
      <div className="selectable tabular-nums">{version ? `Vunemi ${version}` : "\u00a0"}</div>
    </div>
  );
}

function IconButton({ label, icon: Icon, onClick, disabled }: { label: string; icon: typeof BookMarked; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className="grid size-8 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-50"
    >
      <Icon size={15} />
    </button>
  );
}

function ViewButton({
  view,
  label,
  icon: Icon,
  folded = false,
}: {
  view: View;
  label: string;
  icon: typeof BookMarked;
  folded?: boolean;
}) {
  const { view: current, setView } = useStore(useShallow(s => ({ view: s.view, setView: s.setView, locale: s.locale })));
  const on = current === view;
  if (folded) {
    return (
      <button
        type="button"
        onClick={() => setView(view)}
        aria-current={on ? "page" : undefined}
        aria-label={label}
        title={label}
        className={`grid size-8 place-items-center rounded-lg transition-colors ${on ? "bg-surface-2 text-ember" : "text-muted hover:bg-surface-2 hover:text-fg"}`}
      >
        <Icon size={15} />
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={() => setView(view)}
      aria-current={on ? "page" : undefined}
      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] transition-colors ${
        on ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2 hover:text-fg"
      }`}
    >
      <Icon size={14} className={on ? "text-ember" : "text-muted"} />
      {label}
    </button>
  );
}

function TopBar() {
  const { context, used, parts } = useStore(useShallow(s => {
    const last = s.runs.at(-1);
    const stats = last ? runStats(last) : null;
    const compacted = last?.compaction?.status === "done" ? last.compaction.after : null;
    return { context: s.context, used: compacted ?? stats?.lastPromptTokens ?? s.context?.estimate ?? null, parts: compacted === null ? stats?.lastParts ?? null : null, locale: s.locale };
  }));

  return (
    <header className="drag flex h-[52px] shrink-0 items-center gap-3 border-b border-line px-4">
      <ModelPicker />
      {/* The promise that matters most, one hover away instead of a paragraph in the sidebar. */}
      <span role="img" tabIndex={0} aria-label={t("app.local")} title={t("app.local")} className="no-drag grid size-7 place-items-center rounded-md text-faint hover:text-muted focus-visible:text-muted">
        <Lock size={13} />
      </span>
      <div className="flex-1" />
      {used !== null && <ContextMeter used={used} budget={context?.window ?? 32_768} known={context?.known ?? false} parts={parts} />}
      <PaneToggle />
    </header>
  );
}

/** Above Settings and what Vunemi made: the way back, in words, and Esc does the same. */
function PageBar() {
  const setView = useStore((s) => s.setView);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // A field or an open dialog keeps its own Escape.
      if (document.querySelector("[role=dialog]") || (e.target instanceof HTMLElement && e.target.closest("input, textarea, select"))) return;
      setView("chat");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setView]);
  return (
    <header className="drag flex h-[52px] shrink-0 items-center border-b border-line px-4">
      <button
        type="button"
        onClick={() => setView("chat")}
        className="no-drag inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[13px] text-muted transition-colors hover:bg-surface-2 hover:text-fg"
      >
        <ArrowLeft size={14} />
        {t("app.nav.back")}
      </button>
    </header>
  );
}

function PaneToggle() {
  const { paneOpen, setPaneOpen } = useStore(useShallow(s => ({ paneOpen: s.paneOpen, setPaneOpen: s.setPaneOpen, locale: s.locale })));
  return (
    <button
      type="button"
      aria-label={paneOpen ? t("app.pane.hide") : t("app.pane.show")}
      aria-pressed={paneOpen}
      title={paneOpen ? t("app.pane.hide") : t("app.pane.show")}
      onClick={() => setPaneOpen(!paneOpen)}
      className={`no-drag grid size-7 place-items-center rounded-md transition-colors hover:bg-surface-2 ${
        paneOpen ? "text-fg" : "text-muted"
      }`}
    >
      <PanelRight size={15} />
    </button>
  );
}

const PART_ORDER: readonly LedgerKind[] = ["system", "instructions", "tools", "conversation", "toolOutputs", "images"];

/** The last request part by part, largest first: where the context goes. */
function partLines(parts: Partial<Record<LedgerKind, number>> | null): string[] {
  if (!parts) return [];
  const lines = PART_ORDER.flatMap((kind) => (parts[kind] ? [[kind, parts[kind]!] as const] : []))
    .sort((a, b) => b[1] - a[1])
    .map(([kind, n]) => `  ${t(`context.parts.${kind}`)}: ${formatTokens(n)}`);
  return lines.length ? ["", `${t("context.lastRequest")}:`, ...lines] : [];
}

function ContextMeter({ used, budget, known, parts }: { used: number; budget: number; known: boolean; parts: Partial<Record<LedgerKind, number>> | null }) {
  const running = useStore((s) => s.running);
  const hasRuns = useStore((s) => s.runs.length > 0);
  const compactNow = useStore((s) => s.compactNow);
  const [busy, setBusy] = useState(false);
  const ratio = Math.min(used / budget, 1);
  const tone = ratio > 0.8 ? "bg-danger" : ratio > 0.5 ? "bg-warn" : "bg-ok";
  const title = [t("app.context", { used, budget }), known ? null : t("context.estimated", { budget }), ...partLines(parts)].filter((line) => line !== null).join("\n");
  return (
    <div className="no-drag flex shrink-0 items-center gap-2 text-[11.5px] text-faint" title={title}>
      <span className="whitespace-nowrap tabular-nums">
        {formatTokens(used)} / {formatTokens(budget)}
      </span>
      <div className="h-1 w-16 overflow-hidden rounded-full bg-surface-3">
        <div className={`h-full rounded-full ${tone} transition-all`} style={{ width: `${Math.max(ratio * 100, 2)}%` }} />
      </div>
      <button
        type="button"
        disabled={running || busy || !hasRuns}
        onClick={() => {
          setBusy(true);
          void compactNow().finally(() => setBusy(false));
        }}
        aria-label={t("context.compactNow")}
        title={`${t("context.compactNow")} — ${t("context.compactHint")}`}
        className="grid size-6 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-40"
      >
        <Minimize2 size={13} />
      </button>
    </div>
  );
}

export function Conversation() {
  const runs = useStore((s) => s.runs);
  const running = useStore(s=>s.running);
  const activeRun = useStore(s=>s.activeRun);
  const replies = openReplies(runs);
  const recoveryRun = runs.at(-1)?.runId;
  const tasks = useStore(s => s.tasks);
  const conversationId = useStore(s => s.sessions.current);
  const taskByRun = useMemo(() => new Map(tasks.map(task => [task.activeRunId, task])), [tasks]);
  const pendingStart = useStore((s) => s.pendingStart);
  const stop = useStore((s) => s.stop);
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const content = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);

  const follow = () => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  };
  useLayoutEffect(() => { pinned.current = true; setFollowing(true); follow(); }, [conversationId]);
  useEffect(() => {
    if (!content.current) return;
    const observer = new ResizeObserver(follow);
    observer.observe(content.current);
    return () => observer.disconnect();
  }, []);

  // Follow new output, unless the user has scrolled up to read.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  });

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
    <div
      ref={scroller}
      tabIndex={0}
      role="region"
      aria-label={t("app.nav.chat")}
      onScroll={(e) => {
        const el = e.currentTarget;
        pinned.current = nearBottom(el);
        setFollowing(pinned.current);
      }}
      className="scroll-thin min-h-0 flex-1 overflow-y-auto outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ember"
    >
      <div ref={content} className="mx-auto max-w-[760px] space-y-9 px-6 pt-8 pb-10">
        {runs.map((r) => (
          <Turn key={r.runId} run={r} active={running && activeRun?.sessionId===conversationId && activeRun.runId===r.runId && r===runs.at(-1)} task={taskByRun.get(r.runId)} recovery={r.runId === recoveryRun} {...(replies?.runId === r.runId && { replies: replies.options })} />
        ))}
        {pendingStart && <section className="space-y-4">
          <div className="flex justify-end">
            <div className="selectable max-w-[80%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-surface-3 px-4 py-3 text-[13px] text-fg">{pendingStart.goal}</div>
          </div>
          <div role="status" className="flex items-center gap-2 text-[12px] text-muted">
            <span className="size-2 animate-pulse rounded-full bg-ember" />{t("callStatus.proposed")}
            <button type="button" onClick={() => void stop()} className="ml-2 text-faint underline hover:text-fg">{t("composer.stop")}</button>
          </div>
        </section>}
        {!runs.some(r => r.runId === recoveryRun && taskByRun.has(r.runId) && taskSummary(taskByRun.get(r.runId)!).show) && <RecoveryActions standalone />}
      </div>
    </div>
    {!following && <button type="button" onClick={() => { pinned.current = true; setFollowing(true); follow(); }} className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-line-strong bg-surface px-3.5 py-2 text-[12px] text-fg shadow-sm hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ember"><ArrowDown size={13} aria-hidden="true" />{t("chatTask.jump")}</button>}
    </div>
  );
}


function Empty() {
  const { send, suggest, model, providers, engine, sessions, openConnection, openAutomations } = useStore();
  const library = useStore((s) => s.library);
  const project = sessions.projects.find((p) => p.id === sessions.project) ?? null;
  // Which connections are switched on; suggestions that need one wait for it.
  const [ready, setReady] = useState<Set<string> | null>(null);
  // Which system this is: what it can never switch on isn't offered.
  const platform = usePlatform();
  // An idea starts a task at once: one click, one task.
  const [sent, setSent] = useState(false);
  useEffect(() => {
    let live = true;
    void window.vunemi.connectionsOn().then(
      (ids) => { if (live) setReady(new Set(ids)); },
      () => { if (live) setReady(new Set()); },
    );
    return () => { live = false; };
  }, []);
  const goals = available(project ? PROJECT_GOALS : GOALS, ready);
  const ideas = available(project ? PROJECT_IDEAS : IDEAS, ready);
  const discover = project ? [] : switchable(ready, platform?.features ?? null);
  // One recipe of each kind; the page has the rest.
  const recipes = project || !library?.enabled ? [] : library.recipes.filter((r, i, all) => all.findIndex((o) => o.category === r.category) === i).slice(0, 3);
  // No model anywhere: getting one is the only useful thing on this screen.
  const setup = providers !== null && providers.every((p) => p.models.length === 0) && engine?.available === true;
  return (
    // Auto margins centre it when it fits and let it scroll when the model list does not.
    <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-6 py-8 scroll-thin">
      <div className="mt-auto grid size-12 shrink-0 place-items-center rounded-2xl bg-ember-soft">
        <Mochi size={30} className="text-ember" />
      </div>
      <h1 className="mt-4 text-[22px] font-semibold tracking-tight text-fg">
        {setup ? t("engine.setup.title") : project ? project.name : t("app.empty.title")}
      </h1>
      <p className="mt-1.5 max-w-sm text-center text-[13.5px] text-muted">
        {setup ? t("engine.setup.body") : project ? t("app.projects.emptyBody", { folder: project.folder }) : t("app.empty.body")}
      </p>
      {!setup && project?.missing && (
        <p className="mt-2 max-w-sm text-center text-[12.5px] text-warn">{t("app.projects.missingBody")}</p>
      )}
      {setup ? (
        <div className="mb-auto mt-6 flex w-full justify-center">
          <EngineSetup intro={false} />
        </div>
      ) : (
      <div className="mb-auto mt-6 flex w-full max-w-lg flex-col gap-5">
        {goals.length > 0 && (
          <section aria-labelledby="empty-goals">
            <h2 id="empty-goals" className="text-center text-[12px] font-medium text-muted">{t("app.goalsTitle")}</h2>
            <p className="mt-0.5 text-center text-[11.5px] text-faint">{t("app.goalsHint")}</p>
            <div className="mt-2 flex flex-wrap justify-center gap-2">
              {goals.map(({ key }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => suggest(t(key))}
                  className="rounded-full border border-line bg-surface px-3.5 py-1.5 text-[13px] text-muted transition-colors hover:border-line-strong hover:text-fg"
                >
                  {t(key)}
                </button>
              ))}
            </div>
          </section>
        )}
        <section aria-labelledby="empty-ideas">
          <h2 id="empty-ideas" className="text-center text-[12px] font-medium text-muted">{t("app.ideasTitle")}</h2>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            {ideas.map(({ key }) => (
              <button
                key={key}
                type="button"
                disabled={!model || sent}
                onClick={() => {
                  setSent(true);
                  void send(t(key)).catch(() => setSent(false));
                }}
                className="rounded-full border border-line bg-surface px-3.5 py-1.5 text-[13px] text-muted transition-colors hover:border-line-strong hover:text-fg disabled:opacity-50"
              >
                {t(key)}
              </button>
            ))}
          </div>
        </section>
        {recipes.length > 0 && (
          <section aria-labelledby="empty-recipes">
            <h2 id="empty-recipes" className="text-center text-[12px] font-medium text-muted">{t("automations.page.title")}</h2>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {recipes.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => openAutomations(r.id)}
                  className="flex items-start gap-2 rounded-xl border border-line bg-surface px-3 py-2.5 text-left text-[12.5px] leading-snug text-muted transition-colors hover:border-line-strong hover:text-fg"
                >
                  <CalendarClock size={15} className="mt-px shrink-0 text-ember" />
                  <span>{r.title}</span>
                </button>
              ))}
            </div>
            <div className="mt-1.5 text-center">
              <button type="button" onClick={() => openAutomations()} className="rounded-md px-2 py-0.5 text-[12px] text-faint hover:text-fg">
                {t("automations.page.seeAll")}
              </button>
            </div>
          </section>
        )}
        {discover.length > 0 && (
          <section aria-labelledby="empty-discover">
            <h2 id="empty-discover" className="text-center text-[12px] font-medium text-muted">{t("app.discover.title")}</h2>
            <p className="mt-0.5 text-center text-[11.5px] text-faint">{t("app.discover.hint")}</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {discover.map(({ id, key }) => {
                const Icon = ICONS[id];
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => openConnection(id)}
                    className="flex items-start gap-2 rounded-xl border border-line bg-surface px-3 py-2.5 text-left text-[12.5px] leading-snug text-muted transition-colors hover:border-line-strong hover:text-fg"
                  >
                    {Icon && <Icon size={15} className="mt-px shrink-0 text-ember" />}
                    <span>{t(key)}</span>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>
      )}
    </div>
  );
}
