/**
 * Reads one public page for a watch, in a hidden window of its own: opens the
 * address, waits for it to settle, looks, and closes. It never clicks or
 * types, and the page gets nothing: its own session without the user's
 * sign-ins, the request guard, sandboxed, no permission, download, popup,
 * dialog or form. One page at a time, 30 seconds at most.
 */

import { app, BrowserWindow, session, WebContentsView, type Debugger, type OnBeforeRequestListenerDetails, type Session, type WebContents } from "electron";
import { checkNavigation, markdownOf, safeHost, type TrustedSites } from "@vunemi/browser";
import { DIRECT_CONNECTIONS } from "../../shared/direct-connections.js";
import { secureWebSession } from "../web-session.js";
import { PAGE_SCRIPT, type PageScriptResult } from "./page-script.js";
import type { PageData } from "./product.js";
import { judge } from "./reading.js";
import { MAX_URL } from "./structured.js";

const PARTITION = "persist:vunemi-watch";
/** Apart from the page's own code, and from the pane's pointer. */
const WORLD_ID = 1918;
const READ_MS = 30_000;
/** After this, a page that is there but still waits for something is read as it is. */
const LOAD_MS = 20_000;
const SETTLE_MS = 2_500;
const SIZE = { width: 1200, height: 900 };
/**
 * Added to each page's own policy. Electron has no setting against
 * window.print(), whose dialog would come up from a window nobody sees;
 * without allow-modals it does nothing. Nor can the page send a form, open a
 * window or start a download.
 */
const PAGE_POLICY = "sandbox allow-scripts allow-same-origin";
/** The same for what else could bring up a question of the system's; a frame can't be given back what its page was denied. */
const NO_FEATURES = ["publickey-credentials-get", "publickey-credentials-create", "otp-credentials", "identity-credentials-get", "usb", "hid", "serial", "bluetooth", "camera", "microphone", "geolocation"].map((f) => `${f}=()`).join(", ");
/**
 * The request guard sees what goes over HTTP and WebSocket. These make
 * connections of their own, to any address: WebRTC over TCP even with its UDP
 * switched off, and WebTransport. So no page has them. The preload takes them
 * from each frame; closeOff from a frame's first, empty document, which has
 * no preload, and from workers.
 */
const NONE_IN_WINDOWS = `for (const name of ${JSON.stringify(DIRECT_CONNECTIONS)}) delete globalThis[name];`;
/** A worker gets its own later than this runs, so here the name is taken rather than removed. */
const NONE_IN_WORKERS = `Object.defineProperty(globalThis, "WebTransport", { value: undefined, writable: false, configurable: false });`;
/** A script's answer is far smaller; see the limits in page-script.ts. */
const MAX_ANSWER = 3_000_000;
const MAX_TEXT = 200_000;
const MAX_TITLE = 1_000;
/** The network changed, went away, or slept: no fault of the page. */
const NETWORK_AWAY = new Set([-21, -106, -331]);

export type Unread = "offline" | "load" | "timeout" | "refused" | "http" | "challenge" | "signin" | "empty" | "gone";
export type ReadResult = { page: PageData } | { unread: Unread };

/** None: the user's trusted intranet sites are for the Browser they watch, never for a watch read unseen, nor redirected to. */
const NO_TRUSTED: TrustedSites = new Set<string>();
const noTrusted = (): TrustedSites => NO_TRUSTED;

export interface PageReaderOptions {
  /** Hosts that stay closed to the agent, with their subdomains. */
  blockedHosts: () => readonly string[];
  online: () => boolean;
  /** The built preload/watch-page.ts. Without it nothing is read. */
  preload: string;
  /** Lets an address past the guard. For a live test's own loopback server; the app never passes it. */
  allow?: (url: string) => boolean;
}

export class PageReader {
  private ses: Session | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private reading: { id: number; finish: (r: ReadResult) => void } | null = null;
  private quitting = false;

  constructor(private readonly opts: PageReaderOptions) {
    app.on("before-quit", () => {
      this.quitting = true;
      this.reading?.finish({ unread: "load" });
    });
  }

  /**
   * Forgets what the pages left behind: cookies, storage, cache and sign-in answers. For "Forget everything", and when
   * no watch reads pages any more (R22). A read under way finds the partition empty; nothing breaks.
   */
  async clearData(): Promise<void> {
    const ses = session.fromPartition(PARTITION);
    await ses.clearStorageData();
    await ses.clearCache();
    await ses.clearAuthCache();
  }

