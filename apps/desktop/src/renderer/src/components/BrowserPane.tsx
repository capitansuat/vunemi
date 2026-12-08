import { BrowserAddressBar } from "./BrowserAddressBar.js";
import { BrowserEnhancements } from "./BrowserEnhancements.js";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Bot, Globe, Hand, Maximize2, Minimize2, Play, Plus, RotateCw, ShieldAlert, X } from "lucide-react";
import { trackStageBounds } from "../lib/browser-layout.js";
import { NativeLayoutBoundary } from "./NativeLayoutBoundary.js";
import { nativeLayout } from "../lib/native-layout.js";
import { awaitingChoice } from "../lib/fold.js";
import { callDetail, toolLabel } from "../lib/labels.js";
import type { EmbeddedTab } from "../../../shared/ipc.js";
import { useStore } from "../store.js";
import { PasskeyBar, SignInAfterBar, SignInButton, SignInEndedBar, SignInRefusedBar, SignInWaitingBar } from "./SignInBars.js";
import { t } from "@vunemi/i18n";

/**
 * The browser inside the Vunemi window. The page itself is a native view the
 * main process lays over the `stage` element; this component draws the
 * chrome around it and reports where the stage is.
 */
export function BrowserPane({ expanded = false, onToggleExpand }: { expanded?: boolean; onToggleExpand?: () => void } = {}) {
  const { embedded, setPaneOpen, running, locale } = useStore();
  const active = embedded.tabs.find((t) => t.id === embedded.activeId) ?? null;
  const stage = useRef<HTMLDivElement>(null);
  const { browser, waiting } = embedded.signIn;
  // After a sign-in ends (Done, or the browser's window closed), one note on that tab until it navigates.
  const [after, setAfter] = useState<{ tabId: string; url: string } | null>(null);
  const waitingFor = useRef<string | null>(null);
  const cancelled = useRef(false);
  useEffect(() => {
    const was = waitingFor.current;
    waitingFor.current = waiting?.tabId ?? null;
    if (waiting) cancelled.current = false;
    if (was && !waiting && !cancelled.current) {
      const tab = embedded.tabs.find((t) => t.id === was);
      if (tab) setAfter({ tabId: was, url: tab.url });
    }
  }, [waiting?.tabId]);
  useEffect(() => {
    if (after && !embedded.tabs.some((t) => t.id === after.tabId && t.url === after.url)) setAfter(null);
  }, [embedded.tabs, after]);

  // Keep the native page glued to the stage.
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el || !active) {
      nativeLayout.clear();
      return;
    }
    const stop = trackStageBounds(el, () => nativeLayout.sample());
    const off = window.vunemi.onEmbeddedLayoutInvalidated(() => nativeLayout.refresh("os-resize"));
    return () => { stop(); off(); nativeLayout.clear(); };
  }, [active?.id]);

  return (
    <aside id="vunemi-browser" aria-label={t("pane.workspace")} className="browser-pane flex min-h-0 min-w-0 flex-col overflow-hidden bg-surface">
      <NativeLayoutBoundary cause="pane" layoutKey={JSON.stringify([
        active?.id, active?.blocked?.host, active?.blocked?.trustable,
        !!(active && waiting?.tabId === active.id && browser), browser,
        active?.passkey, active?.signInRefused, active?.signInEnded,
        !!(active && after?.tabId === active.id), running, locale,
        embedded.nativePasskeys, embedded.nativePhonePasskeys, active?.failure?.kind,
      ])}>
      <div className="drag flex min-h-12 shrink-0 items-end gap-1 px-2 pt-2">
        <div className="scroll-thin flex min-w-0 flex-1 items-end gap-1 overflow-x-auto">
          {embedded.tabs.map((t) => (
            <TabChip key={t.id} tab={t} active={t.id === embedded.activeId} />
          ))}
        </div>
        <button
          type="button"
          aria-label={t("pane.newTab")}
          title={t("pane.newTab")}
          onClick={() =>
            void window.vunemi.embeddedOpen("about:blank").then(() => document.getElementById("vunemi-address")?.focus())
          }
          className="no-drag mb-1 grid size-7 shrink-0 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"
        >
          <Plus size={14} />
        </button>
        <button type="button" onClick={onToggleExpand} aria-label={t(expanded ? "pane.restore" : "pane.expand")}
          title={t(expanded ? "pane.restore" : "pane.expand")} aria-pressed={expanded}
          className="no-drag mb-1 grid size-7 shrink-0 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg">
          {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
        <button
          type="button"
          aria-label={t("pane.closeLabel")}
          title={t("pane.close")}
          onClick={() => setPaneOpen(false)}
          className="no-drag mb-1 grid size-7 shrink-0 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"
        >
          <X size={14} />
        </button>
      </div>

      <Toolbar tab={active} signInBrowser={waiting ? null : browser} />
      <BrowserEnhancements tab={active} />
      <div className="flex shrink-0 flex-wrap items-center border-b border-line"><div className="min-w-0 flex-1"><AgentBar /></div><AutoOpenToggle /></div>
      {active?.blocked && <BlockedBar blocked={active.blocked} />}
      {active?.failure && <div className="no-drag flex shrink-0 items-center gap-2 border-b border-line bg-surface-2 px-3 py-2 text-xs" role="alert">
        <ShieldAlert size={14} className="shrink-0 text-ember" />
        <span className="min-w-0 flex-1">{t(active.failure.kind === "crashed" ? "browser.pageCrashed" : "browser.loadFailed")}</span>
        <button type="button" className="rounded-md border border-line px-2 py-1 hover:bg-surface-3" onClick={() => void window.vunemi.browserAction({ kind: "retry", tabId: active.id }).catch(() => {})}>{t("browser.retry")}</button>
      </div>}

      {active && waiting?.tabId === active.id && browser ? (
        <SignInWaitingBar browser={browser} onCancel={() => (cancelled.current = true)} />
      ) : (
        <>
          {active?.passkey && <PasskeyBar id={active.id} browser={waiting ? null : browser} native={embedded?.nativePasskeys === true} />}
          {active?.signInRefused && <SignInRefusedBar id={active.id} browser={waiting ? null : browser} />}
          {active?.signInEnded && !waiting && browser && <SignInEndedBar id={active.id} browser={browser} />}
          {active && after?.tabId === active.id && <SignInAfterBar onDismiss={() => setAfter(null)} />}
        </>
      )}

      <div ref={stage} data-native-stage={active ? "active" : undefined} aria-busy={active?.loading || undefined} className="relative min-h-0 flex-1 bg-bg">
        {!active && (
          <div className="absolute inset-0 grid place-items-center px-8 text-center">
            <div>
              <div className="mx-auto grid size-10 place-items-center rounded-xl bg-surface-2">
                <Globe size={18} className="text-muted" />
              </div>
              <p className="mt-4 text-[15px] font-medium text-fg">{t("pane.emptyTitle")}</p>
              <p className="mt-1 text-[12px] text-faint">
                {t("pane.emptyBody")}
              </p>
              <button type="button" className="mt-5 inline-flex items-center gap-2 rounded-full border border-line-strong bg-surface px-4 py-2 text-[12px] text-fg hover:bg-surface-2"
                onClick={() => document.getElementById("vunemi-address")?.focus()}><Plus size={13} />{t("pane.startBrowsing")}</button>
            </div>
          </div>
        )}
      </div>
      </NativeLayoutBoundary>
    </aside>
  );
}

