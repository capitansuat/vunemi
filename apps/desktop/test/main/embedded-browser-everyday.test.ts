import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const native = vi.hoisted(() => ({ views: [] as any[], session: undefined as any, decode: vi.fn(), holdLoads: false, initialPageUrl: '' }));
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const pngUri = `data:image/png;base64,${png.toString('base64')}`;
vi.mock('electron', () => ({
  nativeImage: { createFromBuffer: (bytes: Buffer) => native.decode(bytes) },
  app: { isPackaged: true, getPath: () => '/private/tmp' }, dialog: {}, webContents: {},
  session: { fromPartition: () => native.session },
  WebContentsView: class {
    webContents: any; popup: any; url = native.initialPageUrl; destroyed = false; loads: string[] = []; factor = 1;
    constructor() {
      this.webContents = Object.assign(new EventEmitter(), {
        id: native.views.length + 1, session: native.session, ipc: new EventEmitter(), debugger: new EventEmitter(),
        isDestroyed: () => this.destroyed, getURL: () => this.url, getTitle: () => 'A page', isLoading: () => false,
        navigationHistory: { canGoBack: () => false, canGoForward: () => false },
        loadURL: async (url: string) => { this.loads.push(url); if (native.holdLoads) return new Promise<void>(() => {}); this.url = url; },
        close: () => { this.destroyed = true; this.webContents.emit('destroyed'); },
        setWindowOpenHandler: (fn: any) => { this.popup = fn; },
        findInPage: vi.fn(() => 7), stopFindInPage: vi.fn(),
        setZoomFactor: (value: number) => { this.factor = value; },
      }); native.views.push(this);
    }
    setBackgroundColor() {} setBounds() {} setVisible() {}
  },
}));
vi.mock('../../src/main/web-session.js', () => ({ secureWebSession: vi.fn() }));
const { EmbeddedBrowser, EmbeddedBackend } = await import('../../src/main/embedded-browser.js');
function fixture() {
  const browser = new EmbeddedBrowser(); const host = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, contentView: { addChildView() {}, removeChildView() {} }, getContentBounds: () => ({ height: 800 }),
  });
  browser.setHost(host as any, () => {}, false);
  return { browser, backend: new EmbeddedBackend(browser), host };
}
beforeEach(() => {
  native.views.length = 0; native.holdLoads = false; native.initialPageUrl = ''; native.session = Object.assign(new EventEmitter(), { fetch: vi.fn() });
  native.decode.mockReset();
  native.decode.mockImplementation(() => ({ isEmpty: () => false, getSize: () => ({ width: 1, height: 1 }), toPNG: () => Buffer.from(png) }));
});
describe('everyday native browser', () => {
  it('keeps the same tab on main-frame failure or crash, clears only after successful load', () => {
    const { browser } = fixture(); const id = browser.open('https://example.com'); const wc = native.views[0].webContents;
    wc.emit('did-fail-load', {}, -105, 'DNS failed', 'https://example.com', true);
    expect(browser.state.tabs[0]).toMatchObject({ id, failure: { kind: 'load', code: -105 } });
    wc.emit('did-start-loading'); expect(browser.state.tabs[0]!.failure).toBeDefined();
    wc.emit('did-finish-load'); expect(browser.state.tabs[0]!.failure).toBeUndefined();
    wc.emit('render-process-gone', {}, { reason: 'crashed' });
    expect(browser.state.tabs[0]).toMatchObject({ id, failure: { kind: 'crashed' } });
    expect(native.views[0].loads).toEqual(['https://example.com/']);
  });
  it('ignores aborted/subframe failures and never retries automatically', () => {
    const { browser } = fixture(); const id = browser.open('https://example.com'); const wc = native.views[0].webContents;
    wc.emit('did-fail-load', {}, -3, 'aborted', '', true); wc.emit('did-fail-load', {}, -105, 'frame', '', false);
    expect(browser.state.tabs[0]).toMatchObject({ id }); expect(browser.state.tabs[0]!.failure).toBeUndefined();
    expect(native.views[0].loads).toHaveLength(1);
  });
  it('does not persist activated research; explicit ownership persists it and popup ownership inherits', async () => {
    const { browser, backend } = fixture(); const user = browser.open('https://example.com');
    const research = browser.open('https://research.example', { background: true });
    browser.activate(research); expect(browser.userSession.tabs.map(t => t.url)).toEqual(['https://example.com/']);
    const popup = native.views[1].popup({ url: 'https://popup.example' });
    popup.createWindow({}); const child = native.views[2]; child.url = 'https://popup.example/';
    expect(browser.state.tabs[2]!.ownership).toBe('research');
    browser.setUserOwned(research); expect(browser.state.tabs[1]!.ownership).toBe('user');
    browser.activate(research); // Popup adoption changed visibility, not persistent ownership.
    expect(browser.userSession.activeUrl).toBe('https://research.example/');
    const next = native.views[1].popup({ url: 'https://child.example' }); next.createWindow({});
    expect(browser.state.tabs[3]!.ownership).toBe('user');
    const closed: any[] = []; const off = browser.onUserClosed(tab => closed.push(tab));
    await backend.closeTab(user); expect(closed).toEqual([]);
    browser.close(research); expect(closed).toEqual([{ url: 'https://research.example/', title: 'A page' }]);
    browser.close(String(child.webContents.id)); expect(closed).toHaveLength(1); off();
  });
  it('keeps unsafe authentication/credential URLs and research out of bounded session snapshots', () => {
    const { browser } = fixture();
    for (const url of ['https://user:secret@example.com/', 'https://accounts.google.com/v3/signin/challenge/pk', 'https://example.com/callback?code=secret', 'https://example.com/?access_token=secret']) browser.open(url);
    browser.open('https://example.com/article#anchor'); browser.open('https://research.example/', { background: true });
    expect(browser.userSession.tabs.map(t => t.url)).toEqual(['https://example.com/article']);
    expect(browser.userSession.activeUrl).toBe('https://example.com/article');
    for (let i = 0; i < 25; i++) browser.open(`https://example.com/${i}`);
    expect(browser.userSession.tabs).toHaveLength(20);
  });
  it('emits main-frame navigation/title with ownership and allows unsubscribe', () => {
    const { browser } = fixture(); const id = browser.open('https://example.com'); const events: any[] = [];
    const off = browser.onNavigation(event => events.push(event)); const wc = native.views[0].webContents;
    wc.emit('did-navigate', {}, 'https://example.com/');
    wc.emit('did-navigate-in-page', {}, 'https://example.com/frame', false);
    expect(events).toEqual([{ id, url: 'https://example.com/', title: 'A page', userOwned: true }]);
    wc.emit('page-title-updated', {}, 'Updated'); expect(events.at(-1).title).toBe('Updated');
    off(); wc.emit('did-navigate', {}, 'https://example.com/'); expect(events).toHaveLength(2);
  });
  it('finds and clears matches; bounds zoom and rejects non-finite input; filters favicons', () => {
    const { browser } = fixture(); const id = browser.open('https://example.com'); const wc = native.views[0].webContents;
    browser.find(id, 'needle', false); expect(wc.findInPage).toHaveBeenCalledWith('needle', { forward: false, findNext: true });
    wc.emit('found-in-page', {}, { requestId: 7, matches: 3, activeMatchOrdinal: 2, finalUpdate: true });
    expect(browser.state.tabs[0]!.findResult).toEqual({ matches: 3, activeMatchOrdinal: 2, finalUpdate: true });
    browser.stopFind(id); expect(wc.stopFindInPage).toHaveBeenCalledWith('clearSelection'); expect(browser.state.tabs[0]!.findResult).toBeUndefined();
    browser.zoom(id, 8); expect(native.views[0].factor).toBe(2); browser.zoom(id, 0.1); expect(browser.state.tabs[0]!.zoom).toBe(0.5);
    expect(() => browser.zoom(id, NaN)).toThrow();
    wc.emit('page-favicon-updated', {}, ['javascript:alert(1)', 'https://example.com/favicon.ico']);
    expect(browser.state.tabs[0]!.favicon).toBeUndefined();
    wc.emit('page-favicon-updated', {}, ['data:text/html,bad']); expect(browser.state.tabs[0]!.favicon).toBeUndefined();
    expect(() => browser.find('missing', 'x')).toThrow();
  });
});

