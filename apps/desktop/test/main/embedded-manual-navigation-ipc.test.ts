import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformWithEsbuild } from 'vite';
import { expect, it } from 'vitest';
import { BrowserController } from '../../../../packages/browser/src/controller.js';
import type { BrowserBackend, TabInfo } from '../../../../packages/browser/src/backend.js';
import { CH } from '../../src/shared/ipc.js';

// Exercise the actual IPC bodies and real run ownership, without starting Electron.
const source = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8');
const start = source.indexOf('handle(CH.embeddedNavigate,');
const end = source.indexOf('handle(CH.embeddedActivate,', start);
if (start < 0 || end < 0) throw new Error('Manual navigation IPC handlers not found');
const { code } = await transformWithEsbuild(source.slice(start, end), 'manual-navigation.ts', { loader: 'ts' });

async function fixture() {
  const tabs: TabInfo[] = [{ targetId: 'user-foreground', url: 'https://user.example/', title: 'User foreground' }];
  const closed: string[] = [];
  let next = 0;
  const backend: BrowserBackend = {
    kind: 'embedded', connected: true,
    listTabs: async () => tabs.map(tab => ({ ...tab })),
    openTab: async url => { const targetId = `research-${++next}`; tabs.push({ targetId, url, title: targetId }); return targetId; },
    closeTab: async id => { closed.push(id); const index = tabs.findIndex(tab => tab.targetId === id); if (index >= 0) tabs.splice(index, 1); },
    activateTab: async () => {},
    attach: async () => { throw new Error('No CDP in IPC ownership test'); },
    onDetach: () => () => {}, close: async () => {},
  };
  const browser = new BrowserController(async () => backend);
  browser.follow('user-foreground');
  // Opening registers genuine run ownership before the unavailable CDP attach.
  await browser.asRun('run', () => browser.goto('https://example.com', true)).catch(() => {});
  await browser.asRun('run', () => browser.goto('https://example.org', true)).catch(() => {});
  expect(tabs.map(tab => tab.targetId)).toEqual(['user-foreground', 'research-1', 'research-2']);
  const selectedTitles = async () => (await browser.tabs()).filter(tab => tab.current).map(tab => tab.title);
  expect(await selectedTitles()).toEqual(['User foreground']);
  // Research has its own route; it must not establish the UI selection baseline.
  expect(await browser.asRun('run', selectedTitles)).toEqual(['research-2']);
  let fail = false;
  const operations: string[] = [];
  const check = (id: string) => {
    if (!tabs.some(tab => tab.targetId === id)) throw new Error('No embedded tab');
    if (fail) throw new Error('Navigation failed');
  };
  const embedded = {
    navigate: (id: string, url: string) => { check(id); if (!url.startsWith('https://')) throw new Error('Invalid URL'); operations.push(`navigate:${id}`); },
    history: (id: string, action: string) => { check(id); operations.push(`${action}:${id}`); },
  };
  const handlers = new Map<string, (...args: any[]) => unknown>();
  runInNewContext(code, { CH, embedded, browser, handle: (channel: string, fn: (...args: any[]) => unknown) => handlers.set(channel, fn) });
  return { browser, tabs, closed, selectedTitles, operations, fail: () => { fail = true; }, invoke: (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args) };
}

it.each(['navigate', 'back', 'forward', 'reload', 'stop'])('manual %s preserves only its exact research tab and makes it current', async action => {
  const f = await fixture();
  if (action === 'navigate') f.invoke(CH.embeddedNavigate, 'research-1', 'https://example.net');
  else f.invoke(CH.embeddedHistory, 'research-1', action);
  expect(f.operations).toEqual([`${action}:research-1`]);
  expect(await f.selectedTitles()).toEqual(['research-1']);
  // Manual intent changes user foreground, not the run's separate research route.
  expect(await f.browser.asRun('run', f.selectedTitles)).toEqual(['research-2']);
  await f.browser.releaseRun('run');
  expect(f.tabs.map(tab => tab.targetId)).toEqual(['user-foreground', 'research-1']);
  expect(f.closed).toEqual(['research-2']);
  expect(await f.selectedTitles()).toEqual(['research-1']);
});

it.each(['navigate', 'back', 'forward', 'reload', 'stop'])('failed manual %s does not preserve or select a tab', async action => {
  const f = await fixture(); f.fail();
  expect(() => action === 'navigate'
    ? f.invoke(CH.embeddedNavigate, 'research-1', 'https://example.net')
    : f.invoke(CH.embeddedHistory, 'research-1', action)).toThrow('Navigation failed');
  expect(await f.selectedTitles()).toEqual(['User foreground']);
  expect(await f.browser.asRun('run', f.selectedTitles)).toEqual(['research-2']);
  await f.browser.releaseRun('run');
  expect(f.tabs.map(tab => tab.targetId)).toEqual(['user-foreground']);
  expect(f.closed).toEqual(['research-1', 'research-2']);
  expect(await f.selectedTitles()).toEqual(['User foreground']);
});

it.each(['navigate', 'back', 'forward', 'reload', 'stop'])('invalid tab in manual %s does not create a followed target', async action => {
  const f = await fixture();
  expect(() => action === 'navigate'
    ? f.invoke(CH.embeddedNavigate, 'missing', 'https://example.net')
    : f.invoke(CH.embeddedHistory, 'missing', action)).toThrow('No embedded tab');
  expect(await f.selectedTitles()).toEqual(['User foreground']);
  expect(await f.browser.asRun('run', f.selectedTitles)).toEqual(['research-2']);
  await f.browser.releaseRun('run');
  expect(f.tabs.map(tab => tab.targetId)).toEqual(['user-foreground']);
  expect(f.closed).toEqual(['research-1', 'research-2']);
  expect(await f.selectedTitles()).toEqual(['User foreground']);
});

it('rejects unknown history actions and invalid URLs without preserving their tab', async () => {
  const f = await fixture();
  expect(() => f.invoke(CH.embeddedHistory, 'research-1', 'delete')).toThrow('Unknown action');
  expect(() => f.invoke(CH.embeddedNavigate, 'research-1', 'javascript:alert(1)')).toThrow('Invalid URL');
  expect(f.operations).toEqual([]);
  expect(await f.selectedTitles()).toEqual(['User foreground']);
  expect(await f.browser.asRun('run', f.selectedTitles)).toEqual(['research-2']);
  await f.browser.releaseRun('run');
  expect(f.tabs.map(tab => tab.targetId)).toEqual(['user-foreground']);
  expect(f.closed).toEqual(['research-1', 'research-2']);
  expect(await f.selectedTitles()).toEqual(['User foreground']);
});
