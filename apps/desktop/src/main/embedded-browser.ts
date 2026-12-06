import { t } from "@vunemi/i18n";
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

import { app, dialog, session, webContents, WebContentsView, type BrowserWindow, type CookiesSetDetails, type LoadURLOptions, type PostBody, type Session, type WebContents, type WebContentsViewConstructorOptions, type WebPreferences } from "electron";
import { randomUUID } from "node:crypto";
import { existsSync, renameSync } from "node:fs";
import { basename, join } from "node:path";
import { trustableHost, trustWouldOpen, type BrowserBackend, type CdpSession, type PointerEvent, type TabInfo, type TrustedSites } from "@vunemi/browser";
import { CURSOR_WORLD_ID, cursorScript } from "./agent-cursor.js";
import { consentDecline, consentReturn } from "./flights/search.js";
import { DECLINE_TRIVAGO_COOKIES, trivagoPage } from "./travel.js";
import { secureWebSession } from "./web-session.js";
import type { EmbeddedState, PaneBounds } from "../shared/ipc.js";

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

interface Tab {
  id: string;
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

export class EmbeddedBrowser {
  private readonly strictOwnerId = randomUUID();
  private readonly strictPages = new WeakSet<WebContents>();
  private win: BrowserWindow | null = null;
  private readonly tabs: Tab[] = [];
  private active: string | null = null;
  private bounds: PaneBounds | null = null;
  /** The pane's last size, kept while it is closed so the page's layout does not change. */
  private size = { width: 1024, height: 800 };
  private covered = false;
  private readonly listeners = new Set<(s: EmbeddedState) => void>();
  private readonly detachListeners = new Set<(id: string) => void>();
  private readonly downloadListeners = new Set<(d: Downloaded) => void>();
  private downloads = 0;
  private ses: Session | null = null;
  private nativePasskeys = false;
  private choosingPasskey = false;

  setNativePasskeys(enabled: boolean): void { this.nativePasskeys = enabled; this.changed(); }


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
  setHost(win: BrowserWindow): void {
    this.win = win;
    // A parked page follows the window's bottom edge.
    win.on("resize", () => this.layout());
    win.on("closed", () => {
      for (const t of [...this.tabs]) this.forget(t);
      this.win = null;
      this.changed();
    });
  }

  get available(): boolean {
    return this.win !== null && !this.win.isDestroyed();
  }

  async clearData(): Promise<void> {
    for (const tab of [...this.tabs]) this.close(tab.id);
    const browserSession = this.ses ?? session.fromPartition(PARTITION);
    await browserSession.clearStorageData();
    await browserSession.clearCache();
    await browserSession.clearAuthCache();
  }

  get state(): EmbeddedState {
    return {
      tabs: this.tabs.filter((t) => !t.view.webContents.isDestroyed()).map((t) => {
        const wc = t.view.webContents;
        return {
          id: t.id,
          url: wc.getURL(),
          title: wc.getTitle() || wc.getURL() || "Yeni sekme",
          loading: wc.isLoading(),
          canGoBack: wc.navigationHistory.canGoBack(),
          canGoForward: wc.navigationHistory.canGoForward(),
          agent: t.session !== null,
          blocked: t.blocked ? { host: t.blocked.host, trustable: t.blocked.trustable } : null,
          passkey: t.passkey === true,
          signInRefused: t.signInRefused === true,
          signInEnded: t.signInEnded === true,
        };
      }),
      nativePasskeys: this.nativePasskeys,
      activeId: this.active,
      signIn: this.signIn(),
    };
  }

