import { afterEach, describe, expect, it, vi } from "vitest";
import { NativeLayoutDiagnostics } from "../../src/main/native-layout-diagnostics.js";
const event = (epoch = 1) => ({ phase: "begin", reason: { kind: "app" }, epoch });
function fixture() {
  const snapshots: any[] = [], queued: Array<() => void> = [];
  const diagnostics = new NativeLayoutDiagnostics(snapshot => snapshots.push(snapshot), { now: () => 123, schedule: cb => { queued.push(cb); } });
  return { diagnostics, snapshots, queued };
}
afterEach(() => vi.useRealTimers());
describe("bounded native layout diagnostics", () => {
  it("keeps only the last 64 events while retaining fixed category totals", () => {
    const f = fixture();
    for (let epoch = 0; epoch < 100; epoch++) f.diagnostics.record(event(epoch));
    f.diagnostics.flush();
    const s = f.snapshots[0];
    expect(Object.keys(s).sort()).toEqual(["counters", "events", "schemaVersion", "timestamp"]);
    expect(s.schemaVersion).toBe(1); expect(s.timestamp).toBe(123);
    expect(s.events).toHaveLength(64); expect(s.events[0].epoch).toBe(36); expect(s.events[63].epoch).toBe(99);
    expect(s.counters).toEqual({ begin: 100, commit: 0, lifecycle: 0, reasons: { app: 100, workspace: 0, pane: 0, toolbar: 0, sample: 0, mount: 0, clear: 0, "os-resize": 0, unknown: 0, "tab-close": 0, "tab-destroyed": 0, "host-closed": 0 } });
  });
  it("retains lifecycle counts after all lifecycle events leave the bounded ring", () => {
    const f = fixture();
    for (const kind of ["tab-close", "tab-destroyed", "host-closed"]) {
      f.diagnostics.record({ phase: "lifecycle", reason: { kind }, epoch: 1, active: false });
    }
    f.diagnostics.flush();
    expect(f.snapshots[0].events.map((e: any) => e.reason.kind)).toEqual(["tab-close", "tab-destroyed", "host-closed"]);
    for (let epoch = 2; epoch < 72; epoch++) f.diagnostics.record(event(epoch));
    f.diagnostics.flush();
    const s = f.snapshots[1];
    expect(s.events).toHaveLength(64);
    expect(s.events.every((e: any) => e.phase === "begin")).toBe(true);
    expect(s.counters.lifecycle).toBe(3);
    expect(s.counters.reasons["tab-close"]).toBe(1);
    expect(s.counters.reasons["tab-destroyed"]).toBe(1);
    expect(s.counters.reasons["host-closed"]).toBe(1);
  });
  it("sanitizes lifecycle events without retaining sensitive extra data", () => {
    const f = fixture();
    f.diagnostics.record({ phase: "lifecycle", reason: { kind: "tab-close", url: "https://secret.invalid", id: "private" }, epoch: 4, active: false, tabId: "private", cookie: "secret", url: "https://secret.invalid" });
    f.diagnostics.flush();
    expect(f.snapshots[0].events).toEqual([{ phase: "lifecycle", reason: { kind: "tab-close" }, epoch: 4, active: false }]);
    expect(JSON.stringify(f.snapshots)).not.toMatch(/private|secret|https|tabId|cookie/);
    expect(f.snapshots[0].counters.lifecycle).toBe(1);
  });
  it("never retains unknown strings, keys, secrets or invalid flags", () => {
    const f = fixture();
    f.diagnostics.record({ phase: "commit", reason: { kind: "https://secret.example/?token=private", fields: [-1, 0, 31, 32, 1.5, "secret", ...Array.from({ length: 30 }, (_, i) => i)], token: "private" }, epoch: 7, accepted: true, sameBounds: false, active: "private", url: "private", "secret-key": "private" });
    f.diagnostics.flush();
    expect(f.snapshots[0].events).toEqual([{ phase: "commit", reason: { kind: "unknown", fields: [0, 31, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] }, epoch: 7, accepted: true, sameBounds: false }]);
    expect(JSON.stringify(f.snapshots)).not.toMatch(/private|secret|https/);
    expect(f.snapshots[0].counters.reasons.unknown).toBe(1);
  });
  it("ignores invalid phases and epochs without scheduling or counting", () => {
    const f = fixture();
    for (const bad of [null, [], "private", {}, { ...event(), phase: "private" }, { ...event(), epoch: 1.5 }, { ...event(), epoch: Number.MAX_SAFE_INTEGER + 1 }, { ...event(), epoch: "1" }]) f.diagnostics.record(bad);
    f.diagnostics.flush(); expect(f.snapshots).toEqual([]); expect(f.queued).toEqual([]);
  });
  it("coalesces pending flush and prevents stale callbacks from flushing a newer batch", () => {
    const f = fixture(); f.diagnostics.record(event()); f.diagnostics.record(event(2));
    expect(f.queued).toHaveLength(1); f.diagnostics.flush();
    f.diagnostics.record(event(3)); expect(f.queued).toHaveLength(2);
    f.queued[0]!(); expect(f.snapshots).toHaveLength(1);
    f.queued[1]!(); expect(f.snapshots).toHaveLength(2);
    f.diagnostics.flush(); expect(f.snapshots).toHaveLength(2);
  });
  it("defaults to a 500 ms coalesced timer", () => {
    vi.useFakeTimers(); const timer = vi.spyOn(globalThis, "setTimeout"); const write = vi.fn(); const d = new NativeLayoutDiagnostics(write);
    d.record(event());
    expect(timer.mock.results[0]!.value.hasRef()).toBe(false); vi.advanceTimersByTime(499); d.record(event(2)); expect(write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1); expect(write).toHaveBeenCalledOnce();
    expect((write.mock.calls[0]![0] as any).events).toHaveLength(2);
  });
  it("contains writer errors and accepts subsequent batches", () => {
    const queued: Array<() => void> = []; let writes = 0;
    const d = new NativeLayoutDiagnostics(() => { writes++; throw Error("private"); }, { schedule: cb => { queued.push(cb); } });
    d.record(event()); expect(() => queued[0]!()).not.toThrow();
    d.record(event(2)); expect(() => d.flush()).not.toThrow(); expect(writes).toBe(2);
  });
  it("counts only fixed reason categories and accepts only boolean flags", () => {
    const f = fixture();
    for (const kind of ["app", "workspace", "pane", "toolbar", "sample", "mount", "clear", "os-resize", "unknown", "__proto__"]) {
      f.diagnostics.record({ phase: "commit", reason: { kind }, epoch: 1, active: true, accepted: false, sameBounds: true });
    }
    f.diagnostics.flush();
    expect(f.snapshots[0].counters.commit).toBe(10);
    expect(f.snapshots[0].counters.reasons.unknown).toBe(2);
    expect(Object.keys(f.snapshots[0].counters.reasons)).toHaveLength(12);
    expect(f.snapshots[0].events[9]).toEqual({ phase: "commit", reason: { kind: "unknown" }, epoch: 1, active: true, accepted: false, sameBounds: true });
  });
  it("does not retain caller-owned arrays or read unrelated secret getters", () => {
    const f = fixture(), fields = [1, 2];
    f.diagnostics.record({ ...event(), reason: { kind: "pane", fields }, get secret() { throw Error("private"); } });
    fields[0] = 31; f.diagnostics.flush();
    expect(f.snapshots[0].events[0].reason.fields).toEqual([1, 2]);
    expect(() => f.diagnostics.record({ get phase() { throw Error("private"); } })).not.toThrow();
  });
  it("contains scheduling failures and permits a manual flush", () => {
    const write = vi.fn(); const d = new NativeLayoutDiagnostics(write, { schedule: () => { throw Error("private"); }, now: () => NaN });
    expect(() => d.record(event())).not.toThrow(); d.flush();
    expect((write.mock.calls[0]![0] as any).timestamp).toBe(0);
  });
  it("does not allow the writer to mutate retained events or counters", () => {
    const results: any[] = []; const d = new NativeLayoutDiagnostics(s => { results.push(structuredClone(s)); (s as any).events[0].reason.kind = "private"; (s as any).counters.begin = 999; }, { schedule: () => {} });
    d.record(event()); d.flush(); d.record(event(2)); d.flush();
    expect(results[1].events[0].reason.kind).toBe("app"); expect(results[1].counters.begin).toBe(2);
  });
});