/**
 * Why the page is Chromium's error page: it is on a private network. Above
 * the page, since the page is a native view the HTML can't cover.
 */
function BlockedBar({ blocked }: { blocked: NonNullable<EmbeddedTab["blocked"]> }) {
  const openSettings = useStore((s) => s.openSettings);
  return (
    <div className="flex shrink-0 items-start gap-2 border-b border-line bg-surface-2 px-3 py-2 text-[12px] text-fg" role="status">
      <ShieldAlert size={14} className="mt-px shrink-0 text-muted" />
      <span className="min-w-0 flex-1">{t(blocked.trustable ? "pane.blocked" : "pane.blockedOwn", { host: blocked.host })}</span>
      {blocked.trustable && (
        <button
          type="button"
          onClick={() => openSettings("security")}
          className="shrink-0 rounded-md border border-line-strong bg-surface px-2.5 py-0.5 text-[12px] font-medium hover:bg-bg"
        >
          {t("pane.openSettings")}
        </button>
      )}
    </div>
  );
}

/** Who has the page right now, and what the agent is doing on it. */
function AutoOpenToggle() {
  const { browserAutoOpen, setBrowserAutoOpen } = useStore();
  return (
    <label className="no-drag flex shrink-0 items-center gap-1.5 px-3 py-2 text-[11.5px] text-muted" title={t("pane.autoOpenHint")}>
      <input type="checkbox" checked={browserAutoOpen} onChange={(e) => setBrowserAutoOpen(e.target.checked)} className="accent-ember" />
      {t("pane.autoOpen")}
    </label>
  );
}

