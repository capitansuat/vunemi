/**
 * What the window may do to the watches. Every argument is checked here: ids
 * are strings of a watch that exists, a schedule passes validSchedule, an
 * address is a string of at most 2,000 characters. Nothing the window sends
 * reaches a model; a candidate is answered only for the address the user saw.
 */

import { t } from "@vunemi/i18n";
import type { WatchView } from "../../shared/ipc.js";
import { validSchedule, type Schedule } from "../automations.js";
import type { WatchService } from "./service.js";
import { MAX_WATCHES, type WatchStore } from "./store.js";
import type { Watch } from "./types.js";
import { watchView } from "./view.js";

const MAX_URL = 2_000;

export interface WatchWindowDeps {
  store: WatchStore;
  service: Pick<WatchService, "checkNow" | "acceptCandidate" | "refuseCandidate" | "undoSwitch">;
  now(): number;
}

export interface WatchWindow {
  list(): WatchView[];
  set(id: unknown, enabled: unknown): WatchView[];
  every(id: unknown, schedule: unknown): WatchView[];
  remove(id: unknown): WatchView[];
  undoDelete(): WatchView[];
  run(id: unknown): Promise<boolean>;
  accept(id: unknown, url: unknown): WatchView[] | false;
  refuse(id: unknown, url: unknown): WatchView[] | false;
  undoSwitch(id: unknown): WatchView[] | false;
  /** True while the window's own answer is being written: what it tells is the user's doing, not news. */
  readonly answering: boolean;
}

export function watchWindow(d: WatchWindowDeps): WatchWindow {
  /** The watch deleted last from the list, for putting back. */
  let deleted: Watch | null = null;
  let answering = false;

  const list = (): WatchView[] => d.store.list().map((w) => watchView(w, d.now()));

  function known(id: unknown): Watch {
    const w = typeof id === "string" && id.length <= 200 ? d.store.get(id) : undefined;
    if (!w) throw new Error(t("watches.gone"));
    return w;
  }

  function address(url: unknown): string {
    // Only a window that misbehaves sends anything else.
    if (typeof url !== "string" || url.length === 0 || url.length > MAX_URL) throw new Error("No such address.");
    return url;
  }

  /** How often, as automations have it; a watch has no "once". */
  function schedule(raw: unknown): Schedule {
    const s = validSchedule(raw);
    if (s.kind === "once") throw new Error(t("watches.refuse.once"));
    return s;
  }

  /** The user's answer, written by the service; what it tells is marked as theirs. */
  function answer(run: () => boolean): WatchView[] | false {
    answering = true;
    try {
      return run() ? list() : false;
    } finally {
      answering = false;
    }
  }

  return {
    list,
    set(id, enabled) {
      const w = known(id);
      if (typeof enabled !== "boolean") throw new Error("enabled must be true or false.");
      d.store.change(w.id, (s) => { s.enabled = enabled; });
      return list();
    },
    every(id, raw) {
      const w = known(id);
      const next = schedule(raw);
      d.store.change(w.id, (s) => { s.schedule = next; });
      return list();
    },
    remove(id) {
      const w = known(id);
      deleted = d.store.remove(w.id) ?? null;
      return list();
    },
    undoDelete() {
      // Kept while the store is full: once there is room again (one deleted from chat, say), Undo still brings it back.
      if (deleted && d.store.list().length >= MAX_WATCHES) throw new Error(t("watches.full", { max: MAX_WATCHES }));
      const w = deleted;
      deleted = null;
      if (w) d.store.restore(w);
      return list();
    },
    async run(id) {
      return d.service.checkNow(known(id).id);
    },
    accept(id, url) {
      const w = known(id);
      const at = address(url);
      return answer(() => d.service.acceptCandidate(w.id, at));
    },
    refuse(id, url) {
      const w = known(id);
      const at = address(url);
      return answer(() => d.service.refuseCandidate(w.id, at));
    },
    undoSwitch(id) {
      const w = known(id);
      return answer(() => d.service.undoSwitch(w.id));
    },
    get answering() { return answering; },
  };
}

/**
 * Called after every change to the store: when the last watch that reads pages goes (deleted from the window or from
 * chat, or changed), what the pages left in the watches' partition goes too (R22). Errors are logged, not thrown.
 */
export function onLastPageWatch(store: Pick<WatchStore, "list">, clear: () => Promise<void>): () => void {
  const reads = (): boolean => store.list().some((w) => w.spec.kind !== "mail");
  let had = reads();
  return () => {
    const now = reads();
    if (had && !now) void clear().catch((err: unknown) => console.error("[vunemi] watches, clearing what pages left:", err instanceof Error ? err.message : String(err)));
    had = now;
  };
}
