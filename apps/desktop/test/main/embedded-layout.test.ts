import { expect, it, vi } from 'vitest';
vi.mock('electron', () => ({ app: {}, session: {}, WebContentsView: class {} }));
import { EmbeddedBrowser } from '../../src/main/embedded-browser.js';
it('acknowledges native hiding before mutation and rejects queued stale bounds throughout a transition', () => {
  const browser = new EmbeddedBrowser() as any;
  const visible = vi.fn(), bounds = vi.fn();
  browser.active = 'a'; browser.tabs.push({ id: 'a', view: { setVisible: visible, setBounds: bounds, webContents: { isDestroyed: () => false } } });
  browser.setBounds({ x: 300, y: 100, width: 500, height: 400 });
  const epoch = browser.beginLayout();
  expect(visible).toHaveBeenLastCalledWith(false);
  visible.mockClear(); bounds.mockClear();
  browser.setBounds({ x: 300, y: 100, width: 500, height: 400 }); // queued legacy RAF
  expect(visible).not.toHaveBeenCalled();
  expect(browser.commitLayout(epoch - 1, { x: 10, y: 10, width: 800, height: 400 })).toBe(false);
  expect(visible).not.toHaveBeenCalled();
  expect(browser.commitLayout(epoch, { x: 500, y: 100, width: 300, height: 400 })).toBe(true);
  expect(bounds).toHaveBeenLastCalledWith({ x: 500, y: 100, width: 300, height: 400 });
  expect(visible).toHaveBeenLastCalledWith(true);
});
it('native resize invalidates an earlier acknowledgement and close cannot be undone by stale frames', () => {
  const browser = new EmbeddedBrowser() as any;
  const epoch = browser.beginLayout();
  const resizeEpoch = browser.beginLayout();
  expect(browser.commitLayout(epoch, { x: 0, y: 0, width: 100, height: 100 })).toBe(false);
  expect(browser.commitLayout(resizeEpoch, null)).toBe(true);
  expect(browser.bounds).toBeNull();
  expect(browser.commitLayout(epoch, { x: 0, y: 0, width: 100, height: 100 })).toBe(false);
  expect(browser.bounds).toBeNull();
});

it('preserves resize invalidation for backends without live-resize terminal events', async () => {
  const { EventEmitter } = await import('node:events');
  const host = Object.assign(new EventEmitter(), { getBounds: () => ({ x: 0, y: 0, width: 1000, height: 700 }), isDestroyed: () => false }) as any;
  const browser = new EmbeddedBrowser() as any;
  const events: string[] = [];
  browser.active = 'a';
  browser.tabs.push({ id: 'a', view: { setVisible: (visible: boolean) => events.push(visible ? 'shown' : 'hidden'), setBounds: vi.fn(), webContents: { isDestroyed: () => false } } });
  browser.setHost(host, () => events.push('invalidated'), false);
  const oldEpoch = browser.beginLayout(); events.length = 0;
  host.emit('will-resize');
  expect(events).toEqual(['hidden']);
  host.emit('resize');
  expect(events).toEqual(['hidden', 'hidden', 'invalidated']);
  expect(browser.commitLayout(oldEpoch, { x: 0, y: 0, width: 800, height: 500 })).toBe(false);
});

it('emits fixed layout reason metadata and equal-bounds status without changing fence semantics', () => {
  const browser = new EmbeddedBrowser() as any;
  const trace = vi.fn(); browser.setLayoutDiagnostic(trace);
  const bounds = { x: 100, y: 100, width: 400, height: 300 };
  browser.setBounds(bounds);
  const epoch = browser.beginLayout({ kind: 'workspace', fields: [2] });
  expect(browser.commitLayout(epoch, { ...bounds })).toBe(true);
  expect(trace.mock.calls.map(call => call[0])).toEqual([
    { phase: 'begin', reason: { kind: 'workspace', fields: [2] }, epoch, active: false },
    { phase: 'commit', reason: { kind: 'workspace', fields: [2] }, epoch, accepted: true, sameBounds: true, active: false },
  ]);
  browser.setLayoutDiagnostic(() => { throw Error('fixture disk failure'); });
  const next = browser.beginLayout(); expect(browser.commitLayout(next, null)).toBe(true);
});

it('keeps a native page hidden once throughout a live resize and restores only at its end', async () => {
  const { EventEmitter } = await import('node:events');
  const host = Object.assign(new EventEmitter(), { getBounds: () => ({ x: 0, y: 0, width: 1000, height: 700 }), isDestroyed: () => false }) as any;
  const browser = new EmbeddedBrowser() as any;
  let visible = true; const transitions: boolean[] = [];
  const tab = { id: 'a', view: { setVisible: (value: boolean) => { if (value !== visible) transitions.push(value); visible = value; }, setBounds: vi.fn(), webContents: { isDestroyed: () => false } } };
  browser.active = 'a'; browser.tabs.push(tab);
  const bounds = { x: 300, y: 100, width: 500, height: 400 };
  browser.setBounds(bounds);
  browser.setHost(host, () => { const epoch = browser.beginLayout(); browser.commitLayout(epoch, bounds); }, true);
  for (let i = 0; i < 30; i++) {
    host.emit('will-resize'); host.emit('resize');
    const epoch = browser.beginLayout(); browser.commitLayout(epoch, { ...bounds, width: 500 + i });
  }
  expect(transitions).toEqual([false]);
  host.emit('resized'); expect(transitions).toEqual([false, true]);
  expect(browser.tabs).toEqual([tab]); expect(browser.active).toBe('a');
});
it('recovers a page after a constrained resize that emits will-resize and resized but no resize', async () => {
  const { EventEmitter } = await import('node:events');
  const host = Object.assign(new EventEmitter(), { getBounds: () => ({ x: 0, y: 0, width: 1000, height: 700 }), isDestroyed: () => false }) as any; const browser = new EmbeddedBrowser() as any;
  const visible = vi.fn(), bounds = { x: 300, y: 100, width: 500, height: 400 };
  browser.active = 'a'; browser.tabs.push({ id: 'a', view: { setVisible: visible, setBounds: vi.fn(), webContents: { isDestroyed: () => false } } });
  browser.setBounds(bounds);
  browser.setHost(host, () => { const epoch = browser.beginLayout(); browser.commitLayout(epoch, bounds); }, true);
  host.emit('will-resize'); expect(visible).toHaveBeenLastCalledWith(false);
  host.emit('resized'); expect(visible).toHaveBeenLastCalledWith(true);
  expect(browser.tabs).toHaveLength(1); expect(browser.active).toBe('a');
});