function download(wc: any, total = 12, url = 'https://files.example/report.txt') {
  let received = 0, state = 'progressing';
  const item = Object.assign(new EventEmitter(), {
    getTotalBytes: () => total, getReceivedBytes: () => received, getURL: () => url,
    getFilename: () => 'report.txt', setSavePath: vi.fn(), getState: () => state,
    pause: vi.fn(), resume: vi.fn(),
    cancel: vi.fn(() => { state = 'cancelled'; item.emit('done', {}, state); }),
  });
  const event = { preventDefault: vi.fn() };
  native.session.emit('will-download', event, item, wc);
  return { item, event, progress: (bytes: number) => { received = bytes; item.emit('updated', {}, 'progressing'); },
    done: () => { received = total; state = 'completed'; item.emit('done', {}, state); } };
}
const flush = async () => { await new Promise(resolve => setTimeout(resolve, 0)); };
it('pauses before asynchronous decision; reports bounded progress/completion and supports unsubscribe/cancel', async () => {
  const { browser } = fixture(); browser.open('https://example.com'); const wc = native.views[0].webContents;
  let decide!: (allow: boolean) => void; let item: any; const changes: number[] = [];
  const off = browser.onDownloads(() => changes.push(browser.downloadsView.length));
  browser.setDownloadDecision(async () => { expect(item.pause).toHaveBeenCalledOnce(); return new Promise(resolve => { decide = resolve; }); });
  // Decision starts in a microtask after the item is safely paused/wired.
  const d = download(wc); item = d.item; await flush();
  expect(d.item.pause).toHaveBeenCalledOnce(); expect(d.item.resume).not.toHaveBeenCalled();
  decide(true); await flush(); expect(d.item.resume).toHaveBeenCalledOnce();
  d.progress(6); expect(browser.downloadsView[0]).toMatchObject({ received: 6, total: 12, state: 'progressing', name: 'report.txt' });
  const copy = browser.downloadsView; copy[0]!.name = 'mutated'; expect(browser.downloadsView[0]!.name).toBe('report.txt');
  d.done(); expect(browser.downloadsView[0]!.state).toBe('completed');
  const next = download(wc); await flush(); browser.cancelDownload(browser.downloadsView[1]!.id);
  expect(next.item.cancel).toHaveBeenCalledOnce(); expect(browser.downloadsView[1]!.state).toBe('cancelled');
  off(); const count = changes.length; browser.cancelDownload(browser.downloadsView[1]!.id); expect(changes).toHaveLength(count);
});
it.each(['deny', 'throw', 'tab-close', 'host-close', 'navigate', 'cancel'])('never resumes an async download after %s', async fault => {
  const { browser, host } = fixture(); const id = browser.open('https://example.com'); const wc = native.views[0].webContents;
  let decide!: (allow: boolean) => void;
  browser.setDownloadDecision(() => new Promise(resolve => { decide = resolve; }));
  if (fault === 'throw') browser.setDownloadDecision(async () => { throw new Error('denied'); });
  const d = download(wc); await flush();
  if (fault === 'tab-close') browser.close(id);
  if (fault === 'host-close') host.emit('closed');
  if (fault === 'navigate') { native.views[0].url = 'https://different.example/'; wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false }); }
  if (fault === 'cancel') browser.cancelDownload(browser.downloadsView[0]!.id);
  if (fault !== 'throw') decide(fault !== 'deny'); await flush();
  expect(d.item.resume).not.toHaveBeenCalled(); expect(browser.downloadsView[0]!.state).toBe('cancelled');
  expect(d.item.listenerCount('updated')).toBe(0);
});
it('enforces announced and streaming size, count and unsafe-host limits despite allow policy', async () => {
  const { browser } = fixture(); browser.open('https://example.com'); const wc = native.views[0].webContents;
  browser.setDownloadDecision(async () => true);
  expect(download(wc, 513 * 1024 * 1024).event.preventDefault).toHaveBeenCalledOnce();
  expect(download(wc, 1, 'http://127.0.0.1/private').event.preventDefault).toHaveBeenCalledOnce();
  const streaming = download(wc, 0); await flush(); streaming.progress(513 * 1024 * 1024);
  expect(streaming.item.cancel).toHaveBeenCalledOnce();
  for (let i = 0; i < 19; i++) download(wc);
  const over = download(wc); expect(over.event.preventDefault).toHaveBeenCalledOnce();
  expect(browser.downloadsView).toHaveLength(20);
});

