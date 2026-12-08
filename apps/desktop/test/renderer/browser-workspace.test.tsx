import { beforeEach, expect, it, vi } from 'vitest';
import { BrowserWorkspace } from '../../src/renderer/src/components/BrowserWorkspace.js';
import { BrowserAddressBar } from '../../src/renderer/src/components/BrowserAddressBar.js';
import { BrowserPane } from '../../src/renderer/src/components/BrowserPane.js';
import { setLocale } from '@vunemi/i18n';
const hooks = vi.hoisted(() => ({ values: [] as any[], index: 0, effects: [] as Array<() => any>, state: {} as any, element: null as any }));
vi.mock('react', async load => ({ ...await load<typeof import('react')>(),
  useId: () => 'address-test-list',
  useState: (initial: any) => { const i = hooks.index++; if (!(i in hooks.values)) hooks.values[i] = initial; return [hooks.values[i], (v: any) => hooks.values[i] = typeof v === 'function' ? v(hooks.values[i]) : v]; },
  useRef: (initial: any) => {
    const i = hooks.index++; if (!(i in hooks.values)) hooks.values[i] = { current: initial === null ? hooks.element : initial };
    return hooks.values[i];
  }, useEffect: () => {}, useLayoutEffect: (fn: () => any) => hooks.effects.push(fn),
}));
vi.mock('../../src/renderer/src/store.js', () => ({ useStore: (pick?: any) => pick ? pick(hooks.state) : hooks.state }));
function nodes(node: any): any[] { return !node || typeof node !== 'object' ? [] : [node, ...[node.props?.children].flat(Infinity).flatMap(nodes)]; }
function render(fn: () => any) { hooks.index = 0; return fn(); }
beforeEach(() => {
  hooks.values = []; hooks.effects = []; hooks.element = null; setLocale('en');
  hooks.state = { embedded: { tabs: [], activeId: null, signIn: { browser: null, waiting: null } }, setPaneOpen: vi.fn(), runs: [], running: false };
  vi.stubGlobal('window', { vunemi: { embeddedNavigate: vi.fn(async () => {}), embeddedOpen: vi.fn(async () => {}), embeddedBounds: vi.fn(), embeddedLayoutDrag: vi.fn(), embeddedLayoutBegin: vi.fn(() => 1), embeddedLayoutCommit: vi.fn(() => true), onEmbeddedLayoutInvalidated: vi.fn(() => () => {}) } });
  vi.stubGlobal('document', { activeElement: { blur: vi.fn() } });
});
it('restores the adjusted split after focus and allows keyboard resizing without hiding chat', () => {
  let expanded = false; let toggle = () => {};
  const draw = () => render(() => BrowserWorkspace({ enabled: true, children: <main>Chat</main>, renderBrowser: (value, action) => { expanded = value; toggle = action; return <aside>Browser</aside>; } }));
  let tree = draw();
  const divider = () => nodes(tree).find(n => n.props.role === 'separator');
  divider().props.onKeyDown({ key: 'ArrowLeft', shiftKey: true, preventDefault: vi.fn() });
  tree = draw(); expect(divider().props['aria-valuenow']).toBe(56);
  toggle(); tree = draw(); expect(expanded).toBe(true); expect(tree.props.style.gridTemplateColumns).toBe('44px 0 minmax(0, 1fr)');
  expect(nodes(tree).find(n => n.props.className === 'browser-chat').props.hidden).toBe(true);
  expect(nodes(tree).find(n => n.props.className === 'browser-return no-drag').props['aria-label']).toBe('Restore split view');
  expect(nodes(tree).some(n => n.type === 'main')).toBe(true);
  toggle(); tree = draw(); expect(expanded).toBe(false); expect(divider().props['aria-valuenow']).toBe(56);
});
it('offers visible accessible browser controls and a focusable empty-state action', () => {
  const tree = render(() => BrowserPane({ expanded: false, onToggleExpand: vi.fn() }));
  const labels = nodes(tree).filter(n => n.type === 'button').map(n => n.props['aria-label']);
  expect(labels).toContain('Focus browser'); expect(labels).toContain('New tab');
  expect(nodes(tree).some(n => n.type === 'button' && n.props.children?.some?.((c: any) => c === 'Start browsing'))).toBe(true);
});
it('submits a bare domain from the toolbar through the existing navigation IPC', async () => {
  const pane = render(() => BrowserPane());
  const toolbarNode = nodes(pane).find(n => typeof n.type === 'function' && n.props.signInBrowser !== undefined);
  const toolbar = render(() => toolbarNode.type(toolbarNode.props));
  const addressNode = nodes(toolbar).find(n => n.type === BrowserAddressBar);
  expect(addressNode).toBeDefined();
  expect(addressNode.props.tab).toBeNull();
  const draw = () => render(() => addressNode.type(addressNode.props));
  hooks.values = [];
  let tree = draw(); nodes(tree).find(n => n.type === 'input').props.onChange({ target: { value: 'example.com/path' } });
  tree = draw(); nodes(tree).find(n => n.type === 'form').props.onSubmit({ preventDefault: vi.fn() });
  await Promise.resolve(); expect(window.vunemi.embeddedOpen).toHaveBeenCalledWith('https://example.com/path');
});
it('supports vertical resizing at narrow widths', () => {
  const tree = render(() => BrowserWorkspace({ enabled: true, children: <main />, renderBrowser: () => <aside /> }));
  const separator = nodes(tree).find(n => n.props.role === 'separator');
  separator.props.onKeyDown({ key: 'ArrowUp', shiftKey: false, preventDefault: vi.fn() });
  const next = render(() => BrowserWorkspace({ enabled: true, children: <main />, renderBrowser: () => <aside /> }));
  expect(nodes(next).find(n => n.props.role === 'separator').props['aria-valuenow']).toBe(48);
});

