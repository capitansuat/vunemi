import { useEffect, useId, useRef, useState } from 'react';
import { t } from '@vunemi/i18n';
import type { EmbeddedTab } from '../../../shared/ipc.js';
import type { BrowserLibraryView } from '../../../shared/browser-experience.js';
import { addressKey, addressSuggestions, browserUIAPI, resolveBrowserAddress } from '../lib/browser-address.js';
import { NativeLayoutBoundary } from './NativeLayoutBoundary.js';
export function BrowserAddressBar({ tab }: { tab: EmbeddedTab | null }) {
  const [value, setValue] = useState(tab?.url === 'about:blank' ? '' : tab?.url ?? '');
  const [library, setLibrary] = useState<Pick<BrowserLibraryView, 'bookmarks' | 'history'>>({ bookmarks: [], history: [] });
  const [focused, setFocused] = useState(false), [dismissed, setDismissed] = useState(false);
  const [selected, setSelected] = useState(-1), [error, setError] = useState(false);
  const composing = useRef(false), editing = useRef(false), request = useRef(0);
  const listId = useId();
  const liveTab = useRef(tab?.id); liveTab.current = tab?.id;
  useEffect(() => { setValue(tab?.url === 'about:blank' ? '' : tab?.url ?? ''); setSelected(-1); setDismissed(true); setError(false); }, [tab?.id]);
  useEffect(() => { if (!editing.current) setValue(tab?.url === 'about:blank' ? '' : tab?.url ?? ''); setSelected(-1); setError(false); }, [tab?.url]);
  useEffect(() => {
    let alive = true; const seq = ++request.current;
    void browserUIAPI().browserLibrary(value).then(view => { if (alive && request.current === seq) setLibrary(view); }).catch(() => { if (alive) setLibrary({ bookmarks: [], history: [] }); });
    return () => { alive = false; };
  }, [value]);
  useEffect(() => browserUIAPI().onBrowserLibrary(view => { ++request.current; setLibrary(view); }), []);
  const suggestions = focused && !dismissed ? addressSuggestions(value, library) : [];
  const submit = async (text: string) => {
    const url = resolveBrowserAddress(text);
    if (!url) { setError(true); return; }
    setError(false); setDismissed(true); setSelected(-1);
    const target = tab?.id;
    try { if (target) await browserUIAPI().embeddedNavigate(target, url); else await browserUIAPI().embeddedOpen(url); }
    catch { if (liveTab.current === target) setError(true); }
  };
  return <NativeLayoutBoundary layoutKey={JSON.stringify([suggestions.length > 0])}>
    <div className="no-drag min-w-0 flex-1">
      <form onSubmit={event => { event.preventDefault(); if (!composing.current) void submit(value); }}>
        <input id="vunemi-address" aria-label={t('browser.address')} placeholder={t('browser.addressPlaceholder')}
          role="combobox" aria-autocomplete="list" aria-expanded={suggestions.length > 0} aria-controls={listId}
          aria-activedescendant={selected >= 0 && selected < suggestions.length ? `${listId}-${selected}` : undefined}
          title={error ? t('browser.addressInvalid') : undefined} aria-invalid={error} autoComplete="off" spellCheck={false} value={value}
          className="w-full min-w-0 rounded-md border border-line bg-surface-2 px-3 py-1.5 text-sm"
          onFocus={() => { editing.current = true; setFocused(true); }}
          onBlur={() => { editing.current = false; setFocused(false); setSelected(-1); }}
          onChange={event => { setValue(event.target.value); setSelected(-1); setDismissed(false); setError(false); }}
          onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
          onKeyDown={event => {
            const action = addressKey(event.key, selected, suggestions.length, composing.current || event.nativeEvent.isComposing || event.keyCode === 229, event.metaKey || event.ctrlKey || event.altKey);
            if (action.kind === 'none') return;
            event.preventDefault(); event.stopPropagation();
            if (action.kind === 'select') setSelected(action.index);
            if (action.kind === 'dismiss') { setDismissed(true); setSelected(-1); setError(false); }
            if (action.kind === 'submit') void submit(suggestions[action.index]?.url ?? value);
          }} />
      </form>
      {error && <div role="alert" className="sr-only">{t('browser.addressInvalid')}</div>}
      {suggestions.length > 0 && <div id={listId} role="listbox" aria-label={t('browser.suggestions')} style={{ height: 160, overflowY: 'auto' }}>
        {suggestions.map((visit, index) => <button type="button" key={visit.url} id={`${listId}-${index}`} role="option" aria-selected={selected === index}
          className="block w-full truncate px-2 py-1 text-left text-xs hover:bg-surface-2" onMouseDown={event => event.preventDefault()} onClick={() => void submit(visit.url)}>{visit.title || visit.url} <span className="text-muted">{visit.url}</span></button>)}
      </div>}
    </div>
  </NativeLayoutBoundary>;
}
