import type { BrowserAction } from '../shared/browser-experience.js';
const invalid = (): never => { throw new Error('Invalid browser action.'); };
function string(value: unknown, max: number, empty = false): string {
  if (typeof value !== 'string' || value.length > max || (!empty && !value.trim()) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value)) return invalid();
  return value;
}
const id = (value: unknown): string => { const result = string(value, 256); return /^[\w.-]+$/u.test(result) ? result : invalid(); };
function url(value: unknown): string {
  const result = string(value, 4096);
  let parsed: URL; try { parsed = new URL(result); } catch { return invalid(); }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return invalid();
  return result;
}
export function browserLibraryQuery(value: unknown): string { return value === undefined ? '' : string(value, 200, true).trim(); }
/** Exact shapes only. Native page renderers never receive this API. */
export function parseBrowserAction(value: unknown): BrowserAction {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return invalid();
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(value).some(key => typeof key !== 'string') || Object.values(descriptors).some(d => !('value' in d))) return invalid();
  const a = value as Record<string, unknown>;
  const keys = Object.keys(a);
  const exact = (...allowed: string[]) => { if (keys.some(key => !allowed.includes(key))) invalid(); };
  switch (a.kind) {
    case 'bookmark': case 'retry': case 'stop-find': exact('kind', 'tabId'); return { kind: a.kind, tabId: id(a.tabId) };
    case 'open': exact('kind', 'url'); return { kind: 'open', url: url(a.url) };
    case 'restore': exact('kind', 'url'); return { kind: 'restore', ...(a.url === undefined ? {} : { url: url(a.url) }) };
    case 'clear-history': exact('kind'); return { kind: 'clear-history' };
    case 'site': {
      exact('kind', 'origin', 'agent', 'downloads'); const origin = url(a.origin);
      if (new URL(origin).origin !== origin || (a.agent !== 'allow' && a.agent !== 'block') || (a.downloads !== 'allow' && a.downloads !== 'ask' && a.downloads !== 'block')) return invalid();
      return { kind: 'site', origin, agent: a.agent, downloads: a.downloads };
    }
    case 'find': {
      exact('kind', 'tabId', 'text', 'forward'); if (a.forward !== undefined && typeof a.forward !== 'boolean') return invalid();
      return { kind: 'find', tabId: id(a.tabId), text: string(a.text, 200, true), ...(a.forward === undefined ? {} : { forward: a.forward as boolean }) };
    }
    case 'zoom': exact('kind', 'tabId', 'factor'); if (typeof a.factor !== 'number' || !Number.isFinite(a.factor) || a.factor < .5 || a.factor > 2) return invalid(); return { kind: 'zoom', tabId: id(a.tabId), factor: a.factor };
    case 'cancel-download': exact('kind', 'id'); return { kind: 'cancel-download', id: id(a.id) };
    case 'save-workspace': {
      exact('kind', 'name');
      const name = string(a.name, 120).trim();
      if ([...name].length > 60) return invalid();
      return { kind: 'save-workspace', name };
    }
    case 'restore-workspace': case 'delete-workspace': exact('kind', 'id'); return { kind: a.kind, id: id(a.id) };
    default: return invalid();
  }
}
