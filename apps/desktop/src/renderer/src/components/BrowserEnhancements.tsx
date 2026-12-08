import { useEffect, useRef, useState, type ReactNode } from 'react';
import { t, type MessageKey } from '@vunemi/i18n';
import type { EmbeddedTab } from '../../../shared/ipc.js';
import type { BrowserAction, BrowserDownload, BrowserFindResult, BrowserLibraryView, BrowserSiteRule, BrowserVisit, BrowserWorkspace } from '../../../shared/browser-experience.js';
import { browserOrigin, boundedZoom, browserUIAPI, enhancementLayoutKey, FIND_BAR_HEIGHT, LIBRARY_PANEL_HEIGHT, safeWebURL } from '../lib/browser-address.js';
import { NativeLayoutBoundary } from './NativeLayoutBoundary.js';
type Panel = 'bookmarks' | 'history' | 'closedTabs' | 'workspaces' | 'downloads' | 'site';
const panelKeys = { bookmarks: 'browser.bookmarks', history: 'browser.history', closedTabs: 'browser.recentlyClosed', workspaces: 'browser.workspaces', downloads: 'browser.downloads', site: 'browser.siteSettings' } as const satisfies Record<Panel, MessageKey>;
const downloadKeys = { progressing: 'browser.downloadProgressing', completed: 'browser.downloadCompleted', cancelled: 'browser.downloadCancelled', interrupted: 'browser.downloadInterrupted' } as const satisfies Record<BrowserDownload['state'], MessageKey>;
type Action = (action: BrowserAction) => void;
const empty: BrowserLibraryView = { bookmarks: [], history: [], closedTabs: [], workspaces: [], session: { tabs: [], activeUrl: null }, siteRules: [] };
const button = 'rounded px-2 py-1 text-xs hover:bg-surface-2 disabled:opacity-40';

/** Direct flex child of the browser pane: preferred 256px, but yields to fixed chrome.
 * Keep the body scrollable at the resulting height instead of clipping its controls. */
export function BrowserLibraryFrame({ header, children, onClose }: { header: ReactNode; children: ReactNode; onClose: () => void }) {
  return <section aria-label={t('browser.library')} className="flex flex-col border-b border-line"
    style={{ height: LIBRARY_PANEL_HEIGHT, maxHeight: LIBRARY_PANEL_HEIGHT, minHeight: 0, flex: `0 1 ${LIBRARY_PANEL_HEIGHT}px`, overflow: 'hidden' }}
    onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.stopPropagation(); onClose(); } }}>
    <div className="flex items-center gap-1 whitespace-nowrap px-2" style={{ height: 28, minHeight: 28, flexShrink: 0, overflowX: 'auto' }}>{header}</div>
    <div className="px-3 py-2" style={{ minHeight: 0, flex: '1 1 0px', overflowY: 'auto' }}>{children}</div>
  </section>;
}