it('keeps a failed-load error through the error document finish until a new successful load', () => {
  const { browser } = fixture(); browser.open('https://example.com'); const wc = native.views[0].webContents;
  wc.emit('did-start-loading'); wc.emit('did-fail-load', {}, -105, 'DNS', 'https://example.com/', true);
  wc.emit('did-finish-load'); expect(browser.state.tabs[0]!.failure).toEqual({ kind: 'load', code: -105 });
  wc.emit('did-start-loading'); wc.emit('did-finish-load'); expect(browser.state.tabs[0]!.failure).toBeUndefined();
});

it('cancels a pending decision on timeout and ignores a late allow without retaining listeners', async () => {
  vi.useFakeTimers();
  try {
    const { browser } = fixture(); browser.open('https://example.com'); let decide!: (allow: boolean) => void;
    browser.setDownloadDecision(() => new Promise(resolve => { decide = resolve; }));
    const d = download(native.views[0].webContents); await Promise.resolve();
    await vi.advanceTimersByTimeAsync(90_000);
    expect(browser.downloadsView[0]!.state).toBe('cancelled');
    decide(true); await Promise.resolve(); await Promise.resolve();
    expect(d.item.resume).not.toHaveBeenCalled(); expect(d.item.listenerCount('updated')).toBe(0);
  } finally { vi.useRealTimers(); }
});
it('does not ask a download policy for an already closed host', async () => {
  const { browser, host } = fixture(); browser.open('https://example.com'); const decide = vi.fn(async () => true);
  browser.setDownloadDecision(decide); const d = download(native.views[0].webContents); host.emit('closed'); await flush();
  expect(decide).not.toHaveBeenCalled(); expect(d.item.resume).not.toHaveBeenCalled();
});