  /** Never rejects. A read that was aborted comes back as "load": the caller's signal says it was. */
  read(url: string, signal: AbortSignal): Promise<ReadResult> {
    if (signal.aborted) return Promise.resolve({ unread: "load" });
    const mine = this.queue.then(() => this.one(url, signal)).catch((): ReadResult => ({ unread: "load" }));
    this.queue = mine;
    // One still waiting its turn need not wait for it to hear it was aborted.
    return new Promise((resolve) => {
      const stop = () => resolve({ unread: "load" });
      signal.addEventListener("abort", stop, { once: true });
      void mine.then((r) => {
        signal.removeEventListener("abort", stop);
        resolve(r);
      });
    });
  }

  private async one(url: string, signal: AbortSignal): Promise<ReadResult> {
    if (signal.aborted || this.quitting) return { unread: "load" };
    if (!this.opts.online()) return { unread: "offline" };
    if (this.refusal(url)) return { unread: "refused" };
    const r = await this.open(url, signal).catch((): ReadResult => ({ unread: "load" }));
    const failed = "unread" in r && (r.unread === "load" || r.unread === "timeout");
    return failed && !this.opts.online() ? { unread: "offline" } : r;
  }

  /** Why an address is not opened as a page, or null. */
  private refusal(url: string): string | null {
    const host = safeHost(url);
    if (host === null) return "Only http and https pages are read.";
    if (this.blocked(host)) return `${host} is closed to this agent.`;
    return this.opts.allow?.(url) ? null : checkNavigation(url, NO_TRUSTED);
  }

  /** As Sentinel matches them. */
  private blocked(host: string): boolean {
    const bare = host.replace(/^www\./, "");
    return this.opts.blockedHosts().some((b) => bare === b || bare.endsWith(`.${b}`));
  }

  /** Why one of a page's requests is not made, beyond what the guard refuses. */
  private refuseRequest(details: OnBeforeRequestListenerDetails): string | null {
    const host = safeHost(details.url.replace(/^ws/i, "http"));
    if (host === null) return /^(?:data|blob|about):/i.test(details.url) ? null : "Only the web is read.";
    if (this.blocked(host)) return `${host} is closed to this agent.`;
    // A page's scripts may ask for its prices by POST; opening a page is always a GET.
    if ((details.resourceType === "mainFrame" || details.resourceType === "subFrame") && details.method !== "GET") return "A page sent by a form is not read.";
    // Sound and film hold nothing to read. Pictures stay: pages build on them, and bot checks look for them.
    return details.resourceType === "media" ? "Sound and film are not read." : null;
  }

  private secureSession(): Session {
    if (this.ses) return this.ses;
    const ses = session.fromPartition(PARTITION);
    secureWebSession(ses, {
      trusted: noTrusted,
      refuse: (details) => this.refuseRequest(details),
      refused: (details) => {
        if (details.webContentsId === this.reading?.id) this.reading?.finish({ unread: "refused" });
      },
      ...(this.opts.allow && { allow: this.opts.allow }),
    });
    ses.setDevicePermissionHandler(() => false);
    ses.on("will-download", (e) => e.preventDefault());
    // A service worker would answer for the site's next page, without the headers added below.
    ses.webRequest.onBeforeSendHeaders((details, callback) => {
      callback({ cancel: Object.keys(details.requestHeaders).some((h) => h.toLowerCase() === "service-worker") });
    });
    ses.webRequest.onHeadersReceived((details, callback) => {
      if (details.resourceType !== "mainFrame") return callback({});
      const headers: Record<string, string[]> = {};
      const csp = [PAGE_POLICY];
      for (const [name, values] of Object.entries(details.responseHeaders ?? {})) {
        const header = name.toLowerCase();
        // Each of a site's content policies stands on its own, so ours only adds one.
        if (header === "content-security-policy") csp.unshift(...values);
        // The permissions are one list, though: where part of it can't be read, all of it is dropped, ours too. So only ours.
        else if (header !== "permissions-policy" && header !== "feature-policy") headers[name] = values;
      }
      headers["Content-Security-Policy"] = csp;
      headers["Permissions-Policy"] = [NO_FEATURES];
      callback({ responseHeaders: headers });
    });
    return (this.ses = ses);
  }