/**
 * Above the composer while the agent uses the browser with the panel closed:
 * what it is looking at, and a way to watch.
 */
export function BackgroundBrowsing() {
  const { embedded, paneOpen, running, setPaneOpen } = useStore();
  const tab = embedded.tabs.find((t) => t.agent && t.id === embedded.activeId) ?? embedded.tabs.find((t) => t.agent);
  if (paneOpen || !running || !tab) return null;
  return (
    <div className="mx-auto mb-2 flex w-full max-w-3xl items-center gap-2 px-4 text-[12.5px] text-muted" role="status">
      <Globe size={13} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate">{t("pane.background", { title: tab.title })}</span>
      <button type="button" onClick={() => setPaneOpen(true)} className="shrink-0 rounded-md px-2 py-0.5 text-[12px] text-fg hover:bg-surface-2">
        {t("pane.watch")}
      </button>
    </div>
  );
}

function AgentBar() {
  const { running, paused, pause, resume } = useStore();
  const current = useStore((s) => {
    const run = s.runs.at(-1);
    if (!run || run.status !== "running") return null;
    const calls = run.steps.flatMap((st) => st.calls);
    const c = calls.findLast((c) => c.status === "running" || c.status === "proposed" || c.status === "awaiting");
    if (!c) return t("pane.thinking");
    const d = callDetail(c);
    return `${toolLabel(c.tool, c.status)}${d ? ` · ${d}` : ""}`;
  });
  // A question or cards on screen: the task is not working, it waits for a pick.
  const choosing = useStore((s) => awaitingChoice(s.runs));
  if (!running) return null;

  return (
    <div
      className={`flex h-9 shrink-0 items-center gap-2 border-b px-3 text-[12px] ${
        paused ? "border-ok/30 bg-ok/10 text-fg" : "border-ember/30 bg-ember-soft text-fg"
      }`}
      role="status"
    >
      {paused ? (
        <>
          <Hand size={13} className="shrink-0 text-ok" />
          <span className="min-w-0 flex-1 truncate">
            <b className="font-medium">{t("pane.youHaveControl")}</b> <span className="text-muted">{t("pane.agentWaiting")}</span>
          </span>
          <button
            type="button"
            onClick={() => void resume()}
            className="flex shrink-0 items-center gap-1 rounded-md bg-fg px-2.5 py-1 text-[12px] font-medium text-bg hover:opacity-90"
          >
            <Play size={11} fill="currentColor" /> {t("composer.resume")}
          </button>
        </>
      ) : (
        <>
          <span className="relative flex size-2 shrink-0">
            <span className="absolute inset-0 animate-ping rounded-full bg-ember opacity-60 motion-reduce:animate-none" />
            <span className="relative size-2 rounded-full bg-ember" />
          </span>
          <span className="min-w-0 flex-1 truncate">
            {choosing ? <b className="font-medium">{t("pane.awaitingChoice")}</b>
              : <><b className="font-medium">{t("pane.agentWorking")}</b> <span className="text-muted">· {current}</span></>}
          </span>
          <button
            type="button"
            onClick={() => void pause()}
            title={t("pane.takeControlHint")}
            className="flex shrink-0 items-center gap-1 rounded-md border border-line-strong bg-surface px-2.5 py-1 text-[12px] font-medium hover:bg-surface-2"
          >
            <Hand size={12} /> {t("pane.takeControl")}
          </button>
        </>
      )}
    </div>
  );
}

