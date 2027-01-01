import {quickSites,type Site,type BrowserAction} from "@vunemi/agent-core";
import { t } from "@vunemi/i18n";
import { safeBrowserUrl as sessionUrl } from "./browser-library.js";
import { chooseWebAuthnAccount } from "./browser-webauthn.js";
/**
 * The browser inside the Vunemi window. Each tab is a WebContentsView shown in
 * the right-hand pane; the agent drives it over Electron's built-in CDP
 * channel (`webContents.debugger`), through the same PageDriver as every
 * other backend. Nothing to install; the user watches every step and can
 * click, type or log in themselves at any time.
 *
 * Pages here are untrusted web content: their own persistent session
 * (separate from the app UI), sandboxed, no preload, no Node, every
 * permission request denied, and no request to this Mac or the local
 * network, whatever asks for it, except the private-network sites the user
 * trusted in Settings. Downloads are allowed, but only into the user's
 * Downloads folder, only a few per session and only up to a size — a page
 * that starts downloading on its own shouldn't be able to fill a disk, and
 * whatever does arrive is recorded where the user can undo it.
 */

import { app, dialog, nativeImage, session, webContents, WebContentsView, type BrowserWindow, type DownloadItem, type CookiesSetDetails, type LoadURLOptions, type PostBody, type Session, type WebContents, type WebContentsViewConstructorOptions, type WebPreferences } from "electron";
import { randomUUID } from "node:crypto";
import { existsSync, renameSync } from "node:fs";
import { basename, join } from "node:path";
import { checkNavigation, trustableHost, trustWouldOpen, type BrowserBackend, type CdpSession, type PointerEvent, type TabInfo, type TrustedSites } from "@vunemi/browser";
import { CURSOR_WORLD_ID, cursorScript } from "./agent-cursor.js";
import { consentDecline, consentReturn } from "./flights/search.js";
import { DECLINE_TRIVAGO_COOKIES, trivagoPage } from "./travel.js";
import { secureWebSession } from "./web-session.js";
import type { BrowserSession, BrowserFindResult, BrowserDownload } from "../shared/browser-experience.js";
import type { EmbeddedState, NativeLayoutCause, PaneBounds } from "../shared/ipc.js";

const PARTITION = "persist:vunemi-browser";

/**
 * The embedded browser's cookies and sign-ins were kept under the app's
 * earlier name. Moved once, before the session is first opened; a rename on
 * the same disk, so nothing is copied or lost.
 */
export function carryOverBrowserData(userData: string): void {
  const old = join(userData, "Partitions", "ocak-browser");
  const now = join(userData, "Partitions", "vunemi-browser");
  try {
    if (existsSync(old) && !existsSync(now)) renameSync(old, now);
  } catch (err) {
    console.error("[vunemi] browser data not carried over:", err instanceof Error ? err.message : String(err));
  }
}

/** Downloads: what a page may leave behind without being asked. */
const MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024;
const MAX_DOWNLOADS = 20;

export interface Downloaded {
  name: string;
  path: string;
  bytes: number;
  url: string;
}

interface NativeTabFeatures {
  ownership?: "user" | "research";
  favicon?: string;
  failure?: { kind: "load" | "crashed"; code?: number };
  zoom?: number;
  findResult?: BrowserFindResult;
}
type Navigation = { id: string; url: string; title: string; userOwned: boolean };

interface Tab extends NativeTabFeatures {
  userOwned: boolean;
  visitedAt: number;
  lastUrl?: string;
  /** Validated open target, only until the first document commit/failure. */
  initialTarget?: string;
  findText?: string;
  findRequest?: number;
  loadFailed?: boolean;
  documentRevision?: number;
  faviconRevision?: number;
  id: string;
  /** Research stays ineligible for automatic selection until explicitly activated. */
  background: boolean;
  view: WebContentsView;
  session: CdpSession | null;
  /** The page the guard last refused in this tab, until it navigates again. */
  blocked: { host: string; trustable: boolean; reason: string } | null;
  /**
   * A travel offer opened for the user: cookie questions are declined here.
   * Google's once, as its question can come back; Trivago's whenever asked.
   */
  consent?: "decline" | "declined";
  /** The page asked for a passkey; until it navigates again or the user closes the note. */
  passkey?: boolean;
  /** Google refused to sign in here (an embedded browser); until it navigates again. */
  signInRefused?: boolean;
  /** Google asks again for a sign-in that came from Chrome; until it navigates again. */
  signInEnded?: boolean;
  /** The tab that opened this one (a pop-up such as a "Sign in with…" window). */
  opener?: string;
}

/** The part of Electron's debugger a tab's session is built on. */
export interface DebuggerChannel {
  sendCommand(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<unknown>;
  on(event: "message", listener: (event: unknown, method: string, params: unknown, sessionId?: string) => void): unknown;
}

/**
 * A tab's session over its debugger. The one channel carries the page and,
 * each under a session id of its own, the frames from other sites in it
 * (they run in their own processes): `child` reaches one of those.
 */
export function debuggerSession(dbg: DebuggerChannel): CdpSession {
  const handlers = new Map<string, Set<(p: unknown) => void>>();
  dbg.on("message", (_e, method, params, sessionId) => {
    const set = handlers.get(`${sessionId ?? ""} ${method}`);
    if (set) for (const h of [...set]) h(params);
  });
  const session = (sessionId?: string): CdpSession => ({
    send: <T>(method: string, params?: Record<string, unknown>) => dbg.sendCommand(method, params ?? {}, sessionId) as Promise<T>,
    on: (event, handler) => {
      const key = `${sessionId ?? ""} ${event}`;
      let set = handlers.get(key);
      if (!set) handlers.set(key, (set = new Set()));
      set.add(handler);
      return () => {
        set.delete(handler);
        // A page's frames come and go for as long as the tab is open.
        if (set.size === 0 && handlers.get(key) === set) handlers.delete(key);
      };
    },
    child: (id) => session(id),
  });
  return session();
}

/**
 * How a page opened into a new tab is loaded. A form posted to a new window
 * keeps its body and the page it came from: Google Flights' "Continue to
 * book" posts to /travel/clk, which answers a bare GET with a 404.
 */
export function newTabLoad(opts: { postBody?: PostBody; referrer?: string }): LoadURLOptions {
  const load: LoadURLOptions = {};
  if (opts.postBody) {
    const { contentType, boundary, data } = opts.postBody;
    load.postData = data;
    load.extraHeaders = `Content-Type: ${boundary ? `${contentType}; boundary=${boundary}` : contentType}\n`;
  }
  if (opts.referrer) load.httpReferrer = opts.referrer;
  return load;
}

/**
 * Google's page for "This browser or app may not be secure": matched on its address,
 * as its words are translated.
 */
export function googleRefusedSignIn(url: string): boolean {
  try {
    const u = new URL(url);
    return u.hostname === "accounts.google.com" && /\/signin\/(v2\/)?rejected/.test(u.pathname);
  } catch {
    return false;
  }
}

/** Google explicitly waiting for a passkey, including conditional requests not reported by preload. */
export function googlePasskeyChallenge(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "accounts.google.com" && u.pathname === "/v3/signin/challenge/pk";
  } catch {
    return false;
  }
}

