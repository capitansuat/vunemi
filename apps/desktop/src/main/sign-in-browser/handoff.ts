import type { CookiesSetDetails } from "electron";
import type { PipeCdp } from "./cdp-pipe.js";
import { type ChromeCookie, cookiesFor, toElectronCookie, visitedHost } from "./cookies.js";
import type { SignInBrowser } from "./find.js";

export type HandoffState = { tabId: string; browser: string } | null;

interface BrowserChild {
  pid?: number;
  once(event: "exit", listener: () => void): unknown;
  kill(): boolean;
}

export interface HandoffDeps {
  find: () => SignInBrowser | null;
  launch: (path: string, args: string[]) => { child: BrowserChild; cdp: Pick<PipeCdp, "send" | "on" | "close"> };
  /** Vunemi's own browser profile, never the user's. */
  profileDir: string;
  setCookie: (cookie: CookiesSetDetails) => Promise<void>;
  /** Reloads a pane tab; may throw when the tab is gone. */
  reload: (tabId: string) => void;
  /** Counts and domains only: a cookie's value is never passed here. */
  log: (line: string) => void;
}

interface Open {
  tabId: string;
  browser: string;
  child: BrowserChild;
  cdp: Pick<PipeCdp, "send" | "on" | "close">;
  hosts: Set<string>;
  pages: Map<string, string>;
  exited: boolean;
  finishing: boolean;
}

/** How long Chrome gets to quit on its own (and save its profile) before it is stopped. */
const QUIT_GRACE_MS = 5000;

/**
 * Opens a page in a real Chrome-family browser so the user can sign in there (passkeys,
 * Google), then copies the cookies of the sites the sign-in went through into the pane's
 * session. One window at a time; the user ends it with Done, Cancel or by closing it.
 */
export class SignInHandoff {
  private found: SignInBrowser | null | undefined;
  private open: Open | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly deps: HandoffDeps) {}

  /** The browser's name; looked for once, and again when sign-in is asked for and none was found. */
  get browser(): string | null {
    if (this.found === undefined) this.found = this.deps.find();
    return this.found?.name ?? null;
  }

  get state(): HandoffState {
    return this.open ? { tabId: this.open.tabId, browser: this.open.browser } : null;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async start(tabId: string, url: string): Promise<void> {
    if (this.open) {
      const page = this.open.pages.keys().next().value;
      if (page) await this.open.cdp.send("Target.activateTarget", { targetId: page }).catch(() => {});
      return;
    }
    if (!this.found) this.found = this.deps.find();
    if (!this.found) {
      this.changed();
      return;
    }
    const { name, path } = this.found;
    const { child, cdp } = this.deps.launch(path, [
      `--user-data-dir=${this.deps.profileDir}`,
      "--remote-debugging-pipe",
      "--no-first-run",
      "--no-default-browser-check",
      url,
    ]);
    const open: Open = { tabId, browser: name, child, cdp, hosts: new Set(), pages: new Map(), exited: false, finishing: false };
    const host = visitedHost(url);
    if (host) open.hosts.add(host);
    this.open = open;

    const seen = ({ targetInfo }: { targetInfo?: { targetId: string; type: string; url: string } }) => {
      if (!targetInfo || targetInfo.type !== "page") return;
      open.pages.set(targetInfo.targetId, targetInfo.url);
      const h = visitedHost(targetInfo.url);
      if (h) open.hosts.add(h);
    };
    cdp.on("Target.targetCreated", seen);
    cdp.on("Target.targetInfoChanged", seen);
    cdp.on("Target.targetDestroyed", ({ targetId }: { targetId: string }) => {
      if (!open.pages.delete(targetId) || open.pages.size > 0) return;
      // Closing the last window doesn't quit Chrome on a Mac; the pipe still answers.
      if (this.open === open) void this.done();
    });
    child.once("exit", () => {
      open.exited = true;
      if (this.open !== open || open.finishing) return;
      this.deps.log("browser closed before cookies could be read");
      this.end(open);
    });
    this.changed();
    try {
      await cdp.send("Target.setDiscoverTargets", { discover: true });
    } catch {
      // The browser went away at once; the exit handler has ended it.
    }
  }

  async done(): Promise<{ carried: number }> {
    const open = this.open;
    if (!open || open.finishing) return { carried: 0 };
    open.finishing = true;
    let carried = 0;
    try {
      const { cookies } = await open.cdp.send<{ cookies: ChromeCookie[] }>("Storage.getCookies");
      const { keep, partitioned } = cookiesFor(cookies, open.hosts);
      for (const c of keep) {
        try {
          await this.deps.setCookie(toElectronCookie(c));
          carried++;
        } catch {
          // Electron refused this one (an odd domain or prefix); the rest still go.
        }
      }
      this.deps.log(`carried ${carried} cookies for ${[...open.hosts].join(", ")}; skipped ${partitioned} partitioned`);
    } catch {
      this.deps.log("browser closed before cookies could be read");
    }
    await this.quit(open);
    try {
      this.deps.reload(open.tabId);
    } catch {
      // The tab was closed meanwhile; the cookies are in the session anyway.
    }
    this.end(open);
    return { carried };
  }

  async cancel(): Promise<void> {
    const open = this.open;
    if (!open || open.finishing) return;
    open.finishing = true;
    await this.quit(open);
    this.end(open);
  }

  private async quit(open: Open): Promise<void> {
    if (open.exited) return;
    await open.cdp.send("Browser.close").catch(() => {});
    const timer = setTimeout(() => {
      if (!open.exited) open.child.kill();
    }, QUIT_GRACE_MS);
    timer.unref?.();
  }

  private end(open: Open): void {
    open.cdp.close();
    if (this.open === open) {
      this.open = null;
      this.changed();
    }
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }
}
