import type { CookiesSetDetails } from "electron";
import { type ChromeCookie, toElectronCookie } from "./cookies.js";
import type { SignInBrowser } from "./find.js";

export type HandoffState = { tabId: string; browser: string } | null;

/** The plain browser process the user signs in with. */
export interface BrowserProcess {
  pid?: number;
  exitCode: number | null;
  once(event: "exit", listener: () => void): unknown;
}

export interface HandoffDeps {
  find: () => SignInBrowser | null;
  /** Starts the browser as the user would: no debugging, no automation flags. */
  spawnPlain: (path: string, args: string[]) => BrowserProcess | Promise<BrowserProcess>;
  /** Asks the browser to quit as from its own menu (so it saves its cookies) and waits for it. */
  quit: (child: BrowserProcess) => Promise<void>;
  /** Reopens the closed profile out of sight and reads its cookies. */
  readCookies: (path: string, profileDir: string) => Promise<ChromeCookie[]>;
  /** Vunemi's own browser profile, never the user's. */
  profileDir: string;
  setCookie: (cookie: CookiesSetDetails) => Promise<void>;
  /** Reloads a pane tab; may throw when the tab is gone. */
  reload: (tabId: string) => void;
  /** Counts and domains only: a cookie's value is never passed here. */
  log: (line: string) => void;
  /** The sites a session was carried for (names only), when any. */
  onCarried?: (sites: string[]) => void;
}

interface Open {
  tabId: string;
  browser: SignInBrowser;
  child: BrowserProcess;
  finishing: boolean;
}

/**
 * Opens a page in a real Chrome-family browser so the user can sign in there (passkeys,
 * Google), then brings that browser profile's cookies into the pane's session.
 *
 * The browser runs plain while the user signs in: a browser started for DevTools reports
 * itself as automated (navigator.webdriver), and Google refuses those. Only once it has
 * quit is the profile reopened, out of sight, to read its cookies over a private pipe.
 * One window at a time; the user ends it with Done, Cancel or by quitting the browser.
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
    return this.open ? { tabId: this.open.tabId, browser: this.open.browser.name } : null;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async start(tabId: string, url: string): Promise<void> {
    const profile = `--user-data-dir=${this.deps.profileDir}`;
    if (this.open) {
      // The running browser takes the page as a new tab and comes forward; this process just hands it over.
      if (!this.open.finishing) await Promise.resolve(this.deps.spawnPlain(this.open.browser.path, [profile, url])).catch(() => {});
      return;
    }
    if (!this.found) this.found = this.deps.find();
    if (!this.found) {
      this.changed();
      return;
    }
    const browser = this.found;
    let child: BrowserProcess;
    try {
      child = await this.deps.spawnPlain(browser.path, [profile, "--no-first-run", "--no-default-browser-check", url]);
    } catch (err) {
      this.deps.log(`couldn't start ${browser.name}: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    // Pressed twice while the browser was starting: the first press won.
    if (this.open) return;
    const open: Open = { tabId, browser, child, finishing: false };
    this.open = open;
    child.once("exit", () => {
      // The user quit the browser: its cookies are saved, so they can still be carried.
      if (this.open === open && !open.finishing) void this.finish(open, false);
    });
    this.changed();
  }

  async done(): Promise<{ carried: number }> {
    const open = this.open;
    if (!open || open.finishing) return { carried: 0 };
    return this.finish(open, true);
  }

  async cancel(): Promise<void> {
    const open = this.open;
    if (!open || open.finishing) return;
    open.finishing = true;
    await this.deps.quit(open.child).catch(() => {});
    this.end(open);
  }

  private async finish(open: Open, quit: boolean): Promise<{ carried: number }> {
    open.finishing = true;
    if (quit) await this.deps.quit(open.child).catch(() => {});
    let carried = 0;
    try {
      const cookies = await this.deps.readCookies(open.browser.path, this.deps.profileDir);
      const domains = new Set<string>();
      let partitioned = 0;
      let rejected = 0;
      for (const c of cookies) {
        // Electron can't set a partitioned cookie; it stays behind.
        if (c.partitionKey) {
          partitioned++;
          continue;
        }
        try {
          await this.deps.setCookie(toElectronCookie(c));
          carried++;
          domains.add(c.domain.replace(/^\./, ""));
        } catch {
          rejected++;
          // Electron refused this one (an odd domain or prefix); the rest still go.
        }
      }
      this.deps.log(`read ${cookies.length}; carried ${carried} cookies for ${domains.size} sites; skipped ${partitioned} partitioned; rejected ${rejected}`);
      if (domains.size) this.deps.onCarried?.([...domains]);
    } catch (err) {
      this.deps.log(`couldn't read the browser's cookies: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      this.deps.reload(open.tabId);
    } catch {
      // The tab was closed meanwhile; the cookies are in the session anyway.
    }
    this.end(open);
    return { carried };
  }

  private end(open: Open): void {
    if (this.open === open) {
      this.open = null;
      this.changed();
    }
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }
}