/** One of Google's sign-in pages (account chooser, identifier, the old ServiceLogin). */
function googleSignInPage(url: string): URL | null {
  try {
    const u = new URL(url);
    return u.hostname === "accounts.google.com" && /^\/(v3\/)?signin\/|^\/ServiceLogin|^\/AccountChooser/.test(u.pathname) ? u : null;
  } catch {
    return null;
  }
}

/**
 * Google asks to sign in again although a Google session came from Chrome: it has ended.
 * Chrome binds Google's session to the device and renews it with a key only it holds, so
 * a copy elsewhere lasts a few hours. Signing in with Chrome again brings a fresh one.
 */
export function googleSignInEnded(url: string, carried: ReadonlySet<string>): boolean {
  const page = googleSignInPage(url);
  if (!carried.has("google.com") || !page || googleRefusedSignIn(url)) return false;
  // Another site's "Sign in with Google" shows Google's chooser while signed in too.
  const oauth = (u: URL) => /\/oauth/i.test(u.pathname) || /oauth/i.test(u.searchParams.get("flowName") ?? "");
  if (oauth(page)) return false;
  const next = page.searchParams.get("continue");
  try {
    return !(next && oauth(new URL(next)));
  } catch {
    return true;
  }
}

/**
 * Where Chrome opens to sign in: the page itself, unless it is one of Google's sign-in
 * steps. Those carry a token of this browser's sign-in flow, so Chrome would answer 400.
 * Then: the page the sign-in was going to (its `continue`), else the site that started
 * it (`earlier`: this tab's earlier pages, newest first, then the page that opened it,
 * as a "Sign in with Google" pop-up has one), else Google's own sign-in.
 */
