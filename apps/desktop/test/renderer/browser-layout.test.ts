import { describe, expect, it, vi } from 'vitest';
import { addressForNavigation, browserShare, resizeWithKey, trackStageBounds } from '../../src/renderer/src/lib/browser-layout.js';

describe('manual browser navigation', () => {
  it('adds HTTPS only to missing schemes and preserves explicit schemes for the existing guard', () => {
    expect(addressForNavigation(' example.com/path ')).toBe('https://example.com/path');
    expect(addressForNavigation('http://example.com')).toBe('http://example.com');
    expect(addressForNavigation('javascript:alert(1)')).toBe('javascript:alert(1)');
    expect(addressForNavigation('localhost:3000')).toBe('https://localhost:3000');
    expect(addressForNavigation('')).toBe('');
  });
});
it('keeps chat reachable, clamps pointer sizes and supports keyboard resizing', () => {
  expect(browserShare(900, 1000)).toBe(76);
  expect(browserShare(100, 1000)).toBe(30);
  expect(resizeWithKey(46, 'ArrowLeft', false)).toBe(48);
  expect(resizeWithKey(46, 'ArrowRight', true)).toBe(36);
  expect(resizeWithKey(46, 'Home', false)).toBe(30);
  expect(resizeWithKey(46, 'End', false)).toBe(76);
  expect(resizeWithKey(46, 'Escape', false)).toBe(46);
});
it('reports moving native bounds every frame and clears the native view and listeners on cleanup', () => {
  let frame: FrameRequestCallback = () => {};
  const target = new EventTarget();
  const report = vi.fn();
  let left = 400;
  const env = { target, request: vi.fn((cb: FrameRequestCallback) => { frame = cb; return 7; }), cancel: vi.fn() };
  const dispose = trackStageBounds({ getBoundingClientRect: () => ({ left, top: 100, width: 500, height: 600 }) } as HTMLElement, report, env);
  expect(report).toHaveBeenLastCalledWith({ x: 400, y: 100, width: 500, height: 600 });
  left = 350; frame(1);
  expect(report).toHaveBeenLastCalledWith({ x: 350, y: 100, width: 500, height: 600 });
  left = 300; target.dispatchEvent(new Event('scroll'));
  expect(report).toHaveBeenLastCalledWith({ x: 300, y: 100, width: 500, height: 600 });
  dispose();
  expect(env.cancel).toHaveBeenCalledWith(7);
  expect(report).toHaveBeenLastCalledWith(null);
  const count = report.mock.calls.length;
  target.dispatchEvent(new Event('resize')); frame(2);
  expect(report).toHaveBeenCalledTimes(count);
});

it('bounds actual split tracks at 648x560 and reports the rendered browser percentage', async () => {
  const { workspaceSplit } = await import('../../src/renderer/src/lib/browser-layout.js');
  const min = workspaceSplit(30, true, 648, 560);
  const max = workspaceSplit(76, true, 648, 560);
  expect(min.chat + min.browser + 9).toBe(560);
  expect(min.browser).toBe(180);
  expect(max.chat).toBe(180);
  expect(max.browser).toBe(371);
  const wide = workspaceSplit(76, false, 1000, 560);
  expect(wide.chat).toBe(300);
  expect(wide.percent).toBeCloseTo(691 / 991 * 100);
  expect(Math.round(wide.percent)).toBe(70);
});

it.each([
  { stacked: false, width: 1600, height: 560, min: 30, max: 76 },
  { stacked: false, width: 1000, height: 560, min: 32, max: 70 },
  { stacked: true, width: 648, height: 560, min: 33, max: 67 },
])('advertises exactly reachable input endpoints at $width x $height, stacked=$stacked', async ({ stacked, width, height, min, max }) => {
  const { workspaceSplit } = await import('../../src/renderer/src/lib/browser-layout.js');
  const current = workspaceSplit(46, stacked, width, height);
  const home = workspaceSplit(resizeWithKey(current.percent, 'Home', false), stacked, width, height);
  const end = workspaceSplit(resizeWithKey(current.percent, 'End', false), stacked, width, height);
  const pointerMin = workspaceSplit(browserShare(-100, width), stacked, width, height);
  const pointerMax = workspaceSplit(browserShare(width * 2, width), stacked, width, height);
  expect([current.min, current.max]).toEqual([min, max]);
  expect(Math.round(home.percent)).toBe(current.min);
  expect(Math.round(end.percent)).toBe(current.max);
  expect(pointerMin.browser).toBe(home.browser);
  expect(pointerMax.browser).toBe(end.browser);
  expect(workspaceSplit(-100, stacked, width, height).browser).toBe(home.browser);
  expect(workspaceSplit(200, stacked, width, height).browser).toBe(end.browser);
});
