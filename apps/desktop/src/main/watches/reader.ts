/**
 * Reads one public page for a watch, in a hidden window of its own: opens the
 * address, waits for it to settle, looks, and closes. It never clicks or
 * types, and the page gets nothing: its own session without the user's
 * sign-ins, the request guard, sandboxed, no permission, download, popup,
 * dialog or form. One page at a time, 30 seconds at most.
 */

import { app, BrowserWindow, session, WebContentsView, type OnBeforeRequestListenerDetails, type Session } from "electron";
import { checkNavigation, markdownOf, safeHost, type TrustedSites } from "@vunemi/browser";
import { secureWebSession } from "../web-session.js";
import { PAGE_SCRIPT, type PageScriptResult } from "./page-script.js";
import type { PageData } from "./product.js";
import { judge } from "./reading.js";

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
/** The network changed, went away, or slept: no fault of the page. */
const NETWORK_AWAY = new Set([-21, -106, -331]);

export type Unread = "offline" | "load" | "timeout" | "refused" | "http" | "challenge" | "signin" | "empty" | "gone";
export type ReadResult = { page: PageData } | { unread: Unread };

export interface PageReaderOptions {
  /** The user's list of private-network sites pages may open. */
  trusted: () => TrustedSites;
  /** Hosts that stay closed to the agent, with their subdomains. */
  blockedHosts: () => readonly string[];
  online: () => boolean;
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

