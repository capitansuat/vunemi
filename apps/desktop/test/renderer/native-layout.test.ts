import { expect, it, vi } from 'vitest';
import { NativeLayoutCoordinator } from '../../src/renderer/src/lib/native-layout.js';
it('orders acknowledged hide before mutation, ignores sampling until commit, then measures current DOM', () => {
  const order: string[] = [];
  let epoch = 0, x = 300;
  const api = { embeddedLayoutBegin: () => { order.push('hidden'); return ++epoch; }, embeddedLayoutCommit: (token: number, bounds: any) => { order.push(`commit:${token}:${bounds?.x}`); return true; } };
  const coordinator = new NativeLayoutCoordinator(api, () => ({ x, y: 100, width: 400, height: 300 }));
  coordinator.begin();
  order.push('mutate'); x = 500;
  coordinator.sample(); expect(order).toEqual(['hidden', 'mutate']);
  coordinator.finish(); expect(order).toEqual(['hidden', 'mutate', 'commit:1:500']);
  coordinator.sample(); expect(order).toHaveLength(3);
});
it('closes with null and holds old frame callbacks behind the next acknowledgement', () => {
  let bounds: any = { x: 20, y: 10, width: 300, height: 200 };
  const api = { embeddedLayoutBegin: vi.fn(() => 2), embeddedLayoutCommit: vi.fn(() => true) };
  const coordinator = new NativeLayoutCoordinator(api, () => bounds);
  coordinator.begin(); bounds = null; coordinator.sample();
  expect(api.embeddedLayoutCommit).not.toHaveBeenCalled();
  coordinator.finish(); expect(api.embeddedLayoutCommit).toHaveBeenCalledWith(2, null);
});

it('does not recycle native visibility for subpixel noise with unchanged native pixel bounds', () => {
  let x = 300.1;
  const api = { embeddedLayoutBegin: vi.fn(() => 1), embeddedLayoutCommit: vi.fn(() => true) };
  const coordinator = new NativeLayoutCoordinator(api, () => ({ x, y: 100.1, width: 400.1, height: 300.1 }));
  coordinator.refresh(); api.embeddedLayoutBegin.mockClear(); api.embeddedLayoutCommit.mockClear();
  for (const value of [300.2, 300.3, 300.4, 300.1]) { x = value; coordinator.sample(); }
  expect(api.embeddedLayoutBegin).not.toHaveBeenCalled();
  expect(api.embeddedLayoutCommit).not.toHaveBeenCalled();
  x = 301.1; coordinator.sample();
  expect(api.embeddedLayoutBegin).toHaveBeenCalledOnce();
  expect(api.embeddedLayoutCommit).toHaveBeenCalledWith(1, { x: 301, y: 100, width: 400, height: 300 });
});