function TabChip({ tab, active }: { tab: EmbeddedTab; active: boolean }) {
  return (
    <div
      className={`no-drag group flex h-8 w-[168px] min-w-[96px] shrink items-center gap-1.5 rounded-t-xl border border-transparent pl-2.5 pr-1 text-[12px] ${
        active ? "bg-bg text-fg shadow-sm !border-line" : "text-muted hover:bg-surface-2"
      }`}
    >
      <button
        type="button"
        onClick={() => void window.vunemi.embeddedActivate(tab.id)}
        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        aria-current={active ? "page" : undefined}
        title={`${tab.title} · ${t(tab.ownership === "research" ? "browser.researchTab" : "browser.userTab")}`}
      >
        {tab.loading ? (
          <span className="size-3 shrink-0 animate-spin rounded-full border-[1.5px] border-line-strong border-t-ember motion-reduce:animate-none" />
        ) : tab.ownership === "research" ? (
          <Bot size={12} className="shrink-0 text-ember" />
        ) : tab.favicon && tab.favicon.length <= 65536 && /^data:image\/png;base64,[a-z0-9+/=]+$/i.test(tab.favicon) ? (
          <img src={tab.favicon} alt="" aria-hidden="true" className="size-3 shrink-0 object-contain" />
        ) : (
          <Globe size={12} className="shrink-0 text-faint" />
        )}
        <span className="min-w-0 flex-1 truncate">{tab.title}</span>
        <span className="shrink-0 rounded bg-surface-2 px-1 text-[9px] text-faint">{t(tab.ownership === "research" ? "browser.researchTab" : "browser.userTab")}</span>
      </button>
      <button
        type="button"
        aria-label={t("pane.closeTab", { title: tab.title })}
        onClick={() => void window.vunemi.embeddedClose(tab.id)}
        className="grid size-5 shrink-0 place-items-center rounded text-faint opacity-0 hover:bg-surface-3 hover:text-fg group-hover:opacity-100 focus-visible:opacity-100"
      >
        <X size={11} />
      </button>
    </div>
  );
}

function Toolbar({ tab, signInBrowser }: { tab: EmbeddedTab | null; signInBrowser: string | null }) {
  const nav = (action: "back" | "forward" | "reload" | "stop") => tab && void window.vunemi.embeddedHistory(tab.id, action);
  const iconBtn = "grid size-7 shrink-0 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-35 disabled:hover:bg-transparent";
  return <div className="browser-toolbar flex min-h-12 shrink-0 flex-wrap items-center gap-1 border-b border-line bg-bg px-2 py-1.5">
    <NativeLayoutBoundary cause="toolbar" layoutKey={JSON.stringify([signInBrowser, tab?.signInRefused, /^https?:/i.test(tab?.url ?? "")])}>
      <button type="button" aria-label={t("pane.back")} disabled={!tab?.canGoBack} onClick={() => nav("back")} className={iconBtn}><ArrowLeft size={15} /></button>
      <button type="button" aria-label={t("pane.forward")} disabled={!tab?.canGoForward} onClick={() => nav("forward")} className={iconBtn}><ArrowRight size={15} /></button>
      <button type="button" aria-label={tab?.loading ? t("composer.stop") : t("pane.reload")} disabled={!tab} onClick={() => nav(tab?.loading ? "stop" : "reload")} className={iconBtn}>{tab?.loading ? <X size={15} /> : <RotateCw size={14} />}</button>
      <BrowserAddressBar tab={tab} />
      <SignInButton tab={tab} browser={signInBrowser} />
    </NativeLayoutBoundary>
  </div>;
}
