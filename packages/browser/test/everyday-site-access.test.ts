import { afterEach, expect, it, vi } from 'vitest';
import { BrowserController } from '../src/controller.js';
import { PageDriver } from '../src/page.js';
import type { BrowserBackend, TabInfo } from '../src/backend.js';
afterEach(() => vi.restoreAllMocks());
function fixture() {
  const tabs: TabInfo[] = [{ targetId: 'user', url: 'https://example.com/user', title: 'User' }];
  const drivers = new Map<string, any>(); const promoted: string[] = []; let next = 0;
  const backend: BrowserBackend = {
    kind: 'embedded', connected: true, listTabs: async () => tabs.map(t => ({ ...t })),
    openTab: vi.fn(async url => { const targetId = `research-${++next}`; tabs.push({ targetId, url, title: targetId }); return targetId; }),
    closeTab: async id => { tabs.splice(tabs.findIndex(t => t.targetId === id), 1); },
    activateTab: vi.fn(async () => {}), setUserOwned: id => { promoted.push(id); },
    strictTarget: async () => ({ ownerId: 'owner', kind: 'owned-web-content', protected: false }),
    attach: async id => {
      const loc = () => ({ url: tabs.find(t => t.targetId === id)!.url, title: id });
      const driver = { navigate: vi.fn(async (url: string) => { tabs.find(t => t.targetId === id)!.url = url; }), settle: async () => {},
        location: vi.fn(async () => loc()), axNodes: vi.fn(async () => []), strictState: async () => loc(),
        readContent: vi.fn(async () => ({ ...loc(), markdown: 'Page text', whole: 'Page text', reader: 'fixture', truncated: 0 })) };
      drivers.set(id, driver); return { driver } as any;
    }, onDetach: () => () => {}, close: async () => {},
  };
  vi.spyOn(PageDriver, 'attach').mockImplementation(async session => (session as any).driver);
  const browser = new BrowserController(async () => backend);
  browser.follow('user');
  return { browser, tabs, backend, drivers, promoted };
}
it('defaults to allow for existing reads and navigation', async () => {
  const f = fixture(); await expect(f.browser.read(500)).resolves.toContain('Page text');
  await expect(f.browser.goto('https://example.com/next', false)).resolves.toContain('example.com/next');
});
it('blocks requested goto before opening a tab, attaching, or navigating', async () => {
  const f = fixture(); f.browser.setSiteAccess(url => !url.includes('blocked.example'));
  await expect(f.browser.goto('https://blocked.example/', true)).rejects.toThrow(/site|access|blocked/i);
  expect(f.backend.openTab).not.toHaveBeenCalled(); expect(f.drivers.size).toBe(0);
});
it('blocks a live existing page before read/action, and allows navigating away without reading it', async () => {
  const f = fixture(); await f.browser.read(500); const driver = f.drivers.get('user'); driver.readContent.mockClear();
  f.browser.setSiteAccess(url => !url.includes('example.com')); const action = vi.fn();
  await expect(f.browser.read(500)).rejects.toThrow(/site|access|blocked/i);
  await expect(f.browser.act('click', action)).rejects.toThrow(/site|access|blocked/i);
  expect(driver.readContent).not.toHaveBeenCalled(); expect(action).not.toHaveBeenCalled();
  await expect(f.browser.goto('https://allowed.example/', false)).resolves.toContain('allowed.example');
  expect(driver.navigate).toHaveBeenCalledWith('https://allowed.example/');
});
it('refuses redirected content before reading/returning its outline', async () => {
  const f = fixture(); await f.browser.read(500); const driver = f.drivers.get('user');
  f.browser.setSiteAccess(url => !url.includes('blocked.example'));
  driver.navigate.mockImplementationOnce(async () => { f.tabs[0]!.url = 'https://blocked.example/redirect'; }); driver.axNodes.mockClear();
  await expect(f.browser.goto('https://allowed.example/', false)).rejects.toThrow(/site|access|blocked/i);
  expect(driver.axNodes).not.toHaveBeenCalled();
});
it('revocation rejects strict initial access and existing binding ownership assertions', async () => {
  const f = fixture(); await f.browser.read(500);
  const bound = await (f.browser as any).strictAdapter();
  f.browser.setSiteAccess(() => false);
  await expect(bound.assertOwned()).rejects.toThrow(/site|access|blocked/i);
  await expect((f.browser as any).strictAdapter()).rejects.toThrow(/site|access|blocked/i);
});
it('promotes only exact user follow/present targets; handoff visibility alone stays research', async () => {
  const f = fixture(); await f.browser.asRun('run', () => f.browser.goto('https://research.example/', true));
  await f.browser.asRun('run', () => f.browser.revealForHandoff(() => {})); expect(f.promoted).toEqual([]);
  await f.browser.asRun('run', () => f.browser.present('research-1', 'run', () => {}));
  expect(f.promoted).toEqual(['research-1']);
  f.browser.follow('user'); expect(f.promoted).toEqual(['research-1', 'user']);
  await f.browser.releaseRun('run'); expect(f.tabs.map(t => t.targetId)).toEqual(['user', 'research-1']);
});
it('failed presentation does not promote a target', async () => {
  const f = fixture(); await f.browser.asRun('run', () => f.browser.goto('https://research.example/', true));
  await expect(f.browser.asRun('run', () => f.browser.present('research-1', 'run', () => { throw new Error('denied'); }))).rejects.toThrow('denied');
  expect(f.promoted).toEqual([]); await f.browser.releaseRun('run'); expect(f.tabs.map(t => t.targetId)).toEqual(['user']);
});
