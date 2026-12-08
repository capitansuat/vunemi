import { beforeEach, expect, it, vi } from 'vitest';
const order = vi.hoisted(() => [] as string[]);
vi.mock('../../src/renderer/src/lib/native-layout.js', () => ({ nativeLayout: {
  begin: () => order.push('hide-ack'), finish: () => order.push('measured-commit'),
  sample: () => order.push('check-geometry'),
  refresh: () => order.push('mount'), clear: () => order.push('hide-close'),
} }));
import { NativeLayoutBoundary, changedLayoutFields } from '../../src/renderer/src/components/NativeLayoutBoundary.js';
beforeEach(() => { order.length = 0; });
function update(previousKey: string, nextKey: string) {
  const previous = { children: null, layoutKey: previousKey };
  const boundary = new NativeLayoutBoundary({ children: null, layoutKey: nextKey });
  const snapshot = boundary.getSnapshotBeforeUpdate(previous);
  order.push('React DOM mutation');
  boundary.componentDidUpdate(previous, {}, snapshot);
  return boundary;
}
it('fences actual layout changes before React mutation and commits after it', () => {
  const boundary = update('split:46', 'split:60');
  expect(order).toEqual(['hide-ack', 'React DOM mutation', 'measured-commit']);
  boundary.componentWillUnmount(); expect(order.at(-1)).toBe('hide-close');
});
it('does not hide and show a page on ordinary renders with unchanged layout', () => {
  for (let i = 0; i < 100; i++) update('same-layout', 'same-layout');
  expect(order.filter(value => value === 'hide-ack' || value === 'measured-commit')).toEqual([]);
  expect(order.filter(value => value === 'check-geometry')).toHaveLength(100);
});

it('reports only changed field indexes, never the layout key values', () => {
  const previous = JSON.stringify(['fixture-private-value', false, 400]);
  const next = JSON.stringify(['another-fixture-value', true, 400]);
  expect(changedLayoutFields(previous, next)).toEqual([0, 1]);
  expect(changedLayoutFields('not-json', 'other-value')).toEqual([]);
  expect(JSON.stringify(changedLayoutFields(previous, next))).not.toContain('fixture');
});
