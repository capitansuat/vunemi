import type { NativeLayoutCause, PaneBounds } from '../../../shared/ipc.js';
type LayoutAPI = {
  embeddedLayoutBegin(cause?: NativeLayoutCause): number;
  embeddedLayoutCommit(epoch: number, bounds: PaneBounds | null): boolean;
};
// Match main's integer native coordinates before comparing measurements.
// Subpixel DOM noise must not cause a native surface hide/show cycle.
function nativePixels(bounds: PaneBounds | null): PaneBounds | null {
  if (!bounds) return null;
  const rounded = { x: Math.round(bounds.x), y: Math.round(bounds.y), width: Math.round(bounds.width), height: Math.round(bounds.height) };
  return rounded.width > 0 && rounded.height > 0 ? rounded : null;
}
/** A synchronous main-process hide acknowledgement fences React's mutation
 * phase. Samples cannot reopen the native view until that commit finishes. */
export class NativeLayoutCoordinator {
  private epoch = 0;
  private changing = false;
  private last = '';
  constructor(private readonly api: LayoutAPI, private readonly measure: () => PaneBounds | null) {}
  begin(cause: NativeLayoutCause = { kind: "sample" }): void {
    this.changing = true;
    this.epoch = this.api.embeddedLayoutBegin(cause);
  }
  finish(bounds = this.measure()): void {
    const pixels = nativePixels(bounds);
    const accepted = this.api.embeddedLayoutCommit(this.epoch, pixels);
    this.last = accepted ? JSON.stringify(pixels) : '';
    this.changing = false;
  }
  sample(): void {
    if (this.changing) return;
    const bounds = nativePixels(this.measure());
    if (JSON.stringify(bounds) === this.last) return;
    this.begin(); this.finish(bounds);
  }
  refresh(kind: NativeLayoutCause["kind"] = "mount"): void { this.begin({ kind }); this.finish(); }
  clear(): void { this.begin({ kind: "clear" }); this.finish(null); }
}
export function measureNativeStage(): PaneBounds | null {
  const stage = document.querySelector<HTMLElement>('[data-native-stage="active"]');
  if (!stage) return null;
  const r = stage.getBoundingClientRect();
  const x = Math.max(0, r.left), y = Math.max(0, r.top);
  const width = Math.max(0, Math.min(window.innerWidth, r.right) - x);
  const height = Math.max(0, Math.min(window.innerHeight, r.bottom) - y);
  return width && height ? { x, y, width, height } : null;
}
export const nativeLayout = new NativeLayoutCoordinator({
  embeddedLayoutBegin: (cause) => window.vunemi.embeddedLayoutBegin(cause),
  embeddedLayoutCommit: (epoch, bounds) => window.vunemi.embeddedLayoutCommit(epoch, bounds),
}, measureNativeStage);
