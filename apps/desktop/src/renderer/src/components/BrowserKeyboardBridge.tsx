import { useEffect } from 'react';
import { browserShortcut, type BrowserShortcut } from '../../../shared/browser-shortcuts.js';
import { useStore } from '../store.js';
import { platformNow } from '../lib/platform.js';
/** Only deliberate browser shortcuts; composer editing and approval shortcuts retain their owners. */
export function BrowserKeyboardBridge() {
  useEffect(() => {
    const run = async (shortcut: BrowserShortcut) => {
      const state = useStore.getState();
      if (state.view !== 'chat' || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const id = state.embedded.activeId, tab = state.embedded.tabs.find(tab => tab.id === id);
      try {
        if (shortcut === 'address') { state.setPaneOpen(true); requestAnimationFrame(() => document.getElementById('vunemi-address')?.focus()); }
        else if (shortcut === 'new-tab') { state.setPaneOpen(true); await window.vunemi.embeddedOpen('about:blank'); requestAnimationFrame(() => document.getElementById('vunemi-address')?.focus()); }
        else if (shortcut === 'restore-tab') { state.setPaneOpen(true); await window.vunemi.browserAction({kind:'restore'}); }
        else if (shortcut === 'close-tab' && id) await window.vunemi.embeddedClose(id);
        else if (shortcut === 'find' && id) { state.setPaneOpen(true); window.dispatchEvent(new CustomEvent('vunemi:browser-find')); }
        else if (id && tab && shortcut.startsWith('zoom-')) {
          const factor = shortcut === 'zoom-reset' ? 1 : Math.min(2,Math.max(.5,(tab.zoom ?? 1)+(shortcut === 'zoom-in' ? .1 : -.1)));
          await window.vunemi.browserAction({kind:'zoom',tabId:id,factor});
        }
      } catch { /* An empty recently-closed list or a stale tab is a harmless no-op for a shortcut. */ }
    };
    const key = (event: KeyboardEvent) => {
      if (!event.isTrusted || event.defaultPrevented) return;
      const state = useStore.getState();
      const shortcut = browserShortcut({key:event.key,meta:event.metaKey,control:event.ctrlKey,alt:event.altKey,shift:event.shiftKey},platformNow()?.id ?? 'darwin');
      if (!shortcut) return;
      const inBrowser = event.target instanceof Element && !!event.target.closest('#vunemi-browser');
      // Address/new-tab are explicit app commands; editing/find/close stay in the browser.
      if (!inBrowser && !(['address','new-tab','restore-tab'].includes(shortcut) && state.paneOpen)) return;
      if (state.view !== 'chat' || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      event.preventDefault(); void run(shortcut);
    };
    window.addEventListener('keydown',key);
    const off = typeof window.vunemi.onBrowserShortcut === 'function' ? window.vunemi.onBrowserShortcut(shortcut => { void run(shortcut); }) : undefined;
    return () => { window.removeEventListener('keydown',key); off?.(); };
  }, []);
  return null;
}
