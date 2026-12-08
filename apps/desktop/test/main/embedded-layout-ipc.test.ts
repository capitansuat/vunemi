import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformWithEsbuild } from 'vite';
import { expect, it, vi } from 'vitest';
import { CH, type NativeLayoutCause, type PaneBounds } from '../../src/shared/ipc.js';

// Load the full production coordinator module as data, not a TypeScript import:
// its DOM helpers belong to the web project. The VM deliberately has no DOM;
// this integration supplies measurements and exercises the real class unchanged.
const coordinatorSource = readFileSync(new URL('../../src/renderer/src/lib/native-layout.ts', import.meta.url), 'utf8');
const { code: coordinatorCode } = await transformWithEsbuild(coordinatorSource, 'native-layout.ts', { loader: 'ts', format: 'cjs' });
const NativeLayoutCoordinator = runInNewContext(`${coordinatorCode}\nmodule.exports.NativeLayoutCoordinator;`, { module: { exports: {} } }) as new (
  api: {
    embeddedLayoutBegin(cause?: NativeLayoutCause): number;
    embeddedLayoutCommit(epoch: number, bounds: PaneBounds | null): boolean;
  },
  measure: () => PaneBounds | null,
) => { refresh(): void; sample(): void };

// Execute the production registrations, without booting the application's
// services. Transpiling the extracted block retains the actual handler bodies.
const source = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8');
const start = source.indexOf('ipcMain.on(CH.embeddedLayoutDrag,');
const end = source.indexOf('ipcMain.on(CH.embeddedBounds,', start);
if (start < 0 || end < 0) throw new Error('Native layout IPC registration block not found');
const { code } = await transformWithEsbuild(source.slice(start, end), 'layout-handlers.ts', { loader: 'ts' });
function fixture(accepted = true) {
  const handlers = new Map<string, (...args: any[]) => void>();
  const owner = {};
  const order: string[] = [];
  const embedded = {
    commitLayout: vi.fn(() => { order.push('commit'); return accepted; }),
    setSplitDragging: vi.fn(() => { order.push('drag'); }),
    beginLayout: vi.fn(() => 7),
  };
  runInNewContext(code, { ipcMain: { on: (channel: string, callback: (...args: any[]) => void) => handlers.set(channel, callback) }, CH,
    win: { webContents: owner, getContentBounds: () => ({ width: 1000, height: 700 }) }, embedded });
  function invoke(channel: string, args: unknown[], trusted = true) {
    let firstReply: unknown;
    const replies: unknown[] = [];
    const event = { sender: trusted ? owner : {}, set returnValue(value: unknown) {
      // Electron's reply-channel setter replies immediately; the first
      // assignment, rather than the last property value, reaches sendSync.
      if (replies.length === 0) firstReply = value;
      replies.push(value); order.push(`reply:${value}`);
    } };
    handlers.get(channel)!(event, ...args);
    return { firstReply, replies };
  }
  return { embedded, order, invoke };
}
it('replies to an accepted commit once, after committing the actual rounded bounds', () => {
  const f = fixture();
  const result = f.invoke(CH.embeddedLayoutCommit, [7, { x: 300.2, y: 100.4, width: 500.1, height: 400.2 }]);
  expect(result.firstReply).toBe(true);
  expect(result.replies).toEqual([true]);
  expect(f.order).toEqual(['commit', 'reply:true']);
  expect(f.embedded.commitLayout).toHaveBeenCalledWith(7, { x: 300, y: 100, width: 500, height: 400 });
});
it.each([true, false])('acknowledges drag state %s only after the native change', active => {
  const f = fixture(); const result = f.invoke(CH.embeddedLayoutDrag, [active]);
  expect(result.firstReply).toBe(true);
  expect(result.replies).toEqual([true]);
  expect(f.order).toEqual(['drag', 'reply:true']);
  expect(f.embedded.setSplitDragging).toHaveBeenCalledWith(active);
});
it('replies false once for a rejected commit epoch', () => {
  const f = fixture(false); const result = f.invoke(CH.embeddedLayoutCommit, [6, null]);
  expect(result).toEqual({ firstReply: false, replies: [false] });
  expect(f.order).toEqual(['commit', 'reply:false']);
});
it.each([null, { x: 900, y: 0, width: 500, height: 400 }])('retains null/invalid-rectangle hiding semantics: %j', bounds => {
  const f = fixture(); const result = f.invoke(CH.embeddedLayoutCommit, [7, bounds]);
  expect(result).toEqual({ firstReply: true, replies: [true] });
  expect(f.embedded.commitLayout).toHaveBeenCalledWith(7, null);
});
it.each([CH.embeddedLayoutCommit, CH.embeddedLayoutDrag])('rejects an untrusted sender once without native mutation: %s', channel => {
  const f = fixture(); const result = f.invoke(channel, channel === CH.embeddedLayoutCommit ? [7, null] : [true], false);
  expect(result).toEqual({ firstReply: false, replies: [false] });
  expect(f.embedded.commitLayout).not.toHaveBeenCalled(); expect(f.embedded.setSplitDragging).not.toHaveBeenCalled();
});
it('rejects nonboolean drag input once without a native change', () => {
  const f = fixture(); const result = f.invoke(CH.embeddedLayoutDrag, ['true']);
  expect(result).toEqual({ firstReply: false, replies: [false] });
  expect(f.embedded.setSplitDragging).not.toHaveBeenCalled();
});

it('keeps a stable native surface unchanged across 100 samples after an acknowledged refresh', () => {
  const f = fixture();
  const bounds = { x: 300, y: 100, width: 500, height: 400 };
  const coordinator = new NativeLayoutCoordinator({
    embeddedLayoutBegin: cause => f.invoke(CH.embeddedLayoutBegin, [cause]).firstReply as number,
    embeddedLayoutCommit: (epoch, measured) => f.invoke(CH.embeddedLayoutCommit, [epoch, measured]).firstReply as boolean,
  }, () => bounds);
  coordinator.refresh();
  expect(f.embedded.beginLayout).toHaveBeenCalledTimes(1);
  expect(f.embedded.commitLayout).toHaveBeenCalledTimes(1);
  expect(f.embedded.commitLayout).toHaveBeenCalledWith(7, bounds);
  for (let sample = 0; sample < 100; sample++) coordinator.sample();
  expect(f.embedded.beginLayout).toHaveBeenCalledTimes(1);
  expect(f.embedded.commitLayout).toHaveBeenCalledTimes(1);
  expect(f.order).toEqual(['reply:7', 'commit', 'reply:true']);
});
