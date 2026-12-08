import { randomUUID } from 'node:crypto';
import { copyQuotedSource, isBrowserQuote, validQuotedSource, type BrowserQuote } from '@vunemi/agent-core';
import type { BrowserSelection } from '../shared/browser-experience.js';
import { safeBrowserUrl } from './browser-library.js';

/** Native editable/password filters run before this boundary. It accepts only
 * their exact bounded selection shape; no editable-field or authority metadata. */
export class BrowserSelectionReceipts {
  private readonly receipts = new Map<string, BrowserQuote>();
  create(input: BrowserSelection, sessionId: string): BrowserQuote | null {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    const proto = Object.getPrototypeOf(input);
    if (proto !== Object.prototype && proto !== null) return null;
    const keys = Reflect.ownKeys(input);
    if (keys.some(key => typeof key !== 'string') || keys.slice().sort().join(',') !== 'action,tabId,text,title,url') return null;
    if (Object.values(Object.getOwnPropertyDescriptors(input)).some(d => !('value' in d))) return null;
    if (typeof input.tabId !== 'string' || !input.tabId.length || input.tabId.length > 256 || /[\u0000-\u001f]/u.test(input.tabId)) return null;
    if (!['explain', 'translate', 'note', 'watch'].includes(input.action) || typeof input.url !== 'string' || input.url.length > 2048) return null;
    // Never turn an auth fragment into an apparently innocuous receipt by
    // silently dropping it. Host can supply an already safe source URL.
    try { if (new URL(input.url).hash) return null; } catch { return null; }
    const url = safeBrowserUrl(input.url);
    if (!url) return null;
    const quote: BrowserQuote = { version: 1, kind: 'browser', selectionId: randomUUID(), sessionId, url, title: input.title, text: input.text };
    if (!validQuotedSource(quote)) return null;
    this.receipts.set(quote.selectionId, Object.freeze(quote));
    while (this.receipts.size > 100) this.receipts.delete(this.receipts.keys().next().value!);
    return { ...quote };
  }
  lookup(selectionId: string, sessionId: string): BrowserQuote | null {
    const stored = this.receipts.get(selectionId);
    if (!stored || stored.sessionId !== sessionId) return null;
    const copy = copyQuotedSource(stored);
    return isBrowserQuote(copy) ? copy : null;
  }
  clear(): void { this.receipts.clear(); }
}