  /** Attest only isolated child pages created here, never the host approval UI. */
  strictTarget(id: string): {ownerId:string;kind:'owned-web-content';protected:false;hostPid:number} {
    const tab=this.tabs.find(t=>t.id===id),wc=tab?.view.webContents;
    if(!this.available || !wc || wc.isDestroyed() || String(wc.id)!==id || wc===this.win?.webContents || !this.ses || wc.session!==this.ses)
      throw new Error('This target is not a live owned browser child.');
    // Membership is issued only at the isolated no-preload construction below.
    if(!this.strictPages.has(wc))
      throw new Error('Privileged or control-plane content cannot be a strict browser target.');
    return {ownerId:this.strictOwnerId,kind:'owned-web-content',protected:false,hostPid:process.pid};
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

  // -- user and agent share these ------------------------------------------

  open(raw: string, opts: { declineCookies?: boolean; postBody?: PostBody; referrer?: string } = {}): string {
    const win = this.win;
    if (!win || win.isDestroyed()) throw new Error("The Vunemi window is closed.");
    const url = webUrl(raw);
    if (!url) throw new Error("Only http(s) pages can be opened.");

    // Before the first page: a page made earlier keeps Electron's own user agent,
    // and so does every pop-up it opens.
    this.secureSession(session.fromPartition(PARTITION));
    const view = new WebContentsView({ webPreferences: this.tabPreferences() });
    const tab = this.adopt(view, opts);
    void view.webContents.loadURL(url, newTabLoad(opts)).catch(() => {});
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

  /** Makes a view a tab of the pane and shows it. */
  private adopt(view: WebContentsView, opts: { declineCookies?: boolean; opener?: string }): Tab {
    const win = this.win;
    if (!win || win.isDestroyed()) throw new Error("The Vunemi window is closed.");
    this.secureSession(view.webContents.session);
    this.strictPages.add(view.webContents);
    view.setBackgroundColor("#ffffff");
    // A real size even while the pane is closed, so layout and hit-testing work.
    view.setBounds(this.bounds ?? this.parked());
    const tab: Tab = {
      id: String(view.webContents.id),
      view,
      session: null,
      blocked: null,
      ...(opts.declineCookies && { consent: "decline" as const }),
      ...(opts.opener && { opener: opts.opener }),
    };
    this.tabs.push(tab);
    this.wire(tab);
    win.contentView.addChildView(view);
    this.activate(tab.id);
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
    this.get(id);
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

  close(id: string): void {
    const tab = this.get(id);
    const i = this.tabs.indexOf(tab);
    this.forget(tab);
    if (this.active === id) this.active = (this.tabs[i] ?? this.tabs[i - 1])?.id ?? null;
    this.layout();
    this.changed();
  }

  /** Where the renderer's pane is, in window coordinates; null hides the page. */
  setBounds(bounds: PaneBounds | null): void {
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
      if (t.id !== this.active) {
        t.view.setVisible(false);
        continue;
      }
      const shown = this.bounds !== null && !this.covered;
      t.view.setVisible(true);
      t.view.setBounds(shown ? this.bounds! : this.parked());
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

  private wire(tab: Tab): void {
    const wc = tab.view.webContents;
    const update = () => this.changed();
    wc.on("did-start-loading", update);
    wc.on("did-stop-loading", update);
    wc.on("did-navigate", update);
    wc.on("did-navigate-in-page", update);
    wc.on("page-title-updated", update);
    wc.on("render-process-gone", update);
    wc.on("did-start-navigation", (details) => {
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
      this.markSignIn(tab, url);
    });
    // Google moves to its refusal page inside the page (no new load), and away from it the same way.
    wc.on("did-navigate-in-page", (_e, url, isMainFrame) => {
      if (!isMainFrame) return;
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
          const view = new WebContentsView(options as WebContentsViewConstructorOptions);
          this.adopt(view, { opener: tab.id });
          return view.webContents;
        },
      };
    });
    wc.on("destroyed", () => {
      if (this.tabs.includes(tab)) {
        this.tabs.splice(this.tabs.indexOf(tab), 1);
        if (tab.session) for (const l of this.detachListeners) l(tab.id);
        if (this.active === tab.id) this.active = this.tabs.at(-1)?.id ?? null;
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

  private secureSession(ses: Session): void {
    if (this.ses === ses) return;
    this.ses = ses;
    secureWebSession(ses, { trusted: this.trusted, refused: (details, reason) => this.refused(details.webContentsId, details.url, reason) });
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
    ses.on("will-download", (e, item) => {
      if (this.downloads >= MAX_DOWNLOADS) return e.preventDefault();
      const total = item.getTotalBytes();
      if (total > MAX_DOWNLOAD_BYTES) return e.preventDefault();

      // Downloads land where downloads land, under a name that is ours.
      const dir = app.getPath("downloads");
      const path = join(dir, uniqueIn(dir, safeName(item.getFilename())));
      item.setSavePath(path);
      this.downloads += 1;
      // A server that doesn't say the size up front is held to it as the bytes arrive.
      item.on("updated", () => {
        if (item.getReceivedBytes() > MAX_DOWNLOAD_BYTES) item.cancel();
      });
      item.once("done", (_event, state) => {
        if (state !== "completed") return;
        const info: Downloaded = { name: basename(path), path, bytes: item.getReceivedBytes(), url: item.getURL() };
        for (const l of this.downloadListeners) l(info);
      });
    });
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

  async openTab(url: string): Promise<string> {
    return this.browser.open(url);
  }

  async closeTab(targetId: string): Promise<void> {
    this.browser.close(targetId);
  }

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