  /** Never rejects. A read that was aborted comes back as "load": the caller's signal says it was. */
  read(url: string, signal: AbortSignal): Promise<ReadResult> {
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
    return this.opts.allow?.(url) ? null : checkNavigation(url, this.opts.trusted());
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
      trusted: this.opts.trusted,
      refuse: (details) => this.refuseRequest(details),
      refused: (details) => {
        if (details.webContentsId === this.reading?.id) this.reading?.finish({ unread: "refused" });
      },
      ...(this.opts.allow && { allow: this.opts.allow }),
    });
    ses.setDevicePermissionHandler(() => false);
    ses.on("will-download", (e) => e.preventDefault());
    ses.webRequest.onHeadersReceived((details, callback) => {
      if (details.resourceType !== "mainFrame") return callback({});
      const headers = { ...details.responseHeaders };
      const name = Object.keys(headers).find((h) => h.toLowerCase() === "content-security-policy") ?? "Content-Security-Policy";
      headers[name] = [...(headers[name] ?? []), PAGE_POLICY];
      callback({ responseHeaders: headers });
    });
    return (this.ses = ses);
  }

  private async open(url: string, signal: AbortSignal): Promise<ReadResult> {
    const ses = this.secureSession();
    const window = new BrowserWindow({ ...SIZE, show: false, focusable: false, skipTaskbar: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    return new Promise<ReadResult>((resolve) => {
      let view: WebContentsView;
      try {
        view = new WebContentsView({
          webPreferences: {
            partition: PARTITION,
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            backgroundThrottling: false,
            spellcheck: false,
            disableDialogs: true,
            autoplayPolicy: "document-user-activation-required",
          },
        });
      } catch {
        window.destroy();
        return resolve({ unread: "load" });
      }
      const wc = view.webContents;

      let over = false;
      let status = 0;
      let there = false; // the page's document has been parsed
      let committed = false;
      let navigations = 0;
      let settling: NodeJS.Timeout | undefined;

      const finish = (result: ReadResult) => {
        if (over) return;
        over = true;
        clearTimeout(settling);
        clearTimeout(late);
        clearTimeout(end);
        signal.removeEventListener("abort", aborted);
        this.reading = null;
        // On a later turn: some of these events come from inside a navigation, where the page can't be destroyed.
        setImmediate(() => {
          if (!wc.isDestroyed()) wc.close();
          if (!window.isDestroyed()) window.destroy();
          resolve(result);
        });
      };
      const aborted = () => finish({ unread: "load" });
      const end = setTimeout(() => finish({ unread: "timeout" }), READ_MS);
      const late = setTimeout(() => {
        if (!there || settling) return;
        wc.stop();
        settle();
      }, LOAD_MS);
      this.reading = { id: wc.id, finish };
      signal.addEventListener("abort", aborted, { once: true });

      const settle = () => {
        if (over) return;
        clearTimeout(settling);
        settling = setTimeout(() => void look().catch(() => finish({ unread: "load" })), SETTLE_MS);
      };
      const look = async () => {
        const at = navigations;
        // As text: a page's tree can be deeper than what Electron hands over between worlds.
        const raw: unknown = await wc.executeJavaScriptInIsolatedWorld(WORLD_ID, [{ code: `JSON.stringify(${PAGE_SCRIPT})` }]);
        // It went somewhere else meanwhile; that page settles on its own.
        if (over || at !== navigations) return;
        const page = pageData(raw, wc.getURL(), status);
        if (!page) return finish({ unread: "load" });
        if (this.refusal(page.url)) return finish({ unread: "refused" });
        const verdict = judge(page);
        finish(verdict.ok ? { page } : { unread: verdict.reason });
      };

      wc.setAudioMuted(true);
      wc.setWebRTCIPHandlingPolicy("disable_non_proxied_udp"); // a peer connection would go round the guard
      wc.setWindowOpenHandler(() => ({ action: "deny" }));
      wc.on("will-prevent-unload", (e) => e.preventDefault());
      // Left alone, Electron answers with the first certificate it finds: a sign-in as the user.
      wc.on("select-client-certificate", (e, _url, _list, callback) => {
        e.preventDefault();
        callback(null as never); // none, which the typings leave out
      });
      const leave = (e: { url: string; isMainFrame: boolean; preventDefault(): void }) => {
        if (!e.isMainFrame && /^(?:about|data|blob):/i.test(e.url)) return;
        if (!this.refusal(e.url)) return;
        e.preventDefault();
        // An app's own scheme is only not followed; the page is still there.
        if (e.isMainFrame && safeHost(e.url) !== null) finish({ unread: "refused" });
      };
      wc.on("will-frame-navigate", leave);
      wc.on("will-redirect", leave);
      wc.on("did-start-navigation", (e) => {
        if (!e.isMainFrame || e.isSameDocument) return;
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
        if (over || settling) return;
        if (committed) settle();
        else finish({ unread: "load" });
      });
      wc.on("did-fail-load", (_e, code, _what, _url, isMainFrame) => {
        if (isMainFrame && code !== -3) finish({ unread: NETWORK_AWAY.has(code) ? "offline" : "load" });
      });
      wc.on("render-process-gone", () => finish({ unread: "load" }));
      wc.on("destroyed", () => finish({ unread: "load" }));

      view.setBounds({ x: 0, y: 0, ...SIZE });
      window.contentView.addChildView(view);
      // A shop's service worker could answer with yesterday's page, and go on working after it closed.
      void ses.clearStorageData({ storages: ["serviceworkers", "cachestorage"] }).catch(() => {}).then(() => {
        // The page itself always from the site; what it loads may be kept.
        if (!over) wc.loadURL(url, { extraHeaders: "Cache-Control: no-cache\nPragma: no-cache\n" }).catch(() => {});
      });
    });
  }
}

/** What the script gave, as the page; null where it gave nothing that is one. */
function pageData(raw: unknown, url: string, status: number): PageData | null {
  let r: PageScriptResult;
  try {
    r = JSON.parse(raw as string) as PageScriptResult;
  } catch {
    return null;
  }
  const strings = [r?.title, r?.whole];
  const lists = [r?.ld, r?.micro, r?.links, r?.tree];
  if (!strings.every((s) => typeof s === "string") || !lists.every(Array.isArray) || typeof r.meta !== "object" || r.meta === null) return null;
  let markdown = "";
  try {
    markdown = markdownOf(r.tree);
  } catch {
    // Nested beyond reason: the whole text stands in for it.
  }
  return { url, title: r.title, status, markdown, whole: r.whole, ld: r.ld, micro: r.micro, meta: r.meta, links: r.links, hasPassword: r.hasPassword === true };
}
