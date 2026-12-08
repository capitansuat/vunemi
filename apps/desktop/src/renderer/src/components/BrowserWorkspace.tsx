import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { MessageSquare } from 'lucide-react';
import { NativeLayoutBoundary } from './NativeLayoutBoundary.js';
import { t } from '@vunemi/i18n';
import { browserShare, resizeWithKey, workspaceSplit } from '../lib/browser-layout.js';

/** Local layout state: focusing the browser never changes task/control ownership. */
export function BrowserWorkspace({ enabled, children, renderBrowser }: {
  enabled: boolean; children: ReactNode;
  renderBrowser: (expanded: boolean, toggle: () => void) => ReactNode;
}) {
  const workspace = useRef<HTMLDivElement>(null);
  const [share, setShare] = useState(46);
  const [expanded, setExpanded] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [stacked, setStacked] = useState(false);
  const [size, setSize] = useState({ width: 1000, height: 560 });
  const focusAfterCommit = useRef('');
  const split = workspaceSplit(share, stacked, size.width, size.height);
  const toggle = () => {
    focusAfterCommit.current = expanded ? '[role="separator"]' : '#vunemi-address';
    setExpanded(!expanded);
  };
  useLayoutEffect(() => {
    const el = workspace.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setStacked(rect.width < 760);
      setSize({ width: rect.width, height: rect.height });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (!enabled) window.vunemi.embeddedLayoutDrag(false);
    return () => window.vunemi.embeddedLayoutDrag(false);
  }, [enabled]);
  useLayoutEffect(() => {
    if (!focusAfterCommit.current) return;
    workspace.current?.querySelector<HTMLElement>(focusAfterCommit.current)?.focus({ preventScroll: true });
    focusAfterCommit.current = '';
  }, [expanded]);
  const endDrag = () => {
    window.vunemi.embeddedLayoutDrag(false);
    setDragging(false);
  };
  return <div ref={workspace} className={`browser-workspace ${enabled ? 'is-open' : ''} ${dragging ? 'is-resizing' : ''} ${enabled && expanded ? 'is-focused' : ''}`}
    style={enabled ? expanded
      ? { gridTemplateColumns: '44px 0 minmax(0, 1fr)' }
      : stacked ? { gridTemplateColumns: 'minmax(0, 1fr)', gridTemplateRows: `${split.chat}px 9px minmax(0, 1fr)` }
      : { gridTemplateColumns: `${split.chat}px 9px minmax(0, 1fr)` }
      : undefined}>
    <NativeLayoutBoundary cause="workspace" layoutKey={JSON.stringify([enabled, expanded, Math.round(split.chat), stacked, Math.round(size.width), Math.round(size.height)])}>
    {enabled && expanded && <button type="button" className="browser-return no-drag" aria-label={t('pane.restore')} title={t('pane.restore')}
      onClick={() => { focusAfterCommit.current = '[role="separator"]'; setExpanded(false); }}><MessageSquare size={18} /></button>}
    <div className="browser-chat" hidden={enabled && expanded}>{children}</div>
    {enabled && <>
      <div role="separator" tabIndex={expanded ? -1 : 0} aria-label={t('pane.resize')} aria-orientation={stacked && !expanded ? "horizontal" : "vertical"}
        aria-controls="vunemi-browser" aria-valuemin={split.min} aria-valuemax={split.max} aria-valuenow={Math.round(split.percent)}
        className={`browser-divider no-drag ${stacked && !expanded ? 'is-horizontal' : ''}`}
        aria-hidden={expanded || undefined}
        onDoubleClick={() => { setShare(46); setExpanded(false); }}
        onKeyDown={e => {
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
          e.preventDefault(); setExpanded(false); setShare(resizeWithKey(split.percent, e.key === 'ArrowUp' ? 'ArrowLeft' : e.key === 'ArrowDown' ? 'ArrowRight' : e.key, e.shiftKey));
        }}
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); window.vunemi.embeddedLayoutDrag(true); setDragging(true); }}
        onPointerMove={e => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const rect = workspace.current!.getBoundingClientRect();
          setExpanded(false); setShare(browserShare(stacked ? rect.bottom - e.clientY : rect.right - e.clientX, stacked ? rect.height : rect.width));
        }}
        onPointerUp={e => { endDrag(); if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); }}
        onLostPointerCapture={endDrag} onPointerCancel={endDrag}
      ><span /></div>
      {renderBrowser(expanded, toggle)}
    </>}
    </NativeLayoutBoundary>
  </div>;
}
