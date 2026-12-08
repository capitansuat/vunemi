import { useEffect } from 'react';
import { copyQuotedSource, isBrowserQuote } from '@vunemi/agent-core';
import { t } from '@vunemi/i18n';
import type { BrowserSelectionAction, BrowserSelectionDraft } from '../../../shared/browser-experience.js';
import { composerDrafts } from '../lib/composer-drafts.js';
import { useStore } from '../store.js';

const PROMPTS = {
  explain: 'browser.selectionExplainPrompt',
  translate: 'browser.selectionTranslatePrompt',
  note: 'browser.selectionNotePrompt',
  watch: 'browser.selectionWatchPrompt',
} as const;

/** Receipt validation is repeated by main on eventual send. Here, accept only
 * a matching host payload for the currently selected conversation. Page text
 * stays entirely in the quote; only our localized instruction enters the goal. */
export function stageBrowserSelection(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  const keys = Reflect.ownKeys(value);
  if (keys.some(key => typeof key !== 'string') || keys.slice().sort().join(',') !== 'action,quote,tabId,text,title,url') return false;
  if (Object.values(Object.getOwnPropertyDescriptors(value)).some(d => !('value' in d))) return false;
  const selection = value as BrowserSelectionDraft;
  if (typeof selection.tabId !== 'string' || !selection.tabId.length || selection.tabId.length > 256 || /[\u0000-\u001f]/u.test(selection.tabId)) return false;
  if (typeof selection.action !== 'string' || !Object.hasOwn(PROMPTS, selection.action)) return false;
  let quote;
  try { quote = copyQuotedSource(selection.quote); } catch { return false; }
  if (!isBrowserQuote(quote) || quote.url !== selection.url || quote.title !== selection.title || quote.text !== selection.text) return false;
  const sessionId = useStore.getState().sessions.current;
  if (quote.sessionId !== sessionId) return false;
  const instruction = t(PROMPTS[selection.action as BrowserSelectionAction], { url: quote.url });
  // The native menu action explicitly selects a new quote. Keep existing draft
  // prose/files/mentions and replace only the quote, never dispatch anything.
  composerDrafts.change(sessionId, 'text', current => current ? `${current}\n\n${instruction}` : instruction);
  composerDrafts.change(sessionId, 'quote', Object.freeze(quote));
  return true;
}

export function BrowserSelectionBridge() {
  useEffect(() => {
    if (typeof window.vunemi.onBrowserSelection !== 'function') return;
    let active = true;
    const off = window.vunemi.onBrowserSelection(value => { if (active) stageBrowserSelection(value); });
    return () => { active = false; off(); };
  }, []);
  return null;
}
