import { afterEach, expect, it, vi } from 'vitest';
import { BrowserController } from '../src/controller.js';
import { createBrowserTools } from '../src/tools.js';
import { PageDriver } from '../src/page.js';
import type { BrowserBackend, TabInfo } from '../src/backend.js';
import type { ToolContext } from '@vunemi/agent-core';
afterEach(() => vi.restoreAllMocks());
function fixture() {
  const tabs: TabInfo[] = [{ targetId: 'user', url: 'https://example.com/user', title: 'User' }];
  let next = 1, selected = 'user';
  const drivers = new Map<string, any>();
  const backend: BrowserBackend = {
    kind: 'embedded', connected: true,
    listTabs: async () => tabs.map(t => ({ ...t })),
    openTab: vi.fn(async (url, options) => { const id = String(next++); tabs.push({ targetId: id, url, title: id }); if (!options?.background) selected = id; return id; }),
    closeTab: vi.fn(async id => { const i = tabs.findIndex(t => t.targetId === id); if (i >= 0) tabs.splice(i, 1); }),
    activateTab: vi.fn(async id => { selected = id; }),
    attach: async id => {
      const driver = { navigate: vi.fn(async (url: string) => { tabs.find(t => t.targetId === id)!.url = url; }), settle: vi.fn(async () => {}),
        location: async () => ({ url: tabs.find(t => t.targetId === id)!.url, title: id }), axNodes: vi.fn(async () => []),
        readContent: vi.fn(async () => ({ url: tabs.find(t => t.targetId === id)!.url, title: id, markdown: id, whole: id, reader: 'fixture', truncated: 0 })) };
      drivers.set(id, driver); return { driver } as any;
    }, onDetach: () => () => {}, close: async () => {},
  };
  vi.spyOn(PageDriver, 'attach').mockImplementation(async session => (session as any).driver);
  const browser = new BrowserController(async () => backend);
  const tools = createBrowserTools(browser, { signedIn: () => new Set(['signed.example']) });
  const tool = (name: string) => tools.find(t => t.name === name)!;
  const ctx = (runId = 'run') => ({ runId, signal: new AbortController().signal, handoff: async () => false, attach() {} }) as unknown as ToolContext;
  const go = (args: Record<string, unknown>, runId = 'run') => tool('page_goto').run(args, ctx(runId));
  return { tabs, backend, browser, drivers, tool, ctx, go, selected: () => selected };
}
it('defaults omitted purpose to a foreground user destination surviving settlement; unrelated research closes', async () => {
  const f = fixture();
  await f.go({ url: 'https://example.com/research', purpose: 'research' });
  await f.go({ url: 'https://example.com/shown', new_tab: true });
  expect(f.selected()).toBe('2');
  await f.browser.releaseRun('run');
  expect(f.tabs.map(t => t.targetId)).toEqual(['user', '2']);
});
it('research never navigates the user tab, reuses its own background tab, and closes on settle', async () => {
  const f = fixture();
  await f.go({ url: 'https://example.com/a', purpose: 'research', new_tab: false });
  await f.go({ url: 'https://example.com/b', purpose: 'research' });
  expect(f.backend.openTab).toHaveBeenCalledTimes(1);
  expect(f.backend.openTab).toHaveBeenCalledWith('about:blank', { background: true });
  expect(f.selected()).toBe('user'); expect(f.tabs[0]!.url).toBe('https://example.com/user');
  expect(f.tabs.find(t => t.targetId === '1')!.url).toBe('https://example.com/b');
  await f.browser.releaseRun('run'); expect(f.tabs.map(t => t.targetId)).toEqual(['user']);
});
it('page_search always opens separate background research with normal cleanup', async () => {
  const f = fixture(); await f.tool('page_search').run({ query: 'test' }, f.ctx());
  expect(f.selected()).toBe('user'); expect(f.tabs).toHaveLength(2);
  await f.browser.releaseRun('run'); expect(f.tabs).toHaveLength(1);
});
it('a user-selected research tab stays and subsequent research opens another background tab', async () => {
  const f = fixture(); await f.go({ url: 'https://example.com/a', purpose: 'research' });
  f.browser.follow('1');
  await expect(f.tool('page_read').run({}, f.ctx())).rejects.toThrow(/tab|page/i);
  await f.go({ url: 'https://example.com/b', purpose: 'research' });
  expect(f.tabs.find(t => t.targetId === '1')!.url).toBe('https://example.com/a');
  await f.browser.releaseRun('run'); expect(f.tabs.map(t => t.targetId)).toEqual(['user', '1']);
});
it('user selection during in-flight research cannot redirect the next read to the user page', async () => {
  const f = fixture(); await f.go({ url: 'https://example.com/a', purpose: 'research' });
  let resume!: () => void;
  f.drivers.get('1').settle.mockImplementationOnce(() => new Promise<void>(resolve => { resume = resolve; }));
  const pending = f.go({ url: 'https://example.com/b', purpose: 'research' });
  await vi.waitFor(() => expect(resume).toBeTypeOf('function'));
  f.browser.follow('user'); resume(); await pending;
  expect(await f.tool('page_read').run({}, f.ctx())).toContain('https://example.com/b');
  expect(f.drivers.has('user')).toBe(false);
});
it('a signed-in redirect fails post-navigation guards and remains eligible for cleanup', async () => {
  const f = fixture(); await f.go({ url: 'https://example.com/a', purpose: 'research' });
  f.drivers.get('1').navigate.mockImplementationOnce(async () => { f.tabs.find(t => t.targetId === '1')!.url = 'https://signed.example/account'; });
  await expect(f.go({ url: 'https://example.com/shown' })).rejects.toThrow(/signed in/);
  expect(f.backend.activateTab).not.toHaveBeenCalled();
  await f.browser.releaseRun('run'); expect(f.tabs.map(t => t.targetId)).toEqual(['user']);
});
it('navigation failure is not handed off and still closes', async () => {
  const f = fixture(); await f.go({ url: 'https://example.com/a', purpose: 'research' });
  f.drivers.get('1').navigate.mockRejectedValueOnce(new Error('network failed'));
  await expect(f.go({ url: 'https://example.com/shown' })).rejects.toThrow('network failed');
  expect(f.backend.activateTab).not.toHaveBeenCalled();
  await f.browser.releaseRun('run'); expect(f.tabs.map(t => t.targetId)).toEqual(['user']);
});
it('different runs use separate research targets and cleanup never closes the other run', async () => {
  const f = fixture(); await f.go({ url: 'https://example.com/a', purpose: 'research' }, 'one');
  await f.go({ url: 'https://example.com/b', purpose: 'research' }, 'two');
  await f.browser.releaseRun('one'); expect(f.tabs.map(t => t.targetId)).toEqual(['user', '2']);
  await expect(f.tool('page_read').run({}, f.ctx('one'))).rejects.toThrow(/tab|page/i);
});
it('presents only the captured destination even if another tab becomes the run current during settling', async () => {
  const f = fixture();
  await f.go({ url: 'https://example.com/other', purpose: 'research' });
  await f.go({ url: 'https://example.com/destination', purpose: 'research', new_tab: true });
  f.drivers.get('2').settle.mockImplementationOnce(async () => { await f.browser.focus(1); });
  await f.go({ url: 'https://example.com/shown' });
  expect(f.selected()).toBe('2');
  await f.browser.releaseRun('run'); expect(f.tabs.map(t => t.targetId)).toEqual(['user', '2']);
});
it('retains signed-in approval and navigation policy for default user destinations', async () => {
  const f = fixture();
  expect(f.tool('page_goto').alwaysAskWhen?.({ url: 'https://signed.example/account' })).toBe(true);
  await expect(f.go({ url: 'http://127.0.0.1/' })).rejects.toThrow(/this computer/);
  await expect(f.go({ url: 'https://example.com', purpose: 'unknown' })).rejects.toThrow(/purpose/);
  expect(f.backend.openTab).not.toHaveBeenCalled();
});
it('a fresh run reads the manually selected user page without taking cleanup ownership', async () => {
  const f = fixture(); f.browser.follow('user');
  expect(await f.tool('page_read').run({}, f.ctx('read-user-page'))).toContain('https://example.com/user');
  await f.browser.releaseRun('read-user-page'); expect(f.tabs.map(t => t.targetId)).toEqual(['user']);
});
it('a settled run cannot inherit the selected user page again', async () => {
  const f = fixture(); f.browser.follow('user');
  await f.browser.releaseRun('dead');
  await expect(f.tool('page_read').run({}, f.ctx('dead'))).rejects.toThrow(/settled/);
  expect(f.drivers.has('user')).toBe(false);
});
it('tabs_focus explicitly permits a user page read without making it research-owned', async () => {
  const f = fixture(); await f.browser.tabs();
  await f.tool('tabs_focus').run({ tab: 1 }, f.ctx('focus-user'));
  expect(await f.tool('page_read').run({}, f.ctx('focus-user'))).toContain('https://example.com/user');
  await f.browser.releaseRun('focus-user'); expect(f.tabs.map(t => t.targetId)).toEqual(['user']);
});
it('user promotion during cleanup enumeration wins over a pending run cleanup', async () => {
  const f = fixture(); await f.go({ url: 'https://example.com/a', purpose: 'research' });
  let resume!: () => void;
  vi.spyOn(f.backend, 'listTabs').mockImplementationOnce(() => new Promise(resolve => { resume = () => resolve(f.tabs.map(t => ({ ...t }))); }));
  const cleanup = f.browser.releaseRun('run');
  await vi.waitFor(() => expect(resume).toBeTypeOf('function'));
  f.browser.follow('1'); resume(); await cleanup;
  expect(f.tabs.map(t => t.targetId)).toEqual(['user', '1']);
  expect(f.backend.closeTab).not.toHaveBeenCalled();
});
it('reveals the exact background challenge before handoff but keeps a cancelled challenge temporary', async () => {
  const f = fixture();
  const context = f.ctx();
  const handoff = vi.fn(async () => { expect(f.selected()).toBe('1'); return false; });
  context.handoff = handoff;
  const output = await f.tool('page_goto').run({ url: 'https://example.com/cdn-cgi/challenge-platform/check' }, context);
  expect(handoff).toHaveBeenCalledOnce(); expect(output).toContain('did not complete');
  await f.browser.releaseRun('run'); expect(f.tabs.map(t => t.targetId)).toEqual(['user']);
});
it('reveals an ordinary background login before explicit takeover and keeps cancellation temporary', async () => {
  const f = fixture();
  await f.go({ url: 'https://example.com/login', purpose: 'research' });
  expect(f.selected()).toBe('user');
  const context = f.ctx();
  context.handoff = vi.fn(async () => {
    expect(f.selected()).toBe('1');
    expect(f.backend.activateTab).toHaveBeenCalledWith('1');
    return false;
  });
  const output = await f.tool('user_takeover').run({ reason: 'Complete login' }, context);
  expect(context.handoff).toHaveBeenCalledWith('Complete login');
  expect(output).toContain('declined');
  await f.browser.releaseRun('run');
  expect(f.tabs.map(t => t.targetId)).toEqual(['user']);
});