it('stacks at the 880px window with a 232px sidebar, tracks width changes and disconnects', () => {
  let width = 880 - 232;
  hooks.element = { getBoundingClientRect: () => ({ width, height: 700, right: width, bottom: 700 }) };
  let notify = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { notify = callback; } observe() {} disconnect = disconnect; });
  const draw = () => render(() => BrowserWorkspace({ enabled: true, children: <main />, renderBrowser: () => <aside /> }));
  draw(); const cleanup = hooks.effects[0]!();
  let tree = draw();
  expect(tree.props.style.gridTemplateColumns).toBe('minmax(0, 1fr)');
  expect(nodes(tree).find(n => n.props.role === 'separator').props['aria-orientation']).toBe('horizontal');
  width = 1000; notify(); tree = draw();
  expect(tree.props.style.gridTemplateColumns).toMatch(/px 9px minmax\(0, 1fr\)/);
  cleanup(); expect(disconnect).toHaveBeenCalledOnce();
});
it('drags the divider with pointer capture and ends resizing on cancellation', () => {
  hooks.element = { getBoundingClientRect: () => ({ width: 1000, right: 1000 }) };
  const draw = () => render(() => BrowserWorkspace({ enabled: true, children: <main />, renderBrowser: () => <aside /> }));
  const target = { setPointerCapture: vi.fn(), hasPointerCapture: () => true, releasePointerCapture: vi.fn() };
  let tree = draw(); let separator = nodes(tree).find(n => n.props.role === 'separator');
  separator.props.onPointerDown({ pointerId: 1, currentTarget: target });
  separator.props.onPointerMove({ pointerId: 1, clientX: 400, currentTarget: target });
  tree = draw(); separator = nodes(tree).find(n => n.props.role === 'separator');
  expect(separator.props['aria-valuenow']).toBe(60);
  expect(tree.props.className).toContain('is-resizing');
  separator.props.onPointerCancel(); tree = draw();
  expect(tree.props.className).not.toContain('is-resizing');
});
it('moves keyboard focus from the removed rail to the restored divider after commit', () => {
  const focus = vi.fn();
  hooks.element = { getBoundingClientRect: () => ({ width: 648, height: 560 }), querySelector: vi.fn(() => ({ focus })) };
  let toggle = () => {};
  const draw = () => render(() => BrowserWorkspace({ enabled: true, children: <main />, renderBrowser: (_, action) => { toggle = action; return <aside />; } }));
  draw(); toggle();
  let tree = draw();
  nodes(tree).find(n => n.props.className === 'browser-return no-drag').props.onClick();
  expect(focus).not.toHaveBeenCalled();
  tree = draw(); hooks.effects.at(-1)!();
  expect(hooks.element.querySelector).toHaveBeenCalledWith('[role="separator"]');
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
});