  private async open(url: string, signal: AbortSignal): Promise<ReadResult> {
    const ses = this.secureSession();
    const window = new BrowserWindow({ ...SIZE, show: false, focusable: false, skipTaskbar: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    let wc: WebContents | undefined;
    const stop = new AbortController(); // ends with the read, whichever way
    try {
      const view = new WebContentsView({
        webPreferences: {
          partition: PARTITION,
          preload: this.opts.preload,
          nodeIntegrationInSubFrames: true, // the preload in frames too; with the sandbox on it brings no Node
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          backgroundThrottling: false,
          spellcheck: false,
          disableDialogs: true,
          autoplayPolicy: "document-user-activation-required",
        },
      });
      wc = view.webContents;
      view.setBounds({ x: 0, y: 0, ...SIZE });
      window.contentView.addChildView(view);
      return await this.visit(wc, ses, url, AbortSignal.any([signal, stop.signal]));
    } finally {
      stop.abort();
      this.reading = null;
      // On a later turn: the event that ended it may come from inside a navigation, where the page can't be destroyed.
      await new Promise((done) => setImmediate(done));
      try {
        if (wc && !wc.isDestroyed()) wc.close();
      } finally {
        if (!window.isDestroyed()) window.destroy();
      }
    }
  }

  private visit(wc: WebContents, ses: Session, url: string, signal: AbortSignal): Promise<ReadResult> {
    return new Promise<ReadResult>((resolve) => {
      let status = 0;
      let there = false; // the page's document has been parsed
      let committed = false;
      let navigations = 0;
      let settling: NodeJS.Timeout | undefined;

      const finish = (result: ReadResult) => resolve(result);
      const end = setTimeout(() => finish({ unread: "timeout" }), READ_MS);
      const late = setTimeout(() => {
        if (!there || settling) return;
        wc.stop();
        settle();
      }, LOAD_MS);
      signal.addEventListener("abort", () => {
        for (const t of [end, late, settling]) clearTimeout(t);
        finish({ unread: "load" });
      }, { once: true });
      this.reading = { id: wc.id, finish };

      const settle = () => {
        if (signal.aborted) return;
        clearTimeout(settling);
        settling = setTimeout(() => void look().catch(() => finish({ unread: "load" })), SETTLE_MS);
      };
      const look = async () => {
        const at = navigations;
        // As text: a page's tree can be deeper than what Electron hands over between worlds.
        const raw: unknown = await wc.executeJavaScriptInIsolatedWorld(WORLD_ID, [{ code: `JSON.stringify(${PAGE_SCRIPT})` }]);
        // It went somewhere else meanwhile; that page settles on its own.
        if (signal.aborted || at !== navigations) return;
        const page = pageData(raw, wc.getURL(), status);
        if (!page) return finish({ unread: "load" });
        if (this.refusal(page.url)) return finish({ unread: "refused" });
        const verdict = judge(page);
        finish(verdict.ok ? { page } : { unread: verdict.reason });
      };
      const leave = (e: { url: string; isMainFrame: boolean; preventDefault(): void }) => {
        if (!e.isMainFrame && /^(?:about|data|blob):/i.test(e.url)) return;
        if (!this.refusal(e.url)) return;
        e.preventDefault();
        // An app's own scheme is only not followed; the page is still there.
        if (e.isMainFrame && safeHost(e.url) !== null) finish({ unread: "refused" });
      };
      const follow = () => {
        wc.on("will-frame-navigate", leave);
        wc.on("will-redirect", leave);
        wc.on("did-start-navigation", (e) => {
          if (!e.isMainFrame || e.isSameDocument || safeHost(e.url) === null) return;
          navigations++;
          clearTimeout(settling);
          settling = undefined;
        });
        wc.on("did-navigate", (_e, _url, code) => {
          status = code;
          committed = true;
          there = false;
        });
        wc.on("dom-ready", () => void (there = true));
        wc.on("did-finish-load", settle);
        // Neither finished nor failed: a 204, a download, a navigation that was given up.
        wc.on("did-stop-loading", () => {
          if (settling) return;
          if (committed) settle();
          else finish({ unread: "load" });
        });
        wc.on("did-fail-load", (_e, code, _what, _url, isMainFrame) => {
          if (isMainFrame && code !== -3) finish({ unread: NETWORK_AWAY.has(code) ? "offline" : "load" });
        });
      };

      wc.setAudioMuted(true);
      wc.setWebRTCIPHandlingPolicy("disable_non_proxied_udp"); // behind closeOff, which is what keeps it from the page
      wc.setWindowOpenHandler(() => ({ action: "deny" }));
      wc.on("will-prevent-unload", (e) => e.preventDefault());
      // Left alone, Electron answers with the first certificate it finds: a sign-in as the user.
      wc.on("select-client-certificate", (e, _url, _list, callback) => {
        e.preventDefault();
        callback(null as never); // none, which the typings leave out
      });
      wc.on("preload-error", () => finish({ unread: "load" }));
      wc.on("render-process-gone", () => finish({ unread: "load" }));
      wc.on("destroyed", () => finish({ unread: "load" }));
      wc.debugger.on("detach", () => finish({ unread: "load" }));

      const start = async () => {
        // One kept from an earlier version of the app could answer with yesterday's page.
        await ses.clearStorageData({ storages: ["serviceworkers", "cachestorage"] }).catch(() => {});
        if (signal.aborted) return;
        await wc.loadURL("about:blank"); // there is no page to close anything off in before the first
        await closeOff(wc.debugger);
        if (signal.aborted) return;
        follow();
        // The page itself always from the site; what it loads may be kept.
        await wc.loadURL(url, { extraHeaders: "Cache-Control: no-cache\nPragma: no-cache\n" }).catch(() => {});
      };
      void start().catch(() => finish({ unread: "load" }));
    });
  }
}

/** Takes the ways round the guard from the page, the frames in it and every worker any of them starts, each before its own code. */
async function closeOff(dbg: Debugger): Promise<void> {
  const reach = async (type: string, sessionId?: string): Promise<void> => {
    const send = (method: string, params: object = {}) => dbg.sendCommand(method, params, sessionId);
    // A service worker has no code to run: its script is never fetched (onBeforeSendHeaders). Let go, its page hears that.
    if (type === "service_worker") return void (await send("Runtime.runIfWaitingForDebugger"));
    // All sent before the first is answered: a frame's process may still be starting, and its document should not come first.
    const steps = [send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true })];
    if (/worker|worklet/.test(type)) steps.push(send("Runtime.evaluate", { expression: NONE_IN_WORKERS }));
    else steps.push(send("Page.enable"), send("Page.addScriptToEvaluateOnNewDocument", { source: NONE_IN_WINDOWS, runImmediately: true }));
    await Promise.all(steps);
    if (sessionId) await send("Runtime.runIfWaitingForDebugger");
  };
  dbg.attach("1.3");
  // A worker that could not be reached is never let go, so it runs nothing. A sandboxed srcdoc frame is not held back, hence the preload.
  dbg.on("message", (_e, method, params: { sessionId?: string; targetInfo?: { type: string } }) => {
    if (method === "Target.attachedToTarget" && params.sessionId) void reach(params.targetInfo?.type ?? "", params.sessionId).catch(() => {});
  });
  await reach("page");
}

/** What the script gave, as the page; null where it gave nothing that is one, or more than it ever would. */
export function pageData(raw: unknown, url: string, status: number): PageData | null {
  // A process taken over by its page can answer anything: what is kept is held to size here too.
  if (typeof raw !== "string" || raw.length > MAX_ANSWER || url.length > MAX_URL) return null;
  let r: PageScriptResult;
  try {
    r = JSON.parse(raw) as PageScriptResult;
  } catch {
    return null;
  }
  const strings = [r?.title, r?.whole];
  const lists = [r?.ld, r?.micro, r?.links, r?.tree];
  if (!strings.every((s) => typeof s === "string") || !lists.every(Array.isArray) || typeof r.meta !== "object" || r.meta === null) return null;
  let markdown = "";
  try {
    markdown = markdownOf(r.tree).slice(0, MAX_TEXT);
  } catch {
    // Nested beyond reason: the whole text stands in for it.
  }
  return { url, title: r.title.slice(0, MAX_TITLE), status, markdown, whole: r.whole.slice(0, MAX_TEXT), ld: r.ld, micro: r.micro, meta: r.meta, links: r.links, hasPassword: r.hasPassword === true };
}