it('never exposes or fetches remote or non-PNG favicon input across the control-plane boundary', () => {
  const { browser } = fixture(); browser.open('https://example.com'); const wc = native.views[0].webContents;
  for (const icon of ['https://example.com/icon.png', 'http://127.0.0.1/private.png', 'https://trusted.internal/icon.png', 'file:///private/tmp/icon.png',
    'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', 'data:image/jpeg;base64,AA==', 'data:image/png;base64,AA==', 'data:image/png;base64,' + 'A'.repeat(180000)]) {
    wc.emit('page-favicon-updated', {}, [icon]); expect(browser.state.tabs[0]!.favicon).toBeUndefined();
  }
  expect(native.decode).not.toHaveBeenCalled(); expect(native.session.fetch).not.toHaveBeenCalled();
});
it('emits only decoded and re-encoded bounded PNG data, discarding original metadata', () => {
  const { browser } = fixture(); browser.open('https://example.com'); const wc = native.views[0].webContents;
  const input = Buffer.concat([png, Buffer.from('untrusted-metadata')]);
  wc.emit('page-favicon-updated', {}, [`data:image/png;base64,${input.toString('base64')}`]);
  expect(native.decode).toHaveBeenCalledWith(input);
  expect(browser.state.tabs[0]!.favicon).toBe(pngUri);
  expect(native.session.fetch).not.toHaveBeenCalled();
});
it('rejects excessive raster dimensions before decoding, native decode failures and oversized encoded output', () => {
  const { browser } = fixture(); browser.open('https://example.com'); const wc = native.views[0].webContents;
  const bomb = Buffer.from(png); bomb.writeUInt32BE(100000, 16);
  wc.emit('page-favicon-updated', {}, [`data:image/png;base64,${bomb.toString('base64')}`]);
  expect(native.decode).not.toHaveBeenCalled(); expect(browser.state.tabs[0]!.favicon).toBeUndefined();
  native.decode.mockImplementationOnce(() => { throw new Error('bad image'); });
  wc.emit('page-favicon-updated', {}, [pngUri]); expect(browser.state.tabs[0]!.favicon).toBeUndefined();
  native.decode.mockReturnValueOnce({ isEmpty: () => false, getSize: () => ({ width: 1, height: 1 }), toPNG: () => Buffer.alloc(40000) });
  wc.emit('page-favicon-updated', {}, [pngUri]); expect(browser.state.tabs[0]!.favicon).toBeUndefined();
});
it('does not apply a PNG if its document navigated or tab closed while decoding', () => {
  const { browser } = fixture(); const id = browser.open('https://example.com'); const wc = native.views[0].webContents;
  native.decode.mockImplementationOnce(() => {
    wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    return { isEmpty: () => false, getSize: () => ({ width: 1, height: 1 }), toPNG: () => png };
  });
  wc.emit('page-favicon-updated', {}, [pngUri]); expect(browser.state.tabs[0]!.favicon).toBeUndefined();
  wc.emit('page-favicon-updated', {}, [pngUri]); expect(browser.state.tabs[0]!.favicon).toBe(pngUri);
  wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false }); expect(browser.state.tabs[0]!.favicon).toBeUndefined();
  native.decode.mockImplementationOnce(() => {
    browser.close(id);
    return { isEmpty: () => false, getSize: () => ({ width: 1, height: 1 }), toPNG: () => png };
  });
  wc.emit('page-favicon-updated', {}, [pngUri]); expect(browser.state.tabs).toEqual([]);
});

