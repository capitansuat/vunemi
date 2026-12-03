import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale, t } from "@vunemi/i18n";
import { WatchStore } from "../../../src/main/watches/store.js";
import type { NewWatch, Watch, WatchEvent } from "../../../src/main/watches/types.js";

const kettle: NewWatch = { title: "Kettle", spec: { kind: "price", url: "https://shop.example/kettle", condition: { when: "drop" } }, schedule: { kind: "hourly", every: 6 } };
const event = (n: number): WatchEvent => ({ at: n, kind: "report", text: `event ${n}`, url: "https://shop.example/kettle" });

describe("the watch store", () => {
  let dir: string;
  let file: string;
  beforeEach(() => { setLocale("en"); dir = mkdtempSync(join(tmpdir(), "vunemi-watches-")); file = join(dir, "watches.json"); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("fills in what a new watch needs and keeps what it was given", () => {
    const store = new WatchStore(file);
    const w = store.add({ ...kettle, enabled: false, failures: 2 }, 1000);
    expect(w).toMatchObject({ title: "Kettle", enabled: false, failures: 2, outStreak: 0, sources: [], refused: [], events: [], createdAt: 1000 });
    expect(store.add(kettle, 2000)).toMatchObject({ enabled: true, failures: 0, createdAt: 2000 });
    expect(store.list().map((x) => x.createdAt)).toEqual([1000, 2000]);
    expect(store.get(w.id)).toEqual(w);
  });

  it("writes compact JSON, whole to a new file renamed over the old", () => {
    const store = new WatchStore(file);
    store.add(kettle, 1000);
    const raw = readFileSync(file, "utf8");
    expect(raw).not.toContain("\n");
    expect(JSON.parse(raw).items).toHaveLength(1);
    expect(existsSync(`${file}.tmp`)).toBe(false);
  });

  it("does not let an explicit undefined overwrite a default", () => {
    const store = new WatchStore(file);
    const w = store.add({ ...kettle, enabled: undefined, failures: undefined, events: undefined, createdAt: undefined }, 5);
    expect(w).toMatchObject({ enabled: true, failures: 0, events: [], createdAt: 5 });
  });

  it("leaves the stored watch unchanged when the edit throws", () => {
    const store = new WatchStore(file);
    const w = store.add(kettle, 1);
    const before = readFileSync(file, "utf8");
    expect(() => store.change(w.id, (x) => { x.title = "Half"; x.events.push(event(1)); throw new Error("boom"); })).toThrow("boom");
    expect(store.get(w.id)).toEqual(w);
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("survives reopening", () => {
    const store = new WatchStore(file);
    const w = store.add(kettle, 1);
    store.change(w.id, (x) => { x.last = { price: 24.5, currency: "GBP", stock: "in" }; });
    const again = new WatchStore(file);
    expect(again.list()).toEqual(store.list());
    expect(again.get(w.id)?.last?.price).toBe(24.5);
    expect(existsSync(`${file}.tmp`)).toBe(false);
  });

  it("keeps a broken file aside and starts empty", () => {
    for (const damaged of ['{"items": [{"id": "a"', "null", "[]"]) {
      writeFileSync(file, damaged);
      expect(new WatchStore(file).list()).toEqual([]);
    }
    writeFileSync(file, '{"items": [{"id": "a"');
    const store = new WatchStore(file);
    store.add(kettle, 1);
    expect(readFileSync(`${file}.unreadable`, "utf8")).toBe('{"items": [{"id": "a"');
    expect(JSON.parse(readFileSync(file, "utf8")).items).toHaveLength(1);
  });

  it("holds 20 watches; the 21st is refused with the catalogue text", () => {
    const store = new WatchStore(file);
    for (let i = 0; i < 20; i++) store.add(kettle, i);
    expect(() => store.add(kettle, 99)).toThrow(t("watches.full", { max: 20 }));
    expect(t("watches.full", { max: 20 })).toContain("20");
    expect(store.list()).toHaveLength(20);
    expect(new WatchStore(file).list()).toHaveLength(20);
  });

  it("cuts events to the newest 20, seen to the newest 1,000 and sources to the newest 2", () => {
    const store = new WatchStore(file);
    const source = (n: number) => ({ url: `https://seller${n}.example/p`, seller: `Seller ${n}`, identity: { name: "Kettle" } });
    const w = store.add({ ...kettle, events: Array.from({ length: 25 }, (_, i) => event(i)), seen: Array.from({ length: 1005 }, (_, i) => `k${i}`), sources: [source(1), source(2), source(3)] }, 1);
    expect(w.events.map((e) => e.at)).toEqual(Array.from({ length: 20 }, (_, i) => i + 5));
    expect(w.seen).toHaveLength(1000);
    expect(w.seen?.[0]).toBe("k5");
    expect(w.seen?.at(-1)).toBe("k1004");
    expect(w.sources.map((s) => s.seller)).toEqual(["Seller 2", "Seller 3"]);
    // Growing through change is cut the same way, and on disk too.
    store.change(w.id, (x) => { for (let i = 25; i < 40; i++) x.events.push(event(i)); x.seen!.push("new"); x.sources.push(source(4)); });
    const got = new WatchStore(file).get(w.id)!;
    expect(got.events.map((e) => e.at)).toEqual(Array.from({ length: 20 }, (_, i) => i + 20));
    expect(got.seen).toHaveLength(1000);
    expect(got.seen?.at(-1)).toBe("new");
    expect(got.sources.map((x) => x.seller)).toEqual(["Seller 3", "Seller 4"]);
  });

  it("does not cap long lines or noise", () => {
    const store = new WatchStore(file);
    const lines = Array.from({ length: 3000 }, (_, i) => `line ${i}`);
    const w = store.add({ ...kettle, lines, noise: lines }, 1);
    expect(w.lines).toHaveLength(3000);
    expect(w.noise).toHaveLength(3000);
  });

  it("change on a removed id returns false and writes nothing", () => {
    const store = new WatchStore(file);
    const w = store.add(kettle, 1);
    store.remove(w.id);
    const before = readFileSync(file, "utf8");
    let told = 0;
    store.onChange = () => told++;
    let ran = false;
    expect(store.change(w.id, () => { ran = true; })).toBe(false);
    expect(ran).toBe(false);
    expect(told).toBe(0);
    expect(readFileSync(file, "utf8")).toBe(before);
    expect(store.change("never-existed", () => {})).toBe(false);
  });

  it("restore puts a removed watch back in creation order, with its history", () => {
    const store = new WatchStore(file);
    const a = store.add({ ...kettle, title: "A" }, 100);
    const b = store.add({ ...kettle, title: "B", events: [event(1)] }, 200);
    store.add({ ...kettle, title: "C" }, 300);
    const removed = store.remove(b.id) as Watch;
    expect(removed.events).toHaveLength(1);
    expect(store.list().map((x) => x.title)).toEqual(["A", "C"]);
    store.restore(removed);
    store.restore(removed);
    expect(store.list().map((x) => x.title)).toEqual(["A", "B", "C"]);
    expect(store.get(b.id)).toEqual(b);
    expect(new WatchStore(file).list().map((x) => x.id)[0]).toBe(a.id);
    expect(store.remove("nope")).toBeUndefined();
  });

  it("tells onChange after every write and clears", () => {
    const store = new WatchStore(file);
    let told = 0;
    store.onChange = () => told++;
    const w = store.add(kettle, 1);
    store.change(w.id, (x) => { x.enabled = false; });
    store.clear();
    expect(told).toBe(3);
    expect(new WatchStore(file).list()).toEqual([]);
  });

  it("hands out copies, not the stored objects", () => {
    const store = new WatchStore(file);
    const w = store.add(kettle, 1);
    store.list()[0]!.events.push(event(1));
    store.get(w.id)!.refused.push("x");
    expect(store.get(w.id)).toMatchObject({ events: [], refused: [] });
  });

  it("is as it was when a save fails, whatever was changed", () => {
    const store = new WatchStore(file);
    const w = store.add(kettle, 1);
    const onDisk = readFileSync(file, "utf8");
    const heard: number[] = [];
    store.onChange = () => void heard.push(1);
    rmSync(`${file}.tmp`, { force: true, recursive: true });
    mkdirSync(`${file}.tmp`); // the new file can't be written
    expect(() => store.change(w.id, (x) => { x.title = "Other"; })).toThrow();
    expect(() => store.add(kettle, 2)).toThrow();
    expect(() => store.remove(w.id)).toThrow();
    expect(() => store.restore({ ...w, id: "another" })).toThrow();
    expect(() => store.clear()).toThrow();
    expect(store.list()).toEqual([w]);
    expect(readFileSync(file, "utf8")).toBe(onDisk);
    expect(heard).toHaveLength(0);
    rmSync(`${file}.tmp`, { recursive: true });
    expect(store.change(w.id, (x) => { x.title = "Other"; })).toBe(true);
    expect(new WatchStore(file).get(w.id)?.title).toBe("Other");
  });

  it("a write that worked counts though whoever is told of it fails", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const store = new WatchStore(file);
    const w = store.add(kettle, 1);
    store.onChange = () => { throw new Error("window closed"); };
    expect(store.change(w.id, (x) => { x.title = "Other"; })).toBe(true);
    expect(store.get(w.id)?.title).toBe("Other");
    vi.restoreAllMocks();
  });
});
