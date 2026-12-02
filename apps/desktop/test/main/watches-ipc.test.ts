/** What the window may do to the watches, and what it is shown and told: every argument checked, nothing for a stranger. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale, t } from "@vunemi/i18n";
import { onLastPageWatch, watchWindow, type WatchWindowDeps } from "../../src/main/watches/ipc.js";
import { WatchStore } from "../../src/main/watches/store.js";
import type { NewWatch, Watch, WatchEvent } from "../../src/main/watches/types.js";
import { watchNote, watchNotice, watchView } from "../../src/main/watches/view.js";

const T0 = new Date(2026, 10, 30, 8, 0).getTime();
const GTIN = "2000000000015";
const PAGE = "https://shop.example/p/lamp";
const OTHER = "https://other.example/item/9";

let dir: string;
let store: WatchStore;
let service: { checkNow: ReturnType<typeof vi.fn>; acceptCandidate: ReturnType<typeof vi.fn>; refuseCandidate: ReturnType<typeof vi.fn>; undoSwitch: ReturnType<typeof vi.fn> };
let win: ReturnType<typeof watchWindow>;

const priced = (more: Partial<Watch> = {}): NewWatch => ({
  title: "Lamp", spec: { kind: "price", url: PAGE, condition: { when: "change" } }, schedule: { kind: "hourly", every: 1 }, createdAt: T0,
  identity: { name: "Lumo Desk Lamp", gtin: GTIN, currency: "GBP" }, last: { price: 549, currency: "GBP", stock: "in" }, ...more,
});
const mail = (): NewWatch => ({ title: "Invoices", spec: { kind: "mail", account: "box1", words: "invoice" }, schedule: { kind: "hourly", every: 3 }, seen: [] });

beforeEach(() => {
  setLocale("en");
  dir = mkdtempSync(join(tmpdir(), "vunemi-watches-ipc-"));
  store = new WatchStore(join(dir, "watches.json"));
  service = { checkNow: vi.fn(async () => true), acceptCandidate: vi.fn(() => true), refuseCandidate: vi.fn(() => true), undoSwitch: vi.fn(() => true) };
  win = watchWindow({ store, service: service as unknown as WatchWindowDeps["service"], now: () => T0 });
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); setLocale("tr"); });

describe("the window's actions", () => {
  it("refuse an id that is not a string or not a watch, for every action, and change nothing", async () => {
    const id = store.add(priced(), T0).id;
    const before = JSON.stringify(store.list());
    for (const bad of [undefined, null, 7, { id }, [id], "", "no-such-watch", `${id}x`, "x".repeat(5_000)]) {
      expect(() => win.set(bad, false)).toThrow(t("watches.gone"));
      expect(() => win.every(bad, { kind: "hourly", every: 3 })).toThrow(t("watches.gone"));
      expect(() => win.remove(bad)).toThrow(t("watches.gone"));
      await expect(win.run(bad)).rejects.toThrow(t("watches.gone"));
      expect(() => win.accept(bad, OTHER)).toThrow(t("watches.gone"));
      expect(() => win.refuse(bad, OTHER)).toThrow(t("watches.gone"));
      expect(() => win.undoSwitch(bad)).toThrow(t("watches.gone"));
    }
    expect(JSON.stringify(store.list())).toBe(before);
    expect([service.checkNow, service.acceptCandidate, service.refuseCandidate, service.undoSwitch].every((f) => f.mock.calls.length === 0)).toBe(true);
  });

  it("refuse a bad schedule, and once; a good one is stored as validSchedule makes it", () => {
    const id = store.add(priced(), T0).id;
    for (const bad of [undefined, null, "hourly", {}, { kind: "hourly" }, { kind: "hourly", every: 0 }, { kind: "hourly", every: 25 }, { kind: "hourly", every: 1.5 }, { kind: "daily", time: "25:00" }, { kind: "daily", time: "09:00", days: [9] }, { kind: "weekly" }, { kind: "cron", every: "* * * * *" }]) {
      expect(() => win.every(id, bad)).toThrow();
    }
    expect(() => win.every(id, { kind: "once", at: "2026-12-24T09:00" })).toThrow(t("watches.refuse.once"));
    expect(store.get(id)?.schedule).toEqual({ kind: "hourly", every: 1 });
    const rows = win.every(id, { kind: "daily", time: "08:30", days: [1, 3, 1], extra: "ignored" });
    expect(store.get(id)?.schedule).toEqual({ kind: "daily", time: "08:30", days: [1, 3] });
    expect(rows[0]).toMatchObject({ schedule: { kind: "daily", time: "08:30", days: [1, 3] } });
  });

  it("pause takes a boolean only", () => {
    const id = store.add(priced(), T0).id;
    for (const bad of ["false", 0, null, undefined]) expect(() => win.set(id, bad)).toThrow();
    expect(store.get(id)?.enabled).toBe(true);
    expect(win.set(id, false)[0]?.enabled).toBe(false);
  });

  it("a candidate is answered for the id and the address shown, an address at most 2,000 characters", () => {
    const id = store.add(priced(), T0).id;
    for (const bad of [undefined, 7, "", "https://x.example/" + "a".repeat(2_000)]) {
      expect(() => win.accept(id, bad)).toThrow();
      expect(() => win.refuse(id, bad)).toThrow();
    }
    expect(service.acceptCandidate).not.toHaveBeenCalled();
    expect(win.accept(id, OTHER)).toEqual(win.list());
    expect(service.acceptCandidate).toHaveBeenCalledWith(id, OTHER);
    win.refuse(id, OTHER);
    expect(service.refuseCandidate).toHaveBeenCalledWith(id, OTHER);
    // The service says no (another candidate, or none): so does the window.
    service.acceptCandidate.mockReturnValue(false);
    expect(win.accept(id, OTHER)).toBe(false);
  });

  it("what the service tells while it writes the user's answer is marked as theirs, and only then", () => {
    const id = store.add(priced(), T0).id;
    const seen: boolean[] = [];
    service.acceptCandidate.mockImplementation(() => { seen.push(win.answering); return true; });
    service.undoSwitch.mockImplementation(() => { seen.push(win.answering); throw new Error("x"); });
    win.accept(id, OTHER);
    expect(() => win.undoSwitch(id)).toThrow("x");
    expect([...seen, win.answering]).toEqual([true, true, false]);
  });

  it("delete keeps the one deleted last for undo, with its id and history", () => {
    const id = store.add(priced({ events: [{ at: T0, kind: "report", text: "The price fell.", url: PAGE }] }), T0).id;
    expect(win.remove(id)).toEqual([]);
    expect(win.undoDelete().map((r) => [r.id, r.events.length])).toEqual([[id, 1]]);
    // Once only.
    expect(win.undoDelete()).toHaveLength(1);
  });

  it("run now asks the service for that watch", async () => {
    const id = store.add(priced(), T0).id;
    service.checkNow.mockResolvedValue(false);
    expect(await win.run(id)).toBe(false);
    expect(service.checkNow).toHaveBeenCalledWith(id);
  });
});

describe("what the window is shown", () => {
  it("plain text in the user's words: value, problem, candidate, newest event first", () => {
    const w = store.add(priced({
      unreadable: "challenge",
      doubtful: "price",
      candidate: { url: OTHER, name: "Lumo Desk Lamp <b>new</b>", price: 499, currency: "GBP", why: ["name", "cheap"] },
      events: [{ at: T0, kind: "report", text: "first", url: PAGE }, { at: T0 + 1, kind: "candidate", text: "second", url: OTHER }],
    }), T0);
    const v = watchView(w, T0);
    expect(v).toMatchObject({ id: w.id, title: "Lamp", kind: "price", url: PAGE, seller: "shop.example", when: "every hour", enabled: true, canUndoSwitch: false });
    expect(v.now).toBe("£549.00 · in stock");
    expect(v.problem).toBe(t("watches.unread.challenge"));
    expect(v.doubtful).toBe(t("watches.row.waiting"));
    expect(v.candidate).toEqual({ url: OTHER, seller: "other.example", name: "Lumo Desk Lamp <b>new</b>", now: "£499.00", why: `${t("watches.event.why.name")} ${t("watches.event.why.cheap")}` });
    expect(v.events.map((e) => e.text)).toEqual(["second", "first"]);
    expect(JSON.stringify(v)).not.toContain(GTIN); // the identity stays in main
  });

  it("a paused watch says why; a mail watch whose Mail app is closed says so (R46)", () => {
    expect(watchView(store.add(priced({ paused: t("watches.off.page"), unreadable: "load" }), T0), T0).problem).toBe(t("watches.off.page"));
    const m = store.add({ ...mail(), unreadable: "closed" }, T0);
    expect(watchView(m, T0)).toMatchObject({ kind: "mail", problem: t("watches.unread.closed") });
    expect(watchView(m, T0).url).toBeUndefined();
  });

  it("Undo of a switch only while the latest move can be taken back", () => {
    const source = { url: PAGE, seller: "shop.example", identity: { name: "Lumo Desk Lamp", gtin: GTIN } };
    const moved = store.add(priced({ spec: { kind: "price", url: OTHER, condition: { when: "change" } }, switchedTo: OTHER, sources: [source] }), T0);
    expect(watchView(moved, T0).canUndoSwitch).toBe(true);
    expect(watchView({ ...moved, switchedTo: undefined }, T0).canUndoSwitch).toBe(false);
  });
});

describe("what is told", () => {
  const w = { id: "w1", title: "Lamp" };
  const e: WatchEvent = { at: T0, kind: "report", text: "The price fell from £549.00 to £499.00.", url: PAGE };

  it("a notification's title from the catalogue, its body the event; empty while locked", () => {
    expect(watchNotice(w, e, { locked: false, userMade: false })).toEqual({ title: t("watches.notify", { title: "Lamp" }), body: e.text });
    expect(watchNotice(w, e, { locked: true, userMade: false })).toEqual({ title: t("watches.notify", { title: "Lamp" }), body: "" });
  });

  it("nothing for what the user did themselves", () => {
    expect(watchNotice(w, { ...e, kind: "undo" }, { locked: false, userMade: false })).toBeNull();
    expect(watchNotice(w, { ...e, kind: "switch" }, { locked: false, userMade: true })).toBeNull();
    expect(watchNotice(w, { ...e, kind: "switch" }, { locked: false, userMade: false })).not.toBeNull();
  });

  it("one finished activity entry with tool watch, under the watch", () => {
    expect(watchNote(w, e)).toEqual({ tool: "watch", actionClass: "read", preview: e.text, runId: "watch-w1", goal: t("watches.notify", { title: "Lamp" }) });
  });
});

describe("what the pages left", () => {
  it("goes when the last watch that reads pages goes, once; a mail watch reads none", async () => {
    const clear = vi.fn(async () => {});
    const a = store.add(priced(), T0).id;
    const b = store.add(priced({ spec: { kind: "text", url: "https://news.example/a", condition: { when: "any" } } }), T0).id;
    store.add(mail(), T0);
    const changed = onLastPageWatch(store, clear);
    store.remove(a); changed();
    expect(clear).not.toHaveBeenCalled();
    store.remove(b); changed();
    expect(clear).toHaveBeenCalledOnce();
    store.add(mail(), T0); changed();
    expect(clear).toHaveBeenCalledOnce();
    const c = store.add(priced(), T0).id; changed();
    store.change(c, (s) => { s.spec = { kind: "mail", account: "box1", words: "x" }; }); changed();
    expect(clear).toHaveBeenCalledTimes(2);
  });
});