it('bounds input and output PNG raster sizes and limits native decode work per event', () => {
  const { browser } = fixture(); browser.open('https://example.com'); const wc = native.views[0].webContents;
  const large = Buffer.concat([png, Buffer.alloc(128 * 1024 - png.length)]);
  wc.emit('page-favicon-updated', {}, [`data:image/png;base64,${large.toString('base64')}`]);
  expect(browser.state.tabs[0]!.favicon).toBe(pngUri);
  const larger = Buffer.concat([large, Buffer.from([0])]);
  native.decode.mockClear(); wc.emit('page-favicon-updated', {}, [`data:image/png;base64,${larger.toString('base64')}`]);
  expect(native.decode).not.toHaveBeenCalled(); expect(browser.state.tabs[0]!.favicon).toBeUndefined();
  const resized = { toPNG: () => png }; const resize = vi.fn(() => resized);
  native.decode.mockReturnValueOnce({ isEmpty: () => false, getSize: () => ({ width: 64, height: 64 }), resize });
  wc.emit('page-favicon-updated', {}, [pngUri]);
  expect(resize).toHaveBeenCalledWith({ width: 32, height: 32, quality: 'good' }); expect(browser.state.tabs[0]!.favicon).toBe(pngUri);
  native.decode.mockReset(); native.decode.mockImplementation(() => { throw new Error('bad image'); });
  wc.emit('page-favicon-updated', {}, Array(100).fill(pngUri)); expect(native.decode).toHaveBeenCalledTimes(8);
});

