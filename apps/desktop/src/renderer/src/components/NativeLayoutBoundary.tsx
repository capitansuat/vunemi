import { Component, type ReactNode } from 'react';
import { nativeLayout } from '../lib/native-layout.js';
import type { NativeLayoutCause } from '../../../shared/ipc.js';

type Props = { children: ReactNode; layoutKey: string; cause?: NativeLayoutCause["kind"] };
/** Reveal only changed field positions, never the key values themselves. */
export function changedLayoutFields(previous: string, next: string): number[] {
  try {
    const a: unknown = JSON.parse(previous), b: unknown = JSON.parse(next);
    if (!Array.isArray(a) || !Array.isArray(b)) return [];
    return Array.from({ length: Math.min(32, Math.max(a.length, b.length)) }, (_, index) => index)
      .filter(index => a[index] !== b[index]).slice(0, 16);
  } catch { return []; }
}
/** Fence actual layout transitions before React mutates host DOM. Ordinary
 * content/store updates only check geometry; recycling visibility on every
 * render drops the native surface and produces black flashes. */
export class NativeLayoutBoundary extends Component<Props, Record<string, never>, boolean> {
  override getSnapshotBeforeUpdate(previous: Readonly<Props>): boolean {
    const changed = previous.layoutKey !== this.props.layoutKey;
    if (changed) nativeLayout.begin({ kind: this.props.cause ?? "unknown", fields: changedLayoutFields(previous.layoutKey, this.props.layoutKey) });
    return changed;
  }
  override componentDidMount(): void { nativeLayout.refresh(); }
  override componentDidUpdate(_previous: Readonly<Props>, _state: Readonly<Record<string, never>>, changed: boolean): void {
    if (changed) nativeLayout.finish();
    else nativeLayout.sample();
  }
  override componentWillUnmount(): void { nativeLayout.clear(); }
  override render(): ReactNode { return this.props.children; }
}