it('rejects an intermediate resize token after the gesture ends until fresh geometry is committed', async () => {
  const { EventEmitter } = await import('node:events');
  const host = Object.assign(new EventEmitter(), { getBounds: () => ({ x: 0, y: 0, width: 1000, height: 700 }), isDestroyed: () => false }) as any, browser = new EmbeddedBrowser() as any, visible = vi.fn();
  browser.active = 'a'; browser.tabs.push({ id: 'a', view: { setVisible: visible, setBounds: vi.fn(), webContents: { isDestroyed: () => false } } });
  const bounds = { x: 300, y: 100, width: 500, height: 400 }; browser.setBounds(bounds);
  browser.setHost(host, vi.fn(), true); host.emit('will-resize');
  const intermediate = browser.beginLayout(); browser.commitLayout(intermediate, bounds);
  host.emit('resized'); visible.mockClear();
  expect(browser.commitLayout(intermediate, bounds)).toBe(false); expect(visible).not.toHaveBeenCalled();
  const final = browser.beginLayout(); browser.commitLayout(final, bounds);
  expect(visible).toHaveBeenLastCalledWith(true);
});

it('holds one fence across split dragging, ends idempotently and cannot release an OS resize', async () => {
  const { EventEmitter } = await import('node:events');
  const host = Object.assign(new EventEmitter(), { getBounds: () => ({ x: 0, y: 0, width: 1000, height: 700 }), isDestroyed: () => false }) as any, browser = new EmbeddedBrowser() as any;
  const visible = vi.fn(), bounds = { x: 300, y: 100, width: 500, height: 400 };
  browser.active = 'a'; browser.tabs.push({ id: 'a', view: { setVisible: visible, setBounds: vi.fn(), webContents: { isDestroyed: () => false } } });
  const invalidate = vi.fn(() => { const token = browser.beginLayout(); browser.commitLayout(token, bounds); });
  browser.setHost(host, invalidate, true); browser.setBounds(bounds);
  browser.setSplitDragging(true); browser.setSplitDragging(true);
  for (let i = 0; i < 10; i++) { const token = browser.beginLayout(); browser.commitLayout(token, bounds); }
  expect(visible).toHaveBeenLastCalledWith(false);
  browser.setSplitDragging(false); expect(visible).toHaveBeenLastCalledWith(true);
  const calls = invalidate.mock.calls.length; browser.setSplitDragging(false); expect(invalidate).toHaveBeenCalledTimes(calls);
  host.emit('will-resize'); browser.setSplitDragging(true); browser.setSplitDragging(false);
  expect(visible).toHaveBeenLastCalledWith(false);
  host.emit('resized'); expect(visible).toHaveBeenLastCalledWith(true);
});

it('recovers omitted terminal events only after quiet unchanged native geometry and a fresh commit', async () => {
  const { EventEmitter } = await import('node:events');
  vi.useFakeTimers();
  try {
    const host = Object.assign(new EventEmitter(), { getBounds: () => ({ x: 0, y: 0, width: 1000, height: 700 }), isDestroyed: () => false }) as any;
    const browser = new EmbeddedBrowser() as any, visible = vi.fn();
    const bounds = { x: 300, y: 100, width: 500, height: 400 };
    browser.active = 'a'; browser.tabs.push({ id: 'a', view: { setVisible: visible, setBounds: vi.fn(), webContents: { isDestroyed: () => false } } });
    browser.setBounds(bounds);
    browser.setHost(host, () => { const token = browser.beginLayout(); browser.commitLayout(token, bounds); }, true);
    host.emit('will-resize'); host.emit('resize');
    vi.advanceTimersByTime(200); host.emit('will-resize');
    vi.advanceTimersByTime(200); expect(visible).toHaveBeenLastCalledWith(false);
    vi.advanceTimersByTime(100); expect(visible).toHaveBeenLastCalledWith(true);
  } finally { vi.useRealTimers(); }
});
it('does not latch a native hold for a will-resize proposal with unchanged dimensions', async () => {
  const { EventEmitter } = await import('node:events');
  const host = Object.assign(new EventEmitter(), { getBounds: () => ({ x: 0, y: 0, width: 1000, height: 700 }), isDestroyed: () => false }) as any, browser = new EmbeddedBrowser() as any, visible = vi.fn();
  host.getBounds = () => ({ x: 50, y: 50, width: 880, height: 560 });
  browser.active = 'a'; browser.tabs.push({ id: 'a', view: { setVisible: visible, setBounds: vi.fn(), webContents: { isDestroyed: () => false } } });
  browser.setHost(host, vi.fn(), true);
  host.emit('will-resize', {}, { x: 60, y: 50, width: 880, height: 560 });
  expect(visible).not.toHaveBeenCalled();
});