it('cannot evade a blocked initiating-page rule through an allowed CDN destination', async () => {
  const { browser } = fixture(); browser.open('https://example.com/article'); const wc = native.views[0].webContents;
  const rules = new Map([['https://example.com', 'block'], ['https://cdn.example', 'allow']]);
  const decide = vi.fn(async (url: string, sourceUrl?: string) =>
    [url, ...(sourceUrl ? [sourceUrl] : [])].every(value => rules.get(new URL(value).origin) !== 'block'));
  browser.setDownloadDecision(decide);
  const d = download(wc, 12, 'https://cdn.example/report.txt'); await flush();
  expect(d.item.resume).not.toHaveBeenCalled();
  expect(browser.downloadsView[0]!.state).toBe('cancelled');
  expect(decide).toHaveBeenCalledWith('https://cdn.example/report.txt', 'https://example.com/article');
  expect(d.item.pause).toHaveBeenCalledOnce(); expect(d.item.cancel).toHaveBeenCalledOnce();
});
it('passes the original source to a pending policy so source revocation cannot be hidden by the CDN', async () => {
  const { browser } = fixture(); browser.open('https://example.com/article'); const wc = native.views[0].webContents;
  const blocked = new Set<string>(); let answer!: () => void;
  browser.setDownloadDecision(async (url: string, sourceUrl?: string) => {
    await new Promise<void>(resolve => { answer = resolve; });
    return [url, ...(sourceUrl ? [sourceUrl] : [])].every(value => !blocked.has(new URL(value).origin));
  });
  const d = download(wc, 12, 'https://cdn.example/report.txt'); await flush();
  expect(d.item.resume).not.toHaveBeenCalled(); blocked.add('https://example.com'); answer(); await flush();
  expect(d.item.resume).not.toHaveBeenCalled(); expect(browser.downloadsView[0]!.state).toBe('cancelled');
});

it('starts a native find session for first/changed/reset queries and only continues the same query', () => {
  const { browser } = fixture(); const id = browser.open('https://example.com'); const wc = native.views[0].webContents;
  browser.find(id, 'domain');                  // First request starts a session.
  browser.find(id, 'domain');                  // Same query continues it.
  browser.find(id, 'example', false);          // Changed query starts, even backward.
  browser.stopFind(id);
  browser.find(id, 'example');                 // Stop cleared the native session.
  wc.emit('did-navigate', {}, 'https://example.com/next');
  browser.find(id, 'example', false);          // New document needs a new session.
  expect(wc.findInPage.mock.calls).toEqual([
    ['domain', { forward: true, findNext: true }],
    ['domain', { forward: true, findNext: false }],
    ['example', { forward: false, findNext: true }],
    ['example', { forward: true, findNext: true }],
    ['example', { forward: false, findNext: true }],
  ]);
});

