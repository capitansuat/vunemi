import type { EmbeddedBrowser } from './embedded-browser.js';
import type { BrowserController } from '@vunemi/browser';
import { BrowserLibrary, safeBrowserUrl } from './browser-library.js';
import { browserLibraryQuery, parseBrowserAction } from './browser-experience-input.js';
import type { BrowserDownload, BrowserLibraryView, BrowserSession } from '../shared/browser-experience.js';

type NativeBrowser = Pick<EmbeddedBrowser, 'state' | 'userSession' | 'downloadsView' | 'onState' | 'onNavigation' | 'onUserClosed' | 'onDownloads' | 'setDownloadDecision' | 'open' | 'activate' | 'setUserOwned' | 'find' | 'stopFind' | 'zoom' | 'retry' | 'cancelDownload'>;
interface Options {
  embedded: NativeBrowser;
  browser: Pick<BrowserController, 'follow' | 'setSiteAccess'>;
  library: BrowserLibrary;
  askDownload: (host: string) => Promise<boolean>;
  onLibrary?: (view: BrowserLibraryView) => void;
  onDownloads?: (downloads: BrowserDownload[]) => void;
}
/** Host-owned orchestration. No page script may write history or decide tab ownership. */
export class BrowserExperience {
  private armed = false;
  private stopped = false;
  private restored = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly off: (() => void)[] = [];
  private readonly visited = new Map<string, string>();
  constructor(private readonly opts: Options) {
    opts.browser.setSiteAccess(url => opts.library.siteRule(url).agent === 'allow');
    opts.embedded.setDownloadDecision(async (url, sourceUrl) => {
      const sources = [url, ...(sourceUrl ? [sourceUrl] : [])];
      const rules = () => sources.map(source => opts.library.siteRule(source));
      if (this.stopped || rules().some(rule => rule.downloads === 'block')) return false;
      if (rules().every(rule => rule.downloads === 'allow')) return true;
      let host: string; try { host = new URL(sourceUrl || url).host; } catch { return false; }
      const allowed = await opts.askDownload(host);
      return allowed && !this.stopped && !rules().some(rule => rule.downloads === 'block');
    });
    this.off.push(opts.embedded.onState(() => this.changed()));
    this.off.push(opts.embedded.onNavigation(event => {
      if (!this.armed || this.stopped || !event.userOwned) return;
      try { opts.library.visit(event.url, event.title); } catch { /* Browser remains usable if local storage is unavailable. */ }
    }));
    this.off.push(opts.embedded.onUserClosed(event => {
      if (!this.armed || this.stopped) return;
      try { opts.library.rememberClosed(event.url, event.title); } catch { /* Do not turn closing a page into an app crash. */ }
    }));
    this.off.push(opts.embedded.onDownloads(() => opts.onDownloads?.(opts.embedded.downloadsView)));
  }
  get library(): BrowserLibrary { return this.opts.library; }
  query(value?: unknown): BrowserLibraryView { return this.opts.library.query(browserLibraryQuery(value)); }
  publishLibrary(): void { if (!this.stopped) this.opts.onLibrary?.(this.opts.library.view); }
  private changed(): void {
    if (!this.armed || this.stopped) return;
    for (const tab of this.opts.embedded.state.tabs) {
      if (tab.ownership !== 'user') continue;
      const key = `${tab.url}\n${tab.title}`;
      if (this.visited.get(tab.id) === key) continue;
      this.visited.set(tab.id, key);
      try { this.opts.library.visit(tab.url, tab.title); } catch { /* Optional local history must not break navigation. */ }
    }
    const live = new Set(this.opts.embedded.state.tabs.map(tab => tab.id));
    for (const id of this.visited.keys()) if (!live.has(id)) this.visited.delete(id);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = undefined; this.persist(); }, 250);
    this.timer.unref?.();
  }
  private persist(): void { try { const snapshot = this.opts.embedded.userSession; if (JSON.stringify(snapshot) !== JSON.stringify(this.opts.library.view.session)) this.opts.library.saveSession(snapshot); } catch { /* Keep the prior atomic snapshot. */ } }
  private openSession(session: BrowserSession): void {
    const opened: { id: string; url: string }[] = [];
    for (const entry of session.tabs.slice(0, 20)) {
      const url = safeBrowserUrl(entry.url);
      if (!url || this.opts.embedded.state.tabs.length >= 20) continue;
      try {
        const id = this.opts.embedded.open(url, { background: true });
        this.opts.embedded.setUserOwned(id);
        opened.push({ id, url });
      } catch { /* A blocked or missing destination does not abort other safe restores. */ }
    }
    const chosen = opened.find(tab => tab.url === session.activeUrl) ?? opened[0];
    if (chosen) { this.opts.embedded.activate(chosen.id); this.opts.browser.follow(chosen.id); }
  }
  restoreStartup(): void {
    if (this.restored || this.stopped) return;
    this.restored = true;
    const saved = this.opts.library.view.session;
    // Once the user already has pages, automatic restoration cannot steal their selection.
    if (this.opts.embedded.state.tabs.length === 0) this.openSession(saved);
    this.armed = true;
    this.changed();
  }
  private active(id: string) {
    const state = this.opts.embedded.state;
    const tab = state.tabs.find(item => item.id === id);
    if (!tab || state.activeId !== id) throw new Error('The browser tab changed.');
    return tab;
  }
  private open(url: string): void {
    const safe = safeBrowserUrl(url);
    if (!safe || this.opts.embedded.state.tabs.length >= 20) throw new Error('This page cannot be restored.');
    const id = this.opts.embedded.open(safe, { background: true });
    this.opts.embedded.setUserOwned(id);
    this.opts.embedded.activate(id);
    this.opts.browser.follow(id);
  }
  async action(input: unknown): Promise<void> {
    if (this.stopped) throw new Error('The browser is closing.');
    const a = parseBrowserAction(input), native = this.opts.embedded, library = this.opts.library;
    switch (a.kind) {
      case 'bookmark': { const tab = this.active(a.tabId); library.toggleBookmark(tab.url, tab.title); break; }
      case 'open': this.open(a.url); break;
      case 'restore': {
        const entry = library.takeClosed(a.url);
        if (!entry) throw new Error('No recently closed page matches.');
        try { this.open(entry.url); } catch (error) { library.rememberClosed(entry.url, entry.title); throw error; }
        break;
      }
      case 'clear-history': library.clearHistory(); break;
      case 'site': library.setSiteRule({ origin: a.origin, agent: a.agent, downloads: a.downloads }); break;
      case 'find': this.active(a.tabId); native.find(a.tabId, a.text, a.forward ?? true); break;
      case 'stop-find': if (!native.state.tabs.some(tab => tab.id === a.tabId)) throw new Error('The browser tab changed.'); native.stopFind(a.tabId); break;
      case 'zoom': this.active(a.tabId); native.zoom(a.tabId, a.factor); break;
      case 'retry': this.active(a.tabId); native.retry(a.tabId); this.opts.browser.follow(a.tabId); break;
      case 'cancel-download': native.cancelDownload(a.id); break;
      case 'save-workspace': library.saveWorkspace(a.name, native.userSession); break;
      case 'restore-workspace': { const workspace = library.view.workspaces.find(item => item.id === a.id); if (!workspace) throw new Error('Workspace is unavailable.'); this.openSession(workspace); break; }
      case 'delete-workspace': library.deleteWorkspace(a.id); break;
    }
    this.changed();
    this.publishLibrary();
  }
  stop(): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    for (const off of this.off.splice(0)) off();
    if (this.armed) this.persist();
    this.stopped = true;
  }
}
