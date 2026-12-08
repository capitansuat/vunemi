import { beforeEach, expect, it, vi } from 'vitest';
vi.hoisted(() => vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }));
import { useStore } from '../../src/renderer/src/store.js';
import type { EmbeddedState, EmbeddedTab } from '../../src/shared/ipc.js';

const tab = (id: string): EmbeddedTab => ({
  id, url: `https://${id}.example`, title: id, loading: false,
  canGoBack: false, canGoForward: false, agent: false, blocked: null,
  passkey: false, signInRefused: false, signInEnded: false,
});
const state = (ids: string[], activeId: string | null): EmbeddedState => ({
  tabs: ids.map(tab), activeId, signIn: { browser: null, waiting: null },
});
beforeEach(() => useStore.setState({ embedded: state([], null), paneOpen: false, browserAutoOpen: true }));

it.each([null, 'selected'])('does not open for a new background tab when active remains %s', activeId => {
  useStore.setState({ embedded: state(activeId ? [activeId] : [], activeId) });
  const next = state(activeId ? [activeId, 'research'] : ['research'], activeId);
  useStore.getState().setEmbedded(next);
  expect(useStore.getState().paneOpen).toBe(false);
  expect(useStore.getState().embedded).toBe(next);
  expect(useStore.getState().embedded.activeId).toBe(activeId);
});
it('opens for a newly opened foreground tab', () => {
  useStore.getState().setEmbedded(state(['requested'], 'requested'));
  expect(useStore.getState().paneOpen).toBe(true);
});
it.each([null, 'selected'])('opens when an existing background tab is promoted from %s', activeId => {
  useStore.setState({ embedded: state(activeId ? [activeId, 'research'] : ['research'], activeId) });
  useStore.getState().setEmbedded(state(activeId ? [activeId, 'research'] : ['research'], 'research'));
  expect(useStore.getState().paneOpen).toBe(true);
});
it('opens when the active tab itself has just arrived in the tab list', () => {
  useStore.setState({ embedded: state([], 'requested') });
  useStore.getState().setEmbedded(state(['requested'], 'requested'));
  expect(useStore.getState().paneOpen).toBe(true);
});
it.each(['new', 'promoted'] as const)('respects auto-open off for a %s foreground tab', kind => {
  useStore.setState({ browserAutoOpen: false, embedded: state(kind === 'promoted' ? ['research'] : [], null) });
  useStore.getState().setEmbedded(state(['research'], 'research'));
  expect(useStore.getState().paneOpen).toBe(false);
});
it('does not reopen a manually hidden panel for updates to the same active tab', () => {
  useStore.setState({ embedded: state(['selected'], 'selected') });
  const next = state(['selected'], 'selected'); next.tabs[0]!.loading = true;
  useStore.getState().setEmbedded(next);
  expect(useStore.getState().paneOpen).toBe(false);
});
it('does not close an already open panel when a background tab arrives', () => {
  useStore.setState({ paneOpen: true, embedded: state(['selected'], 'selected') });
  useStore.getState().setEmbedded(state(['selected', 'research'], 'selected'));
  expect(useStore.getState().paneOpen).toBe(true);
});