/** Pure controls exported for focused behavior tests; no absolute-positioned native overlays. */
export function BrowserSiteControls({ origin, rule, pending = false, onAction }: { origin: string | null; rule?: BrowserSiteRule; pending?: boolean; onAction: Action }) {
  if (!origin || browserOrigin(origin) !== origin) return <p>{t('browser.siteUnavailable')}</p>;
  const current: BrowserSiteRule = rule?.origin === origin ? rule : { origin, agent: 'allow', downloads: 'allow' };
  return <div className="space-y-3">
    <p className="break-all text-sm" aria-label={t('browser.siteOrigin')}>{origin}</p>
    <p className="text-xs text-muted">{t('browser.siteScope')}</p>
    <label className="flex items-center gap-2 text-sm">{t('browser.agentAccess')}
      <select disabled={pending} value={current.agent} onChange={event => {
        const agent = event.target.value; if (agent === 'allow' || agent === 'block') onAction({ kind: 'site', ...current, agent });
      }}><option value="allow">{t('browser.agentAllowed')}</option><option value="block">{t('browser.agentBlocked')}</option></select>
    </label>
    <label className="flex items-center gap-2 text-sm">{t('browser.downloads')}
      <select disabled={pending} value={current.downloads} onChange={event => {
        const downloads = event.target.value; if (downloads === 'allow' || downloads === 'ask' || downloads === 'block') onAction({ kind: 'site', ...current, downloads });
      }}><option value="allow">{t('browser.downloadAllow')}</option><option value="ask">{t('browser.downloadAsk')}</option><option value="block">{t('browser.downloadBlock')}</option></select>
    </label>
    <button type="button" className={button} disabled={pending} onClick={() => onAction({ kind: 'site', origin, agent: 'allow', downloads: 'allow' })}>{t('browser.resetSite')}</button>
  </div>;
}
export function BrowserDownloadList({ downloads, onAction }: { downloads: BrowserDownload[]; onAction: Action }) {
  return <ul className="space-y-2">{downloads.length ? downloads.map(download => <li key={download.id} className="flex min-w-0 items-center gap-2 text-xs">
    <span className="min-w-0 flex-1 truncate" title={download.name}>{download.name}</span>
    <progress aria-label={download.name} max={download.total > 0 ? download.total : undefined} value={download.total > 0 ? Math.min(download.total, Math.max(0, download.received)) : undefined} />
    <span>{t(downloadKeys[download.state])}</span>
    {download.state === 'progressing' && <button className={button} type="button" aria-label={t('browser.cancelDownload')} onClick={() => onAction({ kind: 'cancel-download', id: download.id })}>{t('browser.cancelDownload')}</button>}
  </li>) : <li className="text-xs text-muted">{t('browser.empty')}</li>}</ul>;
}
export function BrowserFindControls({ tabId, text, result, onText, onAction, onClose, composition = { current: false } }: { tabId: string | null; text: string; result?: BrowserFindResult; onText: (text: string) => void; onAction: Action; onClose: () => void; composition?: { current: boolean } }) {
  const find = (forward: boolean) => { if (tabId && text.trim()) onAction({ kind: 'find', tabId, text: text.slice(0, 200), forward }); };
  return <form className="flex min-w-0 shrink-0 items-center gap-1 border-b border-line px-2" style={{ height: FIND_BAR_HEIGHT, minHeight: FIND_BAR_HEIGHT }} onSubmit={event => { event.preventDefault(); if (!composition.current) find(true); }}>
    <input autoFocus aria-label={t('browser.find')} placeholder={t('browser.find')} value={text} maxLength={200} disabled={!tabId} className="min-w-0 flex-1 bg-surface-2 px-2 text-sm" onChange={event => onText(event.target.value)} onCompositionStart={() => { composition.current = true; }} onCompositionEnd={() => { composition.current = false; }} onKeyDown={event => {
      if (composition.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
      if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); find(!event.shiftKey); }
    }} />
    <output aria-live="polite" className="text-xs">{result ? `${result.activeMatchOrdinal}/${result.matches}` : ''}</output>
    <button className={button} type="button" disabled={!tabId || !text.trim()} aria-label={t('browser.findPrevious')} onClick={() => find(false)}>↑</button>
    <button className={button} type="submit" disabled={!tabId || !text.trim()} aria-label={t('browser.findNext')}>↓</button>
    <button className={button} type="button" aria-label={t('browser.close')} onClick={onClose}>×</button>
  </form>;
}
export function BrowserWorkspaceControls({ workspaces, name, onName, onAction }: { workspaces: BrowserWorkspace[]; name: string; onName: (name: string) => void; onAction: Action }) {
  return <div>
    <div className="flex gap-1"><input aria-label={t('browser.workspaceName')} placeholder={t('browser.workspaceName')} value={name} maxLength={120} className="min-w-0 flex-1 bg-surface-2 px-2 text-sm" onChange={event => onName(Array.from(event.target.value).slice(0, 60).join(''))} />
      <button className={button} type="button" disabled={!name.trim()} onClick={() => { const value = Array.from(name.trim()).slice(0, 60).join(''); if (value) { onAction({ kind: 'save-workspace', name: value }); onName(''); } }}>{t('browser.saveWorkspace')}</button></div>
    <ul>{workspaces.map(workspace => <li className="flex items-center gap-1 text-xs" key={workspace.id}><span className="min-w-0 flex-1 truncate">{workspace.name}</span><button className={button} type="button" onClick={() => onAction({ kind: 'restore-workspace', id: workspace.id })}>{t('browser.restoreWorkspace')}</button><button className={button} type="button" onClick={() => onAction({ kind: 'delete-workspace', id: workspace.id })}>{t('browser.deleteWorkspace')}</button></li>)}</ul>
  </div>;
}
function Visits({ visits, restore = false, onAction }: { visits: BrowserVisit[]; restore?: boolean; onAction: Action }) {
  const safe = visits.filter(visit => safeWebURL(visit.url));
  return <ul>{safe.length ? safe.map(visit => <li key={visit.url + visit.at}><button className="block w-full truncate py-1 text-left text-xs hover:bg-surface-2" type="button" title={visit.url} onClick={() => onAction(restore ? { kind: 'restore', url: visit.url } : { kind: 'open', url: visit.url })}>{visit.title || visit.url}<span className="ml-2 text-muted">{visit.url}</span></button></li>) : <li className="text-xs text-muted">{t('browser.empty')}</li>}</ul>;
}
export function BrowserEnhancements({ tab }: { tab: EmbeddedTab | null }) {
  const [panel, setPanel] = useState<Panel | null>(null), [find, setFind] = useState(false), [text, setText] = useState('');
  const [library, setLibrary] = useState<BrowserLibraryView>(empty), [downloads, setDownloads] = useState<BrowserDownload[]>([]);
  const [query, setQuery] = useState(''), [name, setName] = useState(''), [error, setError] = useState(false), [sitePending, setSitePending] = useState(false);
  const mounted = useRef(true), findComposing = useRef(false), libraryRevision = useRef(0);
  const extra = tab as (EmbeddedTab & { findResult?: BrowserFindResult; zoom?: number }) | null;
  useEffect(() => {
    mounted.current = true; let alive = true, libraryEvent = false, downloadEvent = false;
    const offLibrary = browserUIAPI().onBrowserLibrary(view => { ++libraryRevision.current; libraryEvent = true; setLibrary(view); });
    const offDownloads = browserUIAPI().onBrowserDownloads(view => { downloadEvent = true; setDownloads(view); });
    void browserUIAPI().browserLibrary().then(view => { if (alive && !libraryEvent) setLibrary(view); }).catch(() => { if (mounted.current) setError(true); });
    void browserUIAPI().getBrowserDownloads().then(view => { if (alive && !downloadEvent) setDownloads(view); }).catch(() => { if (mounted.current) setError(true); });
    const openFind = () => setFind(true); window.addEventListener('vunemi:browser-find', openFind);
    return () => { alive = false; mounted.current = false; offLibrary(); offDownloads(); window.removeEventListener('vunemi:browser-find', openFind); };
  }, []);
  const action: Action = command => {
    setError(false); if (command.kind === 'site') setSitePending(true);
    void browserUIAPI().browserAction(command).then(async () => {
      if (!mounted.current || !['bookmark', 'restore', 'open', 'clear-history', 'site', 'save-workspace', 'restore-workspace', 'delete-workspace'].includes(command.kind)) return;
      const revision = ++libraryRevision.current;
      const view = await browserUIAPI().browserLibrary();
      if (mounted.current && libraryRevision.current === revision) setLibrary(view);
    }).catch(() => { if (mounted.current) setError(true); }).finally(() => { if (mounted.current) setSitePending(false); });
  };
  useEffect(() => {
    const id = find && tab ? tab.id : null; setText('');
    return () => { if (id) void browserUIAPI().browserAction({ kind: 'stop-find', tabId: id }).catch(() => {}); };
  }, [tab?.id, find]);
  const closeFind = () => { setFind(false); };
  const toggle = (next: Panel) => setPanel(previous => previous === next ? null : next);
  const origin = browserOrigin(tab?.url ?? '');
  const zoom = boundedZoom(extra?.zoom ?? 1);
  const bookmarked = !!tab && library.bookmarks.some(visit => safeWebURL(visit.url) === safeWebURL(tab.url));
  const filtered = (visits: BrowserVisit[]) => visits.filter(visit => `${visit.title} ${visit.url}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <NativeLayoutBoundary layoutKey={enhancementLayoutKey(panel, find)}>
    <div className="no-drag flex h-9 min-w-0 shrink-0 items-center gap-1 overflow-x-auto border-b border-line px-2">
      <button className={button} type="button" disabled={!origin} aria-label={t(bookmarked ? 'browser.removeBookmark' : 'browser.bookmarkPage')} aria-pressed={bookmarked} onClick={() => { if (tab) action({ kind: 'bookmark', tabId: tab.id }); }}>☆</button>
      <button className={button} type="button" aria-expanded={panel !== null} onClick={() => toggle('bookmarks')}>{t('browser.library')}</button>
      <button className={button} type="button" aria-expanded={find} disabled={!tab} onClick={() => setFind(value => !value)}>{t('browser.find')}</button>
      <button className={button} type="button" disabled={!tab || zoom <= .5} aria-label={t('browser.zoomOut')} onClick={() => { if (tab) action({ kind: 'zoom', tabId: tab.id, factor: boundedZoom(zoom - .1) }); }}>−</button>
      <button className={button} type="button" disabled={!tab} aria-label={t('browser.zoomReset')} onClick={() => { if (tab) action({ kind: 'zoom', tabId: tab.id, factor: 1 }); }}>{Math.round(zoom * 100)}%</button>
      <button className={button} type="button" disabled={!tab || zoom >= 2} aria-label={t('browser.zoomIn')} onClick={() => { if (tab) action({ kind: 'zoom', tabId: tab.id, factor: boundedZoom(zoom + .1) }); }}>+</button>
      <button className={button} type="button" aria-expanded={panel === 'downloads'} onClick={() => toggle('downloads')}>{t('browser.downloads')}</button>
      <button className={button} type="button" disabled={!origin} aria-expanded={panel === 'site'} onClick={() => toggle('site')}>{t('browser.siteSettings')}</button>
    </div>
    {find && <BrowserFindControls tabId={tab?.id ?? null} text={text} result={extra?.findResult} onText={setText} onAction={action} onClose={closeFind} composition={findComposing} />}
    {panel && <BrowserLibraryFrame onClose={() => setPanel(null)} header={<>
        {(['bookmarks', 'history', 'closedTabs', 'workspaces', 'downloads', 'site'] as const).map(kind => <button className={button} type="button" key={kind} aria-pressed={panel === kind} onClick={() => setPanel(kind)}>{t(panelKeys[kind])}</button>)}
        <button className={button} type="button" aria-label={t('browser.close')} onClick={() => setPanel(null)}>×</button>
      </>}>
        {error && <p role="alert" className="text-xs text-danger">{t('browser.actionFailed')}</p>}
        {(['bookmarks', 'history', 'closedTabs'] as Panel[]).includes(panel) && <>
          <input aria-label={t('browser.filterLibrary')} placeholder={t('browser.filterLibrary')} className="mb-2 w-full bg-surface-2 px-2 text-sm" value={query} onChange={event => setQuery(event.target.value)} />
          {panel === 'history' && <button className={button} type="button" disabled={!library.history.length} onClick={() => action({ kind: 'clear-history' })}>{t('browser.clearHistory')}</button>}
          <Visits visits={filtered(panel === 'bookmarks' ? library.bookmarks : panel === 'history' ? library.history : library.closedTabs)} restore={panel === 'closedTabs'} onAction={action} />
        </>}
        {panel === 'workspaces' && <BrowserWorkspaceControls workspaces={library.workspaces} name={name} onName={setName} onAction={action} />}
        {panel === 'downloads' && <BrowserDownloadList downloads={downloads} onAction={action} />}
        {panel === 'site' && <BrowserSiteControls origin={origin} rule={library.siteRules.find(rule => rule.origin === origin)} pending={sitePending} onAction={action} />}
    </BrowserLibraryFrame>}
    {!panel && error && <span className="sr-only" role="alert">{t('browser.actionFailed')}</span>}
  </NativeLayoutBoundary>;
}