export function signInStartUrl(url: string, earlier: readonly string[] = []): string {
  const page = googleSignInPage(url);
  if (!page) return url;
  const next = page.searchParams.get("continue");
  if (next && /^https:\/\//i.test(next)) return next;
  const site = earlier.find((u) => /^https?:\/\//i.test(u) && !/^https?:\/\/accounts\.google\.com(\/|$)/i.test(u));
  return site ?? "https://accounts.google.com/";
}

function webUrl(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (s === "about:blank") return s;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withScheme);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

// Favicon data crosses into the privileged renderer. No remote URL (including
// trusted/private hosts) is ever passed through or fetched here. Until a guarded
// page-session fetch pipeline is accepted, remote-only icons use the UI globe.
const MAX_FAVICON_INPUT = 128 * 1024;
const MAX_FAVICON_PNG = 32 * 1024;
function boundedPng(bytes: Buffer, maxDimension: number): boolean {
  return bytes.length >= 33 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    bytes.readUInt32BE(8) === 13 && bytes.toString("ascii", 12, 16) === "IHDR" &&
    bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(16) <= maxDimension &&
    bytes.readUInt32BE(20) > 0 && bytes.readUInt32BE(20) <= maxDimension;
}
function faviconPng(icon: string): string | undefined {
  const prefix = "data:image/png;base64,";
  if (!icon.startsWith(prefix) || icon.length > prefix.length + 4 * Math.ceil(MAX_FAVICON_INPUT / 3)) return;
  const encoded = icon.slice(prefix.length);
  if (encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) return;
  const input = Buffer.from(encoded, "base64");
  if (input.length > MAX_FAVICON_INPUT || input.toString("base64") !== encoded || !boundedPng(input, 256)) return;
  try {
    let image = nativeImage.createFromBuffer(input);
    if (image.isEmpty()) return;
    const size = image.getSize();
    if (![size.width, size.height].every(n => Number.isInteger(n) && n > 0 && n <= 256)) return;
    if (size.width > 32 || size.height > 32) image = image.resize({ width: 32, height: 32, quality: "good" });
    const output = image.toPNG();
    if (output.length > MAX_FAVICON_PNG || !boundedPng(output, 32)) return;
    return prefix + output.toString("base64");
  } catch { return; } // Invalid raster/decoder unavailable: retain the globe fallback.
}

export class EmbeddedBrowser {
  private readonly strictOwnerId = randomUUID();
  private readonly strictPages = new WeakSet<WebContents>();
  private backgroundInputEpochs = new WeakMap<Tab, number>();
  private nextBackgroundInputEpoch = 0;
  /** Native eligibility is separate from the browser layer's run/abort/tool guards. */
  private revokeBackgroundInput(): void { this.backgroundInputEpochs = new WeakMap(); }
  private win: BrowserWindow | null = null;
  private readonly tabs: Tab[] = [];
  private active: string | null = null;
  private bounds: PaneBounds | null = null;
  private layoutEpoch = 0;
  private layoutSuspended = false;
  private liveResizing = false;
  private splitDragging = false;
  private invalidateLayout: () => void = () => {};
  private layoutCause: NativeLayoutCause = { kind: "unknown" };
  private layoutDiagnostic?: (event: unknown) => void;
  setLayoutDiagnostic(observer: (event: unknown) => void): void { this.layoutDiagnostic = observer; }
  private traceLayout(event: unknown): void { try { this.layoutDiagnostic?.(event); } catch { /* Diagnostics never affect layout. */ } }

  /** The pane's last size, kept while it is closed so the page's layout does not change. */
  private size = { width: 1024, height: 800 };
  private covered = false;
  private readonly listeners = new Set<(s: EmbeddedState) => void>();
  private readonly detachListeners = new Set<(id: string) => void>();
  private readonly downloadListeners = new Set<(d: Downloaded) => void>();
  private readonly navigationListeners = new Set<(event: Navigation) => void>();
  private readonly userClosedListeners = new Set<(event: { url: string; title: string }) => void>();
  private readonly downloadsListeners = new Set<() => void>();
  private readonly downloadViews: BrowserDownload[] = [];
  private readonly activeDownloads = new Map<string, () => void>();
  private readonly pendingDownloads = new Map<string, { tabId: string; cancel: () => void }>();
  private downloadDecision: (url: string, sourceUrl?: string) => Promise<boolean> = async () => true;
  private downloads = 0;
  private ses: Session | null = null;
  private nativePasskeys = false;
  private nativePhonePasskeys = false;
  private choosingPasskey = false;

  setNativePasskeys(enabled: boolean): void { this.nativePasskeys = enabled; this.changed(); }
  setNativePhonePasskeys(enabled: boolean): void { this.nativePhonePasskeys = enabled; this.changed(); }


  /** `trusted` is the user's list of private-network sites pages may open. */
  constructor(
    private readonly trusted: () => TrustedSites = () => new Set(),
    /** Runs in each tab's frames before the page: says when it asks for a passkey. */
    private readonly preload?: string,
    /** The sign-in-through-Chrome part of the state: the browser found, the tab waiting. */
    private readonly signIn: () => EmbeddedState["signIn"] = () => ({ browser: null, waiting: null }),
    /** Sites whose session came from the sign-in browser (names only). */
    private readonly carried: () => ReadonlySet<string> = () => new Set(),
  ) {}

  /** Call once the window exists; tabs live in it. */
  setHost(win: BrowserWindow, onLayoutInvalidated: () => void = () => {}, liveResizeEvents = process.platform === "darwin"): void {
    this.revokeBackgroundInput();
    this.win = win;
    this.invalidateLayout = onLayoutInvalidated;
    let recovery: ReturnType<typeof setTimeout> | undefined;
    let resizeRevision = 0;
    const finishLiveResize = () => {
      if (recovery) { clearTimeout(recovery); recovery = undefined; }
      if (!this.liveResizing) return;
      this.liveResizing = false;
      this.beginLayout({ kind: "os-resize", fields: [2] });
      onLayoutInvalidated();
    };
    // Some native zoom/Reduce Motion paths omit resized. This is a geometry
    // recovery, not a claim that the gesture ended: require a quiet interval,
    // unchanged native dimensions, and then a fresh renderer commit. Any new
    // will-resize immediately establishes a new independent fence again.
    const recoverWhenQuiet = () => {
      if (recovery) clearTimeout(recovery);
      const revision = ++resizeRevision;
      const before = win.getBounds();
      recovery = setTimeout(() => {
        recovery = undefined;
        if (this.win !== win || win.isDestroyed() || !this.liveResizing || revision !== resizeRevision) return;
        const current = win.getBounds();
        if (current.width !== before.width || current.height !== before.height) { recoverWhenQuiet(); return; }
        finishLiveResize();
      }, 300);
      recovery.unref();
    };
    // macOS emits many will-resize/resize events during a single drag.
    // Keep one fence across the gesture: intermediate renderer commits may
    // update geometry, but cannot show the page between those events.
    win.on("will-resize", (_event, proposed) => {
      if (proposed && typeof win.getBounds === "function") {
        const current = win.getBounds();
        if (current.width === proposed.width && current.height === proposed.height) return;
      }
      if (liveResizeEvents) {
        const held = this.liveResizing;
        this.liveResizing = true;
        recoverWhenQuiet();
        if (held) return;
      }
      this.beginLayout({ kind: "os-resize", fields: [0] });
    });
    win.on("resize", () => {
      if (this.liveResizing) { recoverWhenQuiet(); return; }
      this.beginLayout({ kind: "os-resize", fields: [1] });
      onLayoutInvalidated();
    });
    if (liveResizeEvents) {
      win.on("resized", finishLiveResize);
      // Zoom/fullscreen completion can replace the terminal live event.
      win.on("maximize", finishLiveResize);
      win.on("unmaximize", finishLiveResize);
      win.on("enter-full-screen", finishLiveResize);
      win.on("leave-full-screen", finishLiveResize);
    }
    win.on("blur", () => this.setSplitDragging(false));
    win.on("closed", () => {
      if (recovery) clearTimeout(recovery);
      this.traceLayout({ phase: "lifecycle", reason: { kind: "host-closed" }, epoch: this.layoutEpoch, active: this.active !== null });
      this.liveResizing = false;
      this.splitDragging = false;
      for (const cancel of this.activeDownloads.values()) cancel();
      for (const t of [...this.tabs]) this.forget(t);
      this.win = null;
      this.changed();
    });
  }

  get available(): boolean {
    return this.win !== null && !this.win.isDestroyed();
  }

  async clearData(): Promise<void> {
    for (const tab of [...this.tabs]) this.close(tab.id, "agent");
    const browserSession = this.ses ?? session.fromPartition(PARTITION);
    await browserSession.clearStorageData();
    await browserSession.clearCache();
    await browserSession.clearAuthCache();
  }

  get state(): EmbeddedState & { tabs: (EmbeddedState["tabs"][number] & NativeTabFeatures)[] } {
    return {
      tabs: this.tabs.filter((t) => !t.view.webContents.isDestroyed()).map((t) => {
        const wc = t.view.webContents;
        return {
          id: t.id,
          ownership: t.userOwned ? "user" as const : "research" as const,
          favicon: t.favicon,
          failure: t.failure ? { ...t.failure } : undefined,
          zoom: t.zoom ?? 1,
          findResult: t.findResult ? { ...t.findResult } : undefined,
          url: wc.getURL() || t.lastUrl || "",
          title: wc.getTitle() || wc.getURL() || "Yeni sekme",
          loading: wc.isLoading(),
          canGoBack: wc.navigationHistory.canGoBack(),
          canGoForward: wc.navigationHistory.canGoForward(),
          agent: t.session !== null,
          blocked: t.blocked ? { host: t.blocked.host, trustable: t.blocked.trustable } : null,
          // The native phone sheet supplies its own request-specific guidance.
          passkey: !this.nativePhonePasskeys && t.passkey === true,
          signInRefused: t.signInRefused === true,
          signInEnded: t.signInEnded === true,
        };
      }),
      nativePasskeys: this.nativePasskeys,
      nativePhonePasskeys: this.nativePhonePasskeys,
      activeId: this.active,
      signIn: this.signIn(),
    };
  }

  /** Attest only isolated child pages created here, never the host approval UI. */
  strictTarget(id: string): {ownerId:string;kind:'owned-web-content';protected:false;hostPid:number;backgroundInputEpoch?:number} {
    const tab=this.tabs.find(t=>t.id===id),wc=tab?.view.webContents;
    if(!this.available || !wc || wc.isDestroyed() || String(wc.id)!==id || wc===this.win?.webContents || !this.ses || wc.session!==this.ses)
      throw new Error('This target is not a live owned browser child.');
    // Membership is issued only at the isolated no-preload construction below.
    if(!this.strictPages.has(wc))
      throw new Error('Privileged or control-plane content cannot be a strict browser target.');
    let backgroundInputEpoch: number | undefined;
    // Only a never-selected research child which is genuinely native-hidden
    // can share the foreground app PID. Parked/covered ACTIVE content is not
    // an input fence. Run ownership and tool liveness are rechecked upstream.
    if (tab && tab.background && !tab.userOwned && this.active !== id
      && !this.covered && !this.layoutSuspended && !this.liveResizing && !this.splitDragging
      && tab.failure?.kind !== "crashed" && typeof tab.view.getVisible === "function" && tab.view.getVisible() === false) {
      backgroundInputEpoch = this.backgroundInputEpochs.get(tab);
      if (backgroundInputEpoch === undefined && this.nextBackgroundInputEpoch < Number.MAX_SAFE_INTEGER) {
        backgroundInputEpoch = ++this.nextBackgroundInputEpoch;
        this.backgroundInputEpochs.set(tab, backgroundInputEpoch);
      }
    } else if (tab) this.backgroundInputEpochs.delete(tab);
    return {ownerId:this.strictOwnerId,kind:'owned-web-content',protected:false,hostPid:process.pid,
      ...(backgroundInputEpoch !== undefined && {backgroundInputEpoch})};
  }

  /** The web page showing in the pane, if one is: its title and address. */
  openPage(): { title: string; url: string } | null {
    const tab = this.tabs.find((t) => t.id === this.active);
    const wc = tab?.view.webContents;
    if (!wc || wc.isDestroyed() || !/^https?:/i.test(wc.getURL())) return null;
    return { title: wc.getTitle() || wc.getURL(), url: wc.getURL() };
  }

  onState(listener: (s: EmbeddedState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** A file a page put in the user's Downloads folder. */
  onDownload(listener: (d: Downloaded) => void): () => void {
    this.downloadListeners.add(listener);
    return () => this.downloadListeners.delete(listener);
  }

  onDetach(listener: (id: string) => void): () => void {
    this.detachListeners.add(listener);
    return () => this.detachListeners.delete(listener);
  }

  get downloadsView(): BrowserDownload[] { return this.downloadViews.map(view => ({ ...view })); }

  onDownloads(listener: () => void): () => void {
    this.downloadsListeners.add(listener);
    return () => this.downloadsListeners.delete(listener);
  }

  setDownloadDecision(decide: (url: string, sourceUrl?: string) => Promise<boolean>): void { this.downloadDecision = decide; }

  cancelDownload(id: string): void { this.activeDownloads.get(id)?.(); }

  private downloadsChanged(): void { for (const listener of this.downloadsListeners) listener(); }

  onNavigation(listener: (event: Navigation) => void): () => void {
    this.navigationListeners.add(listener);
    return () => this.navigationListeners.delete(listener);
  }

  onUserClosed(listener: (event: { url: string; title: string }) => void): () => void {
    this.userClosedListeners.add(listener);
    return () => this.userClosedListeners.delete(listener);
  }

  setUserOwned(id: string): void {
    const tab = this.get(id);
    if (tab.view.webContents.isDestroyed()) throw new Error("The browser tab is closed.");
    if (tab.userOwned) return;
    this.revokeBackgroundInput();
    tab.userOwned = true;
    this.navigation(tab);
    this.changed();
  }

  get userSession(): BrowserSession {
    const tabs = this.tabs.filter(tab => tab.userOwned && !tab.view.webContents.isDestroyed()).flatMap(tab => {
      const wc = tab.view.webContents, liveUrl = wc.getURL();
      const target = tab.initialTarget && (!liveUrl || liveUrl === "about:blank") ? tab.initialTarget : liveUrl || tab.lastUrl || "";
      const url = sessionUrl(target);
      return url ? [{ id: tab.id, url, title: wc.getTitle().replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 250), at: tab.visitedAt }] : [];
    }).slice(-20);
    return { tabs: tabs.map(({ id: _id, ...visit }) => visit), activeUrl: tabs.find(tab => tab.id === this.active)?.url ?? null };
  }

  find(id: string, text: string, forward = true): void {
    const tab = this.get(id), wc = tab.view.webContents;
    if (!text) { this.stopFind(id); return; }
    if (typeof text !== "string" || text.length > 1000) throw new Error("Invalid find text.");
    // Pinned Electron FindInPage maps the misleading findNext directly to Blink
    // new_session: true starts a query/session; false continues the same query.
    tab.findRequest = wc.findInPage(text, { forward, findNext: tab.findText !== text });
    tab.findText = text;
    tab.findResult = undefined;
    this.changed();
  }

  stopFind(id: string): void {
    const tab = this.get(id);
    tab.view.webContents.stopFindInPage("clearSelection");
    tab.findRequest = undefined; tab.findText = undefined; tab.findResult = undefined;
    this.changed();
  }

  /** A page shortcut is bound to the same visible, user-owned tab throughout approval. */
  commandTarget(follow: (id:string)=>void): {key:string;perform:(action:BrowserAction)=>Promise<string>} | undefined {
    if (!this.available || this.covered) return;
    const {tabs,activeId}=this.state;
    const current=tabs.find(tab=>tab.id===activeId);
    if (current && (!this.bounds || current.ownership!=="user" || current.agent || current.passkey || current.signInRefused))return;
    const key=JSON.stringify([activeId,tabs.map(tab=>[tab.id,tab.url,tab.ownership])]);
    return {key,perform:async(action:BrowserAction)=>{
      if (this.commandTarget(follow)?.key!==key)throw Error("Tab changed.");
      if (action==="new" || Object.hasOwn(quickSites,action)){
        const url=action==="new"?"about:blank":quickSites[action as Site];
        let loaded: Promise<void> | undefined;
        const id=this.open(url, {}, pending => { loaded=pending; });
        follow(id);
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([loaded, new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(Error("Navigation not verified.")), 15000);
          })]);
        } finally { clearTimeout(timer); }
        const wc=this.get(id).view.webContents;
        if (this.active!==id || wc.isDestroyed() || wc.getURL()!==url || this.state.tabs.length!==tabs.length+1)
          throw Error("Navigation not verified.");
        return "✓ Vunemi · "+url;
      }
      if(!current) throw Error("No selected tab.");
      if(action==="previous" || action==="next"){
        const adjacent=tabs[tabs.indexOf(current)+(action==="next"?1:-1)];
        if(!adjacent || adjacent.ownership!=="user" || adjacent.agent)throw Error("No adjacent user tab.");
        this.activate(adjacent.id);
        follow(adjacent.id);
        if(this.active!==adjacent.id)throw Error("Tab not verified.");
      }else if(action==="zoom" || action==="reset"){
        const factor=action==="zoom"?1.25:1;
        this.zoom(current.id,factor);
        if(Math.abs(this.get(current.id).view.webContents.getZoomFactor()-factor)>0.001)throw Error("Zoom not verified.");
      }else if(action==="down" || action==="up"){
        const wc=this.get(current.id).view.webContents;
        if(!/^https?:/i.test(wc.getURL()) || wc.isLoading())throw Error("Page not ready.");
        const moved=await wc.executeJavaScriptInIsolatedWorld(1001,[{code:
          "(()=>{const y=scrollY;scrollBy({top:"+(action==="up"?"-500":"500")+",behavior:'instant'});return scrollY!==y})()"}]);
        if(!moved || this.commandTarget(follow)?.key!==key)throw Error("Scroll not verified.");
      }else throw Error("Unsupported page command.");
      return "✓ Vunemi · "+action;
    }};
  }

  zoom(id: string, factor: number): void {
    if (!Number.isFinite(factor)) throw new Error("Invalid zoom factor.");
    const tab = this.get(id), value = Math.min(2, Math.max(0.5, factor));
    tab.view.webContents.setZoomFactor(value); tab.zoom = value; this.changed();
  }

  /** Explicit recovery is a fresh GET in the same tab; never replay stored POST data. */
  retry(id: string): void {
    const tab = this.get(id), url = tab.lastUrl || tab.view.webContents.getURL();
    this.navigate(id, url);
  }

  // -- user and agent share these ------------------------------------------

  open(raw: string, opts: { declineCookies?: boolean; postBody?: PostBody; referrer?: string; background?: boolean } = {}, observeLoad?: (pending: Promise<void>) => void): string {
    const win = this.win;
    if (!win || win.isDestroyed()) throw new Error("The Vunemi window is closed.");
    const url = webUrl(raw);
    if (!url) throw new Error("Only http(s) pages can be opened.");

    // Before the first page: a page made earlier keeps Electron's own user agent,
    // and so does every pop-up it opens.
    this.secureSession(session.fromPartition(PARTITION));
    const view = new WebContentsView({ webPreferences: this.tabPreferences() });
    const tab = this.adopt(view, opts, url);
    const loading = view.webContents.loadURL(url, newTabLoad(opts));
    void loading.catch(() => {});
    observeLoad?.(loading);
    return tab.id;
  }

  private tabPreferences(): WebPreferences {
    return {
      partition: PARTITION,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false,
      ...(this.preload && { preload: this.preload, nodeIntegrationInSubFrames: true }), // with the sandbox on it brings no Node
    };
  }

  /** Adopts a tab; background research must not replace the user's active page. */
  private adopt(view: WebContentsView, opts: { declineCookies?: boolean; opener?: string; background?: boolean }, initialTarget?: string): Tab {
    const win = this.win;
    if (!win || win.isDestroyed()) throw new Error("The Vunemi window is closed.");
    this.secureSession(view.webContents.session);
    this.strictPages.add(view.webContents);
    view.setBackgroundColor("#ffffff");
    // A real size even while the pane is closed, so layout and hit-testing work.
    view.setBounds(this.bounds ?? this.parked());
    const tab: Tab = {
      id: String(view.webContents.id),
      background: opts.background === true,
      userOwned: opts.opener ? this.get(opts.opener).userOwned : opts.background !== true,
      visitedAt: Date.now(),
      initialTarget,
      view,
      session: null,
      blocked: null,
      ...(opts.declineCookies && { consent: "decline" as const }),
      ...(opts.opener && { opener: opts.opener }),
    };
    this.tabs.push(tab);
    this.wire(tab);
    // Hide before attachment so a background native view cannot flash over the active page.
    if (opts.background) view.setVisible(false);
    win.contentView.addChildView(view);
    if (opts.background) { this.layout(); this.changed(); }
    else this.activate(tab.id);
    return tab;
  }

  /**
   * The pages a sign-in in this tab may have started from, newest first: the tab's own
   * earlier pages, then the page of the tab that opened it.
   */
  signInEarlier(id: string): string[] {
    const tab = this.tabs.find((t) => t.id === id);
    if (!tab || tab.view.webContents.isDestroyed()) return [];
    const history = tab.view.webContents.navigationHistory;
    const back = history.getAllEntries().slice(0, history.getActiveIndex()).map((e) => e.url).reverse();
    const opener = this.tabs.find((t) => t.id === tab.opener);
    const from = opener && !opener.view.webContents.isDestroyed() ? [opener.view.webContents.getURL()] : [];
    return [...back, ...from];
  }

  navigate(id: string, raw: string): void {
    const url = webUrl(raw);
    if (!url) throw new Error("Only http(s) pages can be opened.");
    void this.get(id).view.webContents.loadURL(url).catch(() => {});
  }

  history(id: string, action: "back" | "forward" | "reload" | "stop"): void {
    const wc = this.get(id).view.webContents;
    if (action === "back") wc.navigationHistory.goBack();
    else if (action === "forward") wc.navigationHistory.goForward();
    else if (action === "reload") wc.reload();
    else wc.stop();
  }

  activate(id: string): void {
    this.revokeBackgroundInput();
    this.get(id).background = false;
    this.active = id;
    this.layout();
    this.changed();
  }

  /** Tells the window again, e.g. when the sign-in browser opens or closes. */
  refresh(): void {
    this.changed();
  }

  /** Puts a cookie into the pane's session (a sign-in made in Chrome). */
  async setCookie(details: CookiesSetDetails): Promise<void> {
    await (this.ses ?? session.fromPartition(PARTITION)).cookies.set(details);
  }

  /** Closes the note that the page asked for a passkey. */
  dismissPasskey(id: string): void {
    const tab = this.get(id);
    if (!tab.passkey) return;
    tab.passkey = false;
    this.changed();
  }

  close(id: string, reason: "user" | "agent" = "user"): void {
    const tab = this.get(id);
    const wc = tab.view.webContents;
    const closed = reason === "user" && tab.userOwned && !wc.isDestroyed()
      ? { url: wc.getURL() || tab.lastUrl || "", title: wc.getTitle() } : null;
    this.traceLayout({ phase: "lifecycle", reason: { kind: "tab-close" }, epoch: this.layoutEpoch, active: this.active !== null });
    const i = this.tabs.indexOf(tab);
    this.forget(tab);
    if (this.active === id) this.active = this.foregroundSuccessor(i);
    this.layout();
    this.changed();
    if (closed) for (const listener of this.userClosedListeners) listener(closed);
  }

  /** Keep existing right/left close order (or last-tab destruction order), skipping research. */
  private foregroundSuccessor(index = this.tabs.length): string | null {
    const eligible = (tab: Tab) => !tab.background && !tab.view.webContents.isDestroyed();
    return (this.tabs.slice(index).find(eligible) ?? this.tabs.slice(0, index).findLast(eligible))?.id ?? null;
  }

  /** A panel-divider gesture is independent of the OS window resize. */
  setSplitDragging(active: boolean): void {
    if (this.splitDragging === active) return;
    this.splitDragging = active;
    this.beginLayout({ kind: "workspace", fields: [active ? 30 : 31] });
    if (!active) this.invalidateLayout();
  }

  /** Where the renderer's pane is, in window coordinates; null hides the page. */
  setBounds(bounds: PaneBounds | null): void {
    // Fire-and-forget reports queued before the handshake must never reopen
    // a view after a hide acknowledgement (including after close).
    if (this.layoutEpoch) return;
    this.applyBounds(bounds);
  }

  /** Acknowledged only after every native tab has stopped accepting input. */
  beginLayout(cause: NativeLayoutCause = { kind: "unknown" }): number {
    this.revokeBackgroundInput();
    this.layoutCause = cause;
    this.layoutSuspended = true;
    ++this.layoutEpoch;
    for (const tab of this.tabs) {
      if (!tab.view.webContents.isDestroyed()) tab.view.setVisible(false);
    }
    this.traceLayout({ phase: "begin", reason: this.layoutCause, epoch: this.layoutEpoch, active: this.active !== null });
    return this.layoutEpoch;
  }

  commitLayout(epoch: number, bounds: PaneBounds | null): boolean {
    const accepted = epoch === this.layoutEpoch && Number.isSafeInteger(epoch) && epoch > 0;
    const sameBounds = bounds === this.bounds || (!!bounds && !!this.bounds && ["x", "y", "width", "height"].every(key => bounds[key as keyof PaneBounds] === this.bounds![key as keyof PaneBounds]));
    this.traceLayout({ phase: "commit", reason: this.layoutCause, epoch, accepted, sameBounds, active: this.active !== null });
    if (!accepted) return false;
    this.layoutSuspended = false;
    this.applyBounds(bounds);
    return true;
  }

  private applyBounds(bounds: PaneBounds | null): void {
    this.revokeBackgroundInput();
    this.bounds = bounds;
    if (bounds) this.size = { width: bounds.width, height: bounds.height };
    this.layout();
  }

  /**
   * Hides the page without forgetting where it goes. The page is a native
   * view drawn above the window's HTML, so the lock screen can't cover it;
   * this does. The agent keeps its tabs either way.
   */
  setCovered(covered: boolean): void {
    if (this.covered !== covered) this.revokeBackgroundInput();
    this.covered = covered;
    this.layout();
  }

  /** A JPEG of what the tab shows, drawn fresh even while the window is hidden. */
  /** A canvas freshness crop, restricted to the same isolated child viewport. */
  async captureRegion(id:string,region:{x:number;y:number;width:number;height:number}):Promise<Buffer> {
    this.strictTarget(id);
    const tab=this.get(id),wc=tab.view.webContents,bounds=tab.view.getBounds();
    const {x,y,width,height}=region;
    if(![x,y,width,height].every(Number.isFinite)||x<0||y<0||width<=0||height<=0||x+width>bounds.width||y+height>bounds.height||width*height>2_000_000)
      throw new Error('The capture region is outside the owned browser viewport.');
    const left=Math.floor(x),top=Math.floor(y),right=Math.ceil(x+width),bottom=Math.ceil(y+height);
    if(right>bounds.width||bottom>bounds.height)throw new Error('The rounded capture region exceeds the viewport.');
    const image=await wc.capturePage({x:left,y:top,width:right-left,height:bottom-top},{stayHidden:true});
    this.strictTarget(id);
    return image.toPNG();
  }

  async capture(id: string): Promise<Buffer> {
    const image = await this.get(id).view.webContents.capturePage(undefined, { stayHidden: true, stayAwake: false });
    if (image.isEmpty()) throw new Error("The page produced an empty picture.");
    return image.toJPEG(70);
  }

  /** Why the tab's last page was refused, for the agent; null if it wasn't. */
  blockReason(id: string): string | null {
    return this.tabs.find((t) => t.id === id)?.blocked?.reason ?? null;
  }

  // -- agent side ----------------------------------------------------------

  attach(id: string): CdpSession {
    const tab = this.get(id);
    if (tab.session) return tab.session;
    const dbg = tab.view.webContents.debugger;
    if (!dbg.isAttached()) dbg.attach("1.3");
    tab.session = debuggerSession(dbg);
    this.changed();
    return tab.session;
  }

  /** Draws the agent's cursor where it's about to act; resolves when it has arrived. */
  async showPointer(id: string, p: PointerEvent): Promise<void> {
    const wc = this.tabs.find((t) => t.id === id)?.view.webContents;
    if (!wc || wc.isDestroyed()) return;
    await wc.executeJavaScriptInIsolatedWorld(CURSOR_WORLD_ID, [{ code: cursorScript(p) }]);
  }

  /** Lets go of every tab without closing any; the user keeps browsing. */
  release(): void {
    this.revokeBackgroundInput();
    for (const t of this.tabs) this.detach(t);
    this.changed();
  }

  // -- internals -------------------------------------------------------------

  private get(id: string): Tab {
    const tab = this.tabs.find((t) => t.id === id);
    if (!tab) throw new Error(`No embedded tab ${id}.`);
    return tab;
  }

  private detach(tab: Tab): void {
    this.revokeBackgroundInput();
    if (!tab.session) return;
    tab.session = null;
    if (tab.view.webContents.isDestroyed()) {
      for (const l of this.detachListeners) l(tab.id);
      return;
    }
    const dbg = tab.view.webContents.debugger;
    dbg.removeAllListeners("message");
    dbg.removeAllListeners("detach");
    try {
      if (dbg.isAttached()) dbg.detach();
    } catch {
      // Already gone with its page.
    }
    for (const l of this.detachListeners) l(tab.id);
    this.wireDetach(tab);
  }

  private forget(tab: Tab): void {
    this.revokeBackgroundInput();
    this.cancelPendingDownloads(tab.id);
    this.strictPages.delete(tab.view.webContents);
    const i = this.tabs.indexOf(tab);
    if (i >= 0) this.tabs.splice(i, 1);
    this.detach(tab);
    if (this.win && !this.win.isDestroyed()) this.win.contentView.removeChildView(tab.view);
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
  }

  /**
   * The active tab is always drawn: a hidden page ignores clicks, and the
   * agent keeps working with the pane closed or the window locked. When the
   * user should not see it, it is parked outside the window but for one
   * pixel in the rounded bottom-left corner, which macOS clips. Wholly
   * outside, Chromium counts the page as hidden again.
   */
  private layout(): void {
    for (const t of this.tabs) {
      if (t.view.webContents.isDestroyed()) continue;
      if (this.layoutSuspended || this.liveResizing || this.splitDragging || t.id !== this.active) {
        t.view.setVisible(false);
        continue;
      }
      const shown = this.bounds !== null && !this.covered;
      // Position before making the view interactive. beginLayout genuinely
      // hides while HTML changes; after a null commit retain the existing
      // offscreen parking used by background agent CDP interactions.
      t.view.setBounds(shown ? this.bounds! : this.parked());
      t.view.setVisible(true);
    }
  }

  private parked(): { x: number; y: number; width: number; height: number } {
    const height = this.win && !this.win.isDestroyed() ? this.win.getContentBounds().height : this.size.height;
    return { x: 1 - this.size.width, y: height - 1, ...this.size };
  }

  private changed(): void {
    const s = this.state;
    for (const l of this.listeners) l(s);
  }

  private wireDetach(tab: Tab): void {
    tab.view.webContents.debugger.once("detach", () => {
      this.revokeBackgroundInput();
      // e.g. the page crashed or DevTools took over.
      if (!tab.session) return;
      tab.session = null;
      tab.view.webContents.debugger.removeAllListeners("message");
      for (const l of this.detachListeners) l(tab.id);
      this.changed();
    });
  }

  /** Google's refusal page, or Google asking again for a sign-in that came from Chrome. */
  private markSignIn(tab: Tab, url: string): void {
    const refused = googleRefusedSignIn(url);
    const ended = googleSignInEnded(url, this.carried());
    const passkey = googleSignInPage(url) ? googlePasskeyChallenge(url) : tab.passkey === true;
    if (refused === (tab.signInRefused === true) && ended === (tab.signInEnded === true) && passkey === (tab.passkey === true)) return;
    tab.signInRefused = refused;
    tab.signInEnded = ended;
    tab.passkey = passkey;
    this.changed();
  }

  private navigation(tab: Tab, url = tab.view.webContents.getURL(), title = tab.view.webContents.getTitle()): void {
    tab.lastUrl = url; tab.visitedAt = Date.now();
    for (const listener of this.navigationListeners) listener({ id: tab.id, url, title, userOwned: tab.userOwned });
  }

  private wire(tab: Tab): void {
    const wc = tab.view.webContents;
    const update = () => this.changed();
    wc.on("did-start-loading", () => { tab.loadFailed = false; update(); });
    wc.on("did-stop-loading", update);
    wc.on("did-navigate", update);
    wc.on("did-navigate-in-page", update);
    wc.on("page-title-updated", update);
    wc.on("render-process-gone", () => { this.revokeBackgroundInput(); tab.documentRevision = (tab.documentRevision ?? 0) + 1; tab.favicon = undefined; tab.loadFailed = true; tab.failure = { kind: "crashed" }; this.cancelPendingDownloads(tab.id); this.changed(); });
    wc.on("did-fail-load", (_e, code, _description, url, isMainFrame) => {
      if (!isMainFrame || code === -3) return;
      tab.initialTarget = undefined;
      tab.loadFailed = true; tab.failure = { kind: "load", code };
      if (webUrl(url)) tab.lastUrl = url;
      this.changed();
    });
    wc.on("did-finish-load", () => { if (!tab.loadFailed) tab.failure = undefined; this.changed(); });
    wc.on("found-in-page", (_e, result) => {
      if (tab.findRequest !== result.requestId) return;
      tab.findResult = { matches: result.matches, activeMatchOrdinal: result.activeMatchOrdinal, finalUpdate: result.finalUpdate };
      this.changed();
    });
    wc.on("page-favicon-updated", (_e, icons) => {
      const revision = tab.faviconRevision = (tab.faviconRevision ?? 0) + 1;
      const document = tab.documentRevision ?? 0, url = wc.getURL(), win = this.win;
      let png: string | undefined;
      for (const icon of icons.slice(0, 8)) {
        if (typeof icon === "string") png = faviconPng(icon);
        if (png) break;
      }
      // A newer favicon, cross-document navigation, crash, close or host change
      // invalidates the result even if its URL/tab ID happened to be reused.
      if (!win || this.win !== win || win.isDestroyed() || wc.isDestroyed() || !this.tabs.includes(tab) ||
        (tab.documentRevision ?? 0) !== document || tab.faviconRevision !== revision || wc.getURL() !== url) return;
      tab.favicon = png;
      this.changed();
    });
    wc.on("page-title-updated", (_e, title) => this.navigation(tab, wc.getURL(), title));
    wc.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument) {
        tab.documentRevision = (tab.documentRevision ?? 0) + 1;
        const hadFavicon = tab.favicon !== undefined; tab.favicon = undefined;
        this.cancelPendingDownloads(tab.id);
        if (hadFavicon) this.changed();
      }
      if (!details.isMainFrame || details.isSameDocument || (!tab.blocked && !tab.passkey && !tab.signInRefused && !tab.signInEnded)) return;
      tab.blocked = null;
      tab.passkey = false;
      tab.signInRefused = false;
      tab.signInEnded = false;
      this.changed();
    });
    wc.on("did-navigate", (_e, url) => {
      // Dev builds only: Google's sign-in pages by path (no query), to confirm the refused page's address.
      if (!app.isPackaged && /^https:\/\/accounts\.google\.com\//.test(url)) console.log("[vunemi] sign-in page:", new URL(url).pathname);
      tab.initialTarget = undefined;
      tab.findRequest = undefined; tab.findText = undefined; tab.findResult = undefined; tab.favicon = undefined;
      this.navigation(tab, url);
      this.markSignIn(tab, url);
    });
    // Google moves to its refusal page inside the page (no new load), and away from it the same way.
    wc.on("did-navigate-in-page", (_e, url, isMainFrame) => {
      if (!isMainFrame) return;
      this.navigation(tab, url);
      this.markSignIn(tab, url);
    });
    // The note explains the native prompt when configured, and the fallback otherwise.
    wc.ipc.on("vunemi:passkey", () => {
      if (tab.passkey) return;
      tab.passkey = true;
      this.changed();
    });
    this.wireDetach(tab);
    wc.on("did-finish-load", () => void this.declineConsent(tab));

    // Only web pages; a page can't steer the view to file:, chrome: etc.
    wc.on("will-navigate", (e, url) => {
      if (!webUrl(url)) e.preventDefault();
    });
    wc.on("will-redirect", (e, url) => {
      if (!webUrl(url)) e.preventDefault();
    });
    // target=_blank and window.open become tabs here, never native windows.
    // Chromium makes the page itself, so a pop-up keeps window.opener: a
    // "Sign in with…" window hands its answer back to the page that opened it.
    wc.setWindowOpenHandler(({ url }) => {
      if (!webUrl(url) || !this.win || this.win.isDestroyed()) return { action: "deny" };
      return {
        action: "allow",
        // A tab stays when the tab that opened it closes, as in a browser.
        outlivesOpener: true,
        overrideBrowserWindowOptions: { webPreferences: this.tabPreferences() },
        createWindow: (options) => {
          // At run time the options carry the page Chromium made, as `webContents`; the types leave it out.
          const { webContents: contents, ...rest } = options as WebContentsViewConstructorOptions & { webContents?: WebContents };
          const view = new WebContentsView({ ...rest, ...(contents ? { webContents: contents } : {}) });
          // An inactive opener cannot bring a research popup forward. A user
          // takeover activates it first, restoring normal foreground sign-in.
          this.adopt(view, { opener: tab.id, background: this.active !== tab.id });
          return view.webContents;
        },
      };
    });
    wc.on("destroyed", () => {
      this.revokeBackgroundInput();
      this.cancelPendingDownloads(tab.id);
      if (this.tabs.includes(tab)) {
        this.traceLayout({ phase: "lifecycle", reason: { kind: "tab-destroyed" }, epoch: this.layoutEpoch, active: this.active !== null });
        this.tabs.splice(this.tabs.indexOf(tab), 1);
        if (tab.session) for (const l of this.detachListeners) l(tab.id);
        if (this.active === tab.id) this.active = this.foregroundSuccessor();
        this.layout();
        this.changed();
      }
    });
  }

  /**
   * Google and Trivago ask for cookie choices before a travel offer: Google
   * is answered "Reject all", as the flight search does, once per tab so a
   * page that keeps asking can't loop; Trivago "Essential cookies only".
   * Never "Accept".
   */
  private async declineConsent(tab: Tab): Promise<void> {
    if (!tab.consent) return;
    const wc = tab.view.webContents;
    if (trivagoPage(wc.getURL())) {
      await wc.executeJavaScript(DECLINE_TRIVAGO_COOKIES).catch(() => {});
      return;
    }
    if (tab.consent !== "decline") return;
    let html: string;
    try {
      html = String(await wc.executeJavaScript("document.documentElement.outerHTML"));
    } catch {
      return;
    }
    const form = consentDecline(wc.getURL(), html);
    if (!form || tab.consent !== "decline") return;
    tab.consent = "declined";
    // Sent beside the page, as the flight search does: Google Flights fails
    // to start when it is reached through the consent service's redirect.
    try {
      await wc.session.fetch(form.action, { method: "POST", body: form.body, credentials: "include", signal: AbortSignal.timeout(30_000) });
    } catch {
      return;
    }
    if (wc.isDestroyed()) return;
    const next = consentReturn(form.body.get("continue"));
    if (next) void wc.loadURL(next).catch(() => {});
    else wc.reload();
  }

  /** Remembers a refused page so the pane can say why and where to trust it. */
  private refused(webContentsId: number | undefined, url: string, reason: string): void {
    const tab = this.tabs.find((t) => t.id === String(webContentsId));
    if (!tab) return;
    const site = trustableHost(url);
    const host = "host" in site ? site.host : hostName(url);
    tab.blocked = { host, trustable: "host" in site && trustWouldOpen(reason), reason };
    this.changed();
  }

  private cancelPendingDownloads(tabId: string): void {
    for (const pending of this.pendingDownloads.values()) if (pending.tabId === tabId) pending.cancel();
  }

  private download(event: { preventDefault(): void }, item: DownloadItem, source: WebContents, ses: Session): void {
    const win = this.win, tab = this.tabs.find(tab => tab.view.webContents === source);
    const url = item.getURL(), initialUrl = source?.getURL();
    const allowedUrl = () => item.getURL() === url && /^https?:\/\//i.test(url) && !checkNavigation(url, this.trusted());
    if (!win || win.isDestroyed() || !tab || source.isDestroyed() || this.ses !== ses ||
      this.downloads >= MAX_DOWNLOADS || item.getTotalBytes() > MAX_DOWNLOAD_BYTES || !allowedUrl()) {
      event.preventDefault(); return;
    }
    // Reserve the lifetime count before awaiting a policy decision; concurrent asks
    // cannot bypass the limit. A pending item is never allowed to stream to disk.
    item.pause(); this.downloads += 1;
    const id = randomUUID(), dir = app.getPath("downloads");
    let path = join(dir, uniqueIn(dir, safeName(item.getFilename())));
    if (this.downloadViews.some(view => view.name === basename(path))) path = join(dir, `${id}-${basename(path)}`);
    // Electron decides whether to show a save dialog when will-download returns.
    // Set the controlled destination synchronously while the item is paused.
    item.setSavePath(path);
    const view: BrowserDownload = { id, name: basename(path), received: item.getReceivedBytes(), total: item.getTotalBytes(), state: "progressing" };
    this.downloadViews.push(view);
    let finished = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const live = () => this.win === win && !win.isDestroyed() && this.ses === ses &&
      this.tabs.includes(tab) && !source.isDestroyed() && source.getURL() === initialUrl;
    const finish = (state: BrowserDownload["state"]) => {
      if (finished) return;
      finished = true;
      view.received = item.getReceivedBytes(); view.total = item.getTotalBytes(); view.state = state;
      this.activeDownloads.delete(id); this.pendingDownloads.delete(id);
      if (timeout) clearTimeout(timeout);
      item.removeListener("updated", updated); item.removeListener("done", done);
      this.downloadsChanged();
      if (state === "completed") {
        const info: Downloaded = { name: view.name, path, bytes: view.received, url };
        for (const listener of this.downloadListeners) listener(info);
      }
    };
    const cancel = () => { if (!finished) { item.cancel(); finish("cancelled"); } };
    const updated = () => {
      if (!allowedUrl() || item.getReceivedBytes() > MAX_DOWNLOAD_BYTES || item.getTotalBytes() > MAX_DOWNLOAD_BYTES || this.win !== win || win.isDestroyed()) { cancel(); return; }
      view.received = item.getReceivedBytes(); view.total = item.getTotalBytes();
      view.state = item.getState() === "interrupted" ? "interrupted" : "progressing";
      this.downloadsChanged();
    };
    const done = (_event: unknown, state: string) => finish(state === "completed" && item.getReceivedBytes() <= MAX_DOWNLOAD_BYTES ? "completed" : state === "cancelled" ? "cancelled" : "interrupted");
    this.activeDownloads.set(id, cancel);
    item.on("updated", updated); item.once("done", done);
    this.pendingDownloads.set(id, { tabId: tab.id, cancel });
    timeout = setTimeout(cancel, 90_000); timeout.unref();
    this.downloadsChanged();
    const decide = this.downloadDecision;
    void Promise.resolve().then(() => finished || !live() ? false : decide(url, initialUrl)).then(allowed => {
      if (finished) return;
      if (!allowed || !live() || !allowedUrl() || item.getTotalBytes() > MAX_DOWNLOAD_BYTES || item.getReceivedBytes() > MAX_DOWNLOAD_BYTES || item.getState() !== "progressing") { cancel(); return; }
      this.pendingDownloads.delete(id);
      if (timeout) clearTimeout(timeout);
      item.resume();
    }).catch(cancel);
  }

  private secureSession(ses: Session): void {
    if (this.ses === ses) return;
    this.ses = ses;
    secureWebSession(ses, { trusted: this.trusted, refused: (details, reason) => this.refused(details.webContentsId, details.url, reason) });
    // The pinned C++ delegate handles hybrid accounts before emitting this event.
    // Retain the guarded JS picker for TouchID/USB; never intercept hybrid assertions.
    ses.on("select-webauthn-account", (_event, details, callback) => {
      const frame = details.frame;
      const wc = frame ? webContents.fromFrame(frame) : undefined;
      const win = this.win;
      const tab = wc && this.tabs.find((t) => t.view.webContents === wc);
      const current = () => !!(win && !win.isDestroyed() && win.isVisible() && !this.covered && this.bounds && tab &&
        this.active === tab.id && wc && !wc.isDestroyed() && frame && !frame.detached &&
        wc.mainFrame === frame && wc.getURL() === url && frame.url === url && this.tabs.includes(tab));
      const url = frame?.url ?? "";
      if (this.choosingPasskey || !win?.isFocused() || !current()) { callback(); return; }
      this.choosingPasskey = true;
      const abort = new AbortController();
      const invalidate = () => abort.abort();
      const navigated = (details: { isMainFrame: boolean; isSameDocument: boolean }) => { if (details.isMainFrame && !details.isSameDocument) invalidate(); };
      wc!.on("did-start-navigation", navigated);
      wc!.on("destroyed", invalidate);
      wc!.on("render-process-gone", invalidate);
      const timer = setTimeout(invalidate, 90_000);
      const poll = setInterval(() => { if (!current()) abort.abort(); }, 200);
      const label = (v: string) => v.replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 150);
      void chooseWebAuthnAccount({
        url, relyingPartyId: details.relyingPartyId, accounts: details.accounts, current, signal: abort.signal,
        choose: async (accounts, rp, signal) => {
          const { response } = await dialog.showMessageBox(win!, {
            type: "question", title: t("pane.passkeyChoose"), message: t("pane.passkeyChoose"),
            detail: t("pane.passkeyChooseFor", { site: rp }),
            buttons: [t("common.cancel"), ...accounts.map((a, i) => label(a.displayName || a.name || `${i + 1}`))],
            defaultId: 0, cancelId: 0, noLink: true, signal,
          });
          return response - 1;
        },
      }).then((id) => callback(id), () => callback()).finally(() => {
        clearTimeout(timer); clearInterval(poll);
        wc!.removeListener("did-start-navigation", navigated);
        wc!.removeListener("destroyed", invalidate);
        wc!.removeListener("render-process-gone", invalidate);
        this.choosingPasskey = false;
      });
    });
    ses.on("will-download", (e, item, source) => this.download(e, item, source, ses));
  }
}