it('seeds the initial target before the first foreground state notification', () => {
  const { browser } = fixture(); native.holdLoads = true;
  const snapshots: string[][] = []; browser.onState(() => snapshots.push(browser.userSession.tabs.map(tab => tab.url)));
  browser.open('https://example.com/initial#anchor');
  expect(snapshots[0]).toEqual(['https://example.com/initial']);
  expect(native.views[0].url).toBe('');
});
it.each(['', 'about:blank'])('retains an initial background target through user promotion and early quit with native URL %j', async initialPageUrl => {
  const { BrowserLibrary } = await import('../../src/main/browser-library.js');
  const { BrowserExperience } = await import('../../src/main/browser-experience.js');
  const { browser, host } = fixture(); native.holdLoads = true; native.initialPageUrl = initialPageUrl;
  const id = browser.open('https://example.com/pending#anchor', { background: true });
  expect(browser.userSession.tabs).toEqual([]); // Research ownership is still excluded.
  browser.setUserOwned(id); browser.activate(id);
  expect(native.views[0].url).toBe(initialPageUrl);
  expect(browser.userSession.tabs.map(tab => tab.url)).toEqual(['https://example.com/pending']);
  const dir = mkdtempSync(join(tmpdir(), 'vunemi-initial-target-'));
  const library = new BrowserLibrary(join(dir, 'library.json'));
  const experience = new BrowserExperience({ embedded: browser, browser: { follow() {}, setSiteAccess() {} }, library, askDownload: async () => false });
  try {
    experience.restoreStartup(); // Existing live tab: arm persistence, do not reopen it.
    experience.stop(); // Actual early-quit persistence while loadURL is unresolved.
    host.emit('closed');
    expect(new BrowserLibrary(join(dir, 'library.json')).view.session.tabs.map(tab => tab.url)).toEqual(['https://example.com/pending']);
    expect(native.views[0].loads).toEqual(['https://example.com/pending#anchor']);
  } finally { experience.stop(); rmSync(dir, { recursive: true, force: true }); }
});
it('sanitizes pending auth targets and retires the initial target on redirected document commit', () => {
  const { browser } = fixture(); native.holdLoads = true;
  const id = browser.open('https://example.com/callback?code=secret', { background: true }); browser.setUserOwned(id);
  expect(browser.userSession.tabs).toEqual([]);
  const view = native.views[0]; view.url = 'https://example.com/welcome#anchor'; view.webContents.emit('did-navigate', {}, view.url);
  expect(browser.userSession.tabs.map(tab => tab.url)).toEqual(['https://example.com/welcome']);
  const safe = browser.open('https://example.org/start', { background: true }); browser.setUserOwned(safe);
  const next = native.views[1]; next.url = 'https://example.org/callback?code=secret'; next.webContents.emit('did-navigate', {}, next.url);
  next.url = ''; next.webContents.emit('page-title-updated', {}, 'Loading');
  expect(browser.userSession.tabs.map(tab => tab.url)).toEqual(['https://example.com/welcome']);
});
it('retires an initial target after a failed main-frame destination rather than restoring a stale safe URL', () => {
  const { browser } = fixture(); native.holdLoads = true;
  const id = browser.open('https://example.com/start', { background: true }); browser.setUserOwned(id);
  expect(browser.userSession.tabs.map(tab => tab.url)).toEqual(['https://example.com/start']);
  native.views[0].webContents.emit('did-fail-load', {}, -105, 'DNS', 'https://example.com/callback?code=secret', true);
  expect(browser.userSession.tabs).toEqual([]);
});

describe("selected page commands",()=>{
  it("verifies the selected user tab, zoom and stale targets",async()=>{
    const {browser}=fixture();
    browser.setBounds({x:0,y:0,width:700,height:600});
    const first=browser.open("https://example.com");
    const wc=native.views[0].webContents;
    wc.getZoomFactor=()=>native.views[0].factor;
    wc.executeJavaScriptInIsolatedWorld=vi.fn(async()=>true);
    const follow=vi.fn();
    const page=browser.commandTarget(follow)!;
    await page.perform("zoom");
    expect(browser.state.tabs[0]?.zoom).toBe(1.25);
    await page.perform("down");
    expect(wc.executeJavaScriptInIsolatedWorld).toHaveBeenCalledOnce();
    await page.perform("new");
    expect(browser.state.tabs).toHaveLength(2);
    await expect(page.perform("down")).rejects.toThrow("Tab changed");
    await browser.commandTarget(follow)!.perform("previous");
    expect(browser.state.activeId).toBe(first);
    browser.setBounds(null);
    expect(browser.commandTarget(follow)).toBeUndefined();
  });
});

it("does not credit a redirected or displaced tab for an embedded site command", async()=>{
  const {browser}=fixture();
  browser.setBounds({x:0,y:0,width:700,height:600});
  const first=browser.open("https://example.com/");
  const redirected=browser.commandTarget(()=>{native.views[1].url="https://example.org/";})!;
  await expect(redirected.perform("google")).rejects.toThrow(/not verified/);
  const displaced=browser.commandTarget(()=>browser.activate(first))!;
  await expect(displaced.perform("new")).rejects.toThrow(/not verified/);
  expect(browser.state.activeId).toBe(first);
});
