import type { BrowserAction, BrowserDownload, BrowserLibraryView, BrowserVisit } from '../../../shared/browser-experience.js';

/** Navigation guards in the host remain authoritative. Never turn a refused scheme into a search. */
export function resolveBrowserAddress(input: string): string | null {
  if (/[\u0000-\u001f\u007f]/.test(input)) return null;
  const value = input.trim();
  if (!value || value.length > 8192) return null;
  const explicit = /^[a-z][a-z\d+.-]*:/i.test(value);
  const hostPort = /^(?:localhost|(?:[a-z\d-]+\.)+[a-z\d-]+):\d+(?:[/?#]|$)/i.test(value);
  if (explicit && !hostPort) {
    if (!/^https?:\/\//i.test(value)) return null;
    return safeWebURL(value);
  }
  if (!/\s/.test(value) && value.includes('@')) return null;
  const host = value.split(/[/?#]/, 1)[0]!;
  if (!/\s/.test(value) && (host === 'localhost' || hostPort || /^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z\d-]{2,}(?::\d+)?$/i.test(host) || /^\[[a-f\d:]+\](?::\d+)?$/i.test(host))) {
    return safeWebURL(`https://${value}`);
  }
  // Explicit URL-looking but malformed input is not ordinary search text.
  if (value.startsWith('//') || value.includes('://')) return null;
  return `https://duckduckgo.com/?q=${encodeURIComponent(value)}`;
}
export function safeWebURL(value: string): string | null {
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  try {
    const u = new URL(value);
    return /^https?:$/.test(u.protocol) && !!u.hostname && !u.username && !u.password ? u.href : null;
  } catch { return null; }
}
export function browserOrigin(value: string): string | null {
  const url = safeWebURL(value); return url ? new URL(url).origin : null;
}
export function addressSuggestions(query: string, library: Pick<BrowserLibraryView, 'bookmarks' | 'history'>, limit = 6): BrowserVisit[] {
  const q = query.trim().toLocaleLowerCase(); if (!q) return [];
  const seen = new Set<string>(); const result: BrowserVisit[] = [];
  for (const visit of [...library.bookmarks, ...library.history]) {
    const url = safeWebURL(visit.url);
    if (!url || seen.has(url) || !`${visit.title} ${url}`.toLocaleLowerCase().includes(q)) continue;
    seen.add(url); result.push({ ...visit, url });
    if (result.length >= Math.max(1, Math.min(6, limit))) break;
  }
  return result;
}
export type AddressKeyResult = { kind: 'none' } | { kind: 'dismiss' } | { kind: 'select'; index: number } | { kind: 'submit'; index: number };
export function addressKey(key: string, selected: number, count: number, composing = false, modified = false): AddressKeyResult {
  if (composing || modified) return { kind: 'none' };
  if (key === 'Escape') return { kind: 'dismiss' };
  if (key === 'Enter') return { kind: 'submit', index: selected >= 0 && selected < count ? selected : -1 };
  if (count && (key === 'ArrowDown' || key === 'ArrowUp')) return { kind: 'select', index: key === 'ArrowDown' ? (selected + 1) % count : (selected <= 0 ? count - 1 : selected - 1) };
  return { kind: 'none' };
}
export function boundedZoom(factor: number): number { return Number.isFinite(factor) ? Math.min(2, Math.max(.5, Math.round(factor * 100) / 100)) : 1; }
/** Content, query, progress and panel kind never enter this key: panel geometry is identical. */
export function enhancementLayoutKey(panel: string | null, find: boolean): string { return JSON.stringify([panel !== null, find]); }
export const LIBRARY_PANEL_HEIGHT = 256;
export const FIND_BAR_HEIGHT = 44;
export interface BrowserUIAPI {
  browserLibrary(query?: string): Promise<BrowserLibraryView>;
  browserAction(action: BrowserAction): Promise<void>;
  onBrowserLibrary(fn: (view: BrowserLibraryView) => void): () => void;
  getBrowserDownloads(): Promise<BrowserDownload[]>;
  onBrowserDownloads(fn: (downloads: BrowserDownload[]) => void): () => void;
  embeddedOpen(url: string): Promise<void>;
  embeddedNavigate(id: string, url: string): Promise<void>;
}
/** Structural subset of the shared preload contract; no runtime fallback. */
export function browserUIAPI(): BrowserUIAPI { return window.vunemi; }
