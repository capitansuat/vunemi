/** Human address entry only. The IPC/page navigation guard remains authoritative. */
export function addressForNavigation(value: string): string {
  const text = value.trim();
  if (!text) return '';
  if (/^[\w.-]+:\d+(?:[/?#]|$)/.test(text)) return `https://${text}`;
  return /^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`;
}
const MIN_BROWSER_SHARE = 30;
const MAX_BROWSER_SHARE = 76;
export const clampShare = (share: number) => Math.min(MAX_BROWSER_SHARE, Math.max(MIN_BROWSER_SHARE, share));
export const browserShare = (width: number, total: number) => clampShare(total > 0 ? width / total * 100 : 46);
export function resizeWithKey(share: number, key: string, shift: boolean): number {
  const step = shift ? 10 : 2;
  return clampShare(key === 'Home' ? MIN_BROWSER_SHARE : key === 'End' ? MAX_BROWSER_SHARE : key === 'ArrowLeft' ? share + step : key === 'ArrowRight' ? share - step : share);
}
type Bounds = { x: number; y: number; width: number; height: number };
/** Position can change without a ResizeObserver notification (scroll, sibling layout).
 * Sample while mounted, sending IPC only when geometry changes. No native-view animation. */
export function trackStageBounds(el: HTMLElement, report: (bounds: Bounds | null) => void, env = {
  target: window as EventTarget,
  request: (cb: FrameRequestCallback) => requestAnimationFrame(cb),
  cancel: (id: number) => cancelAnimationFrame(id),
}): () => void {
  let disposed = false;
  let last = '';
  let frame = 0;
  const measure = () => {
    if (disposed) return;
    const r = el.getBoundingClientRect();
    const bounds = { x: r.left, y: r.top, width: Math.max(0, r.width), height: Math.max(0, r.height) };
    const key = JSON.stringify(bounds);
    if (key !== last) { last = key; report(bounds.width && bounds.height ? bounds : null); }
  };
  const tick = () => { if (disposed) return; measure(); frame = env.request(tick); };
  measure();
  frame = env.request(tick);
  env.target.addEventListener('resize', measure);
  env.target.addEventListener('scroll', measure, true);
  return () => {
    disposed = true;
    env.cancel(frame);
    env.target.removeEventListener('resize', measure);
    env.target.removeEventListener('scroll', measure, true);
    report(null);
  };
}

/** Pixel tracks make the divider's ARIA value describe the actual bounded
 * allocation, rather than the requested fraction before minmax floors. */
export function workspaceSplit(share: number, stacked: boolean, width: number, height: number) {
  const total = Math.max(1, (stacked ? height : width) - 9);
  const minChat = Math.min(stacked ? 180 : 300, total / 2);
  const minBrowser = Math.min(stacked ? 180 : 320, total / 2);
  // Input bounds and pixel floors apply to both the current allocation and
  // its advertised endpoints. Physical pane floors alone can expose values
  // that neither Home/End nor pointer input can reach on a wide workspace.
  const allocate = (request: number) => Math.min(total - minChat, Math.max(minBrowser, total * clampShare(request) / 100));
  const browser = allocate(share);
  return { chat: total - browser, browser, percent: browser / total * 100,
    min: Math.round(allocate(MIN_BROWSER_SHARE) / total * 100),
    max: Math.round(allocate(MAX_BROWSER_SHARE) / total * 100) };
}