function hostName(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url.slice(0, 100);
  }
}

/** Keeps a page from choosing where its file lands or what it is called. */
export function safeName(name: string): string {
  const clean = basename(name).replace(/[/\\:\u0000]/g, "_").replace(/^\.+/, "").slice(0, 120);
  return clean || "indirilen";
}

export function uniqueIn(dir: string, name: string): string {
  if (!existsSync(join(dir, name))) return name;
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  for (let n = 2; n < 1000; n++) {
    const candidate = `${stem} ${n}${ext}`;
    if (!existsSync(join(dir, candidate))) return candidate;
  }
  return `${stem}-${Date.now()}${ext}`;
}

/** One of the Vunemi window's tabs, as a BrowserBackend. Tab ids are webContents ids. */
export class EmbeddedBackend implements BrowserBackend {
  readonly kind = "embedded" as const;

  constructor(private readonly browser: EmbeddedBrowser) {}

  get connected(): boolean {
    return this.browser.available;
  }

  async strictTarget(targetId:string) { return this.browser.strictTarget(targetId); }

  async listTabs(): Promise<TabInfo[]> {
    return this.browser.state.tabs.map((t) => ({ targetId: t.id, url: t.url, title: t.title }));
  }

  async openTab(url: string, options?: { background?: boolean }): Promise<string> {
    return this.browser.open(url, options);
  }

  async closeTab(targetId: string): Promise<void> {
    this.browser.close(targetId, "agent");
  }

  setUserOwned(targetId: string): void { this.browser.setUserOwned(targetId); }

  async activateTab(targetId: string): Promise<void> {
    this.browser.activate(targetId);
  }

  async attach(targetId: string): Promise<CdpSession> {
    return this.browser.attach(targetId);
  }

  blockReason(targetId: string): string | null {
    return this.browser.blockReason(targetId);
  }

  /**
   * With the window closed the task goes on, but Chromium stops drawing the
   * page (measured 26 Sep: document.hidden, no animation frames, while the
   * accessibility tree still reads). capturePage counts as a viewer for the
   * moment of the picture, so it comes out current; stayHidden keeps the
   * window where the user put it.
   */
  async captureRegion(targetId:string,region:{x:number;y:number;width:number;height:number}):Promise<Buffer> { return this.browser.captureRegion(targetId,region); }

  async capture(targetId: string): Promise<Buffer> {
    return this.browser.capture(targetId);
  }

  onDetach(listener: (targetId: string) => void): () => void {
    return this.browser.onDetach(listener);
  }

  async close(): Promise<void> {
    this.browser.release();
  }
}