it('exposes reachable Home/End and pointer endpoints in the wide divider ARIA range', () => {
  hooks.element = { getBoundingClientRect: () => ({ width: 1600, height: 560, right: 1600 }) };
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const draw = () => render(() => BrowserWorkspace({ enabled: true, children: <main />, renderBrowser: () => <aside /> }));
  draw(); hooks.effects[0]!();
  let tree = draw();
  const separator = () => nodes(tree).find(n => n.props.role === 'separator');
  expect([separator().props['aria-valuemin'], separator().props['aria-valuemax']]).toEqual([30, 76]);
  for (const [key, limit] of [['Home', 'aria-valuemin'], ['End', 'aria-valuemax']]) {
    separator().props.onKeyDown({ key, shiftKey: false, preventDefault: vi.fn() }); tree = draw();
    expect(separator().props['aria-valuenow']).toBe(separator().props[limit!]);
  }
  const target = { hasPointerCapture: () => true };
  for (const [clientX, limit] of [[2000, 'aria-valuemin'], [-400, 'aria-valuemax']] as const) {
    separator().props.onPointerMove({ pointerId: 1, clientX, currentTarget: target }); tree = draw();
    expect(separator().props['aria-valuenow']).toBe(separator().props[limit]);
  }
});

it('keeps the native layout identity stable for page loading and ordinary store updates', () => {
  const tab = { id: 'a', url: 'https://example.com', title: 'Before', loading: true };
  hooks.state.embedded.tabs = [tab]; hooks.state.embedded.activeId = 'a';
  const draw = () => render(() => BrowserPane());
  const key = (tree: any) => nodes(tree).find(n => n.props.layoutKey !== undefined).props.layoutKey;
  const initial = key(draw());
  tab.title = 'After'; tab.loading = false; tab.url = 'https://example.com/next';
  hooks.state.engine = { state: 'ready' };
  expect(key(draw())).toBe(initial);
  hooks.state.running = true;
  expect(key(draw())).not.toBe(initial);
});
it('does not hide the page merely for divider pointer capture, but fences a changed split', () => {
  hooks.element = { getBoundingClientRect: () => ({ width: 1000, right: 1000 }) };
  const draw = () => render(() => BrowserWorkspace({ enabled: true, children: <main />, renderBrowser: () => <aside /> }));
  const key = (tree: any) => nodes(tree).find(n => n.props.layoutKey !== undefined).props.layoutKey;
  const target = { setPointerCapture: vi.fn(), hasPointerCapture: () => true };
  const initial = draw(); const originalKey = key(initial);
  nodes(initial).find(n => n.props.role === 'separator').props.onPointerDown({ pointerId: 1, currentTarget: target });
  const captured = draw(); expect(key(captured)).toBe(originalKey);
  nodes(captured).find(n => n.props.role === 'separator').props.onPointerMove({ pointerId: 1, clientX: 400, currentTarget: target });
  expect(key(draw())).not.toBe(originalKey);
});

it('does not fence ResizeObserver subpixel noise that leaves the native rectangle unchanged', () => {
  let width = 1000.1, height = 700.1;
  hooks.element = { getBoundingClientRect: () => ({ width, height, right: width, bottom: height }) };
  let notify = () => {};
  vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { notify = callback; } observe() {} disconnect() {} });
  const draw = () => render(() => BrowserWorkspace({ enabled: true, children: <main />, renderBrowser: () => <aside /> }));
  const key = (tree: any) => nodes(tree).find(n => n.props.layoutKey !== undefined).props.layoutKey;
  draw(); hooks.effects[0]!(); const previous = key(draw());
  width = 1000.2; height = 700.2; notify();
  expect(key(draw())).toBe(previous);
});

it('brackets pointer resizing with a native gesture fence and releases on lost capture', () => {
  hooks.element = { getBoundingClientRect: () => ({ width: 1000, right: 1000 }) };
  const tree = render(() => BrowserWorkspace({ enabled: true, children: <main />, renderBrowser: () => <aside /> }));
  const separator = nodes(tree).find(n => n.props.role === 'separator');
  separator.props.onPointerDown({ pointerId: 1, currentTarget: { setPointerCapture: vi.fn() } });
  expect(window.vunemi.embeddedLayoutDrag).toHaveBeenLastCalledWith(true);
  separator.props.onLostPointerCapture();
  expect(window.vunemi.embeddedLayoutDrag).toHaveBeenLastCalledWith(false);
});
