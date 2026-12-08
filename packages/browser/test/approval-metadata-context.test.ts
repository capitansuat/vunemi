import { afterEach, expect, it, vi } from 'vitest';
import { approveAllCover, type ToolContext, type ToolCheckContext, type ToolMetadataContext } from '@vunemi/agent-core';
import { BrowserController } from '../src/controller.js';
import { createBrowserTools } from '../src/tools.js';
import { PageDriver } from '../src/page.js';
import type { BrowserBackend } from '../src/backend.js';
afterEach(() => vi.restoreAllMocks());
async function fixture() {
  const urls: Record<string, string> = { A: 'https://user.example/', B: 'https://research.example/' };
  const drivers = new Map<string, any>();
  const backend: BrowserBackend = {
    kind: 'embedded', connected: true,
    listTabs: async () => Object.entries(urls).map(([targetId, url]) => ({ targetId, url, title: targetId })),
    openTab: async () => 'B', closeTab: async () => { delete urls.B; }, activateTab: async () => {}, onDetach: () => () => {}, close: async () => {},
    attach: async id => {
      const names = id === 'A' ? ['User action', 'User action', 'User action', 'User action', 'User action', 'User action']
        : ['Research docs', 'Statistics filter', 'Submit form', 'Delete account', 'Search articles', 'Password'];
      const facts = (ref: number) => id === 'A' || ref === 3 ? { tag: 'button', form: { method: 'post' } }
        : ref === 1 ? { tag: 'a', href: 'https://research.example/docs' }
        : ref === 5 ? { tag: 'input', type: 'search', form: { method: 'get' } }
        : ref === 6 ? { tag: 'input', type: 'password', form: { method: 'post' } } : { tag: 'button' };
      const driver = {
        navigate: async (url: string) => { urls[id] = url; }, settle: async () => {}, location: async () => ({ url: urls[id]!, title: id }),
        axNodes: async () => [{ nodeId: 'root', role: { value: 'RootWebArea' }, name: { value: id }, childIds: ['1','2','3','4','5','6'] },
          ...[1,2,3,4,5,6].map(ref => ({ nodeId: String(ref), parentId: 'root', backendDOMNodeId: ref,
            role: { value: ref === 1 ? 'link' : ref === 5 ? 'searchbox' : 'button' }, name: { value: names[ref - 1] } }))],
        elementKinds: async (refs: number[]) => new Map(refs.map(ref => [ref, id === 'A' || ref === 3 || ref === 6 ? 'posts' : ref === 1 ? 'link' : ref === 5 ? 'search' : 'other'])),
        elementFacts: vi.fn(async (refs: number[]) => new Map(refs.map(ref => [ref, facts(ref)]))),
        ownerField: async (ref: number) => id === 'B' && ref === 6 ? 'password' : null,
      };
      drivers.set(id, driver); return { driver } as any;
    },
  };
  vi.spyOn(PageDriver, 'attach').mockImplementation(async session => (session as any).driver);
  const browser = new BrowserController(async () => backend); browser.follow('A'); await browser.describe();
  const tools = createBrowserTools(browser), tool = (name: string) => tools.find(t => t.name === name)!;
  const runId = 'research-run', metadata: ToolMetadataContext = { runId };
  const check: ToolCheckContext = { runId, signal: new AbortController().signal, assertToolActive() {} };
  const ctx: ToolContext = { ...check, handoff: async () => false, attach() {}, offerUndo() {} };
  await tool('page_goto').run({ url: 'https://research.example/', purpose: 'research' }, ctx);
  return { browser, drivers, urls, tool, metadata, check, runId };
}
it('routes classification, preview, live checks and site cover to B without changing selected A', async () => {
  const f = await fixture(), click = f.tool('page_click'), args = { ref: 1, runId: 'forged-owner' };
  expect(click.classify!(args, f.metadata)).toBe('read');
  expect(await click.preview!(args, f.metadata)).toContain('Research docs');
  expect(await click.check!({ ref: 2 }, f.check)).toBeNull();
  expect(f.drivers.get('B').elementFacts).toHaveBeenCalledWith([2]);
  expect(f.drivers.get('A').elementFacts).not.toHaveBeenCalled();
  expect(await approveAllCover(click, { ref: 2 }, f.metadata)).toEqual({ key: 'site:research.example', site: 'research.example', trusted: false });
  expect(f.browser.host()).toBe('user.example');
  expect(f.tool('page_type').classify!({ ref: 5, text: 'query' }, f.metadata)).toBe('read');
  expect(await f.tool('page_type').check!({ ref: 6, text: 'secret' }, f.check)).toMatch(/password|user|sign/i);
});
it('retains user-foreground metadata for legacy calls without context', async () => {
  const f = await fixture(), click = f.tool('page_click');
  expect(click.classify!({ ref: 1 })).toBe('outbound');
  expect(await click.preview!({ ref: 1 })).toContain('User action');
  expect(await approveAllCover(click, { ref: 2 })).toBeUndefined();
});
it('keeps unknown refs, POST controls and sending/deleting labels out of task-site coverage', async () => {
  const f = await fixture(), click = f.tool('page_click');
  for (const ref of [999, 3, 4]) {
    expect(click.classify!({ ref }, f.metadata)).toBe('outbound');
    expect(await approveAllCover(click, { ref }, f.metadata)).toBeUndefined();
  }
  f.urls.B = 'https://changed.example/';
  expect(await approveAllCover(click, { ref: 2 }, f.metadata)).toBeUndefined();
  expect(await click.check!({ ref: 2 }, f.check)).toMatch(/now on|changed/i);
});
it('provides synchronous metadata scope initialization/restoration and rejects settled owners', async () => {
  const f = await fixture();
  expect(f.browser.asRunMetadata('fresh-run', () => f.browser.host())).toBe('user.example');
  expect(f.browser.asRunMetadata(f.runId, () => f.browser.host())).toBe('research.example');
  expect(() => f.browser.asRunMetadata(f.runId, () => { throw new Error('metadata failure'); })).toThrow('metadata failure');
  expect(f.browser.host()).toBe('user.example');
  await f.browser.releaseRun(f.runId);
  const click = f.tool('page_click');
  expect(() => click.classify!({ ref: 2 }, f.metadata)).toThrow(/settled/);
  await expect(click.preview!({ ref: 2 }, f.metadata)).rejects.toThrow(/settled/);
  await expect(click.check!({ ref: 2 }, f.check)).rejects.toThrow(/settled/);
  expect(await approveAllCover(click, { ref: 2 }, f.metadata)).toBeUndefined();
  expect(f.browser.host()).toBe('user.example');
});
