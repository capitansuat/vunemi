import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { type AgentEvent, routeKey } from "@vunemi/agent-core";
import { RouteHistory } from "../../src/main/route-history.js";
import { readDelivery } from "../../src/main/read-delivery.js";

const parent = "vunemi:qwen",
  worker = "vunemi:gemma-3-4b-it-q4";
const goal = '"/tmp/private.csv" için alan başına minutes toplamını hesapla.';
const dirs: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function fixture(request = goal) {
  const dir = mkdtempSync(join(tmpdir(), "vunemi-route-test-"));
  dirs.push(dir);
  const file = join(dir, "stats.json");
  let history = new RouteHistory(file);
  const run = (
    mode: string,
    automatic = true,
    ms = 8500,
    preparationMs = 0,
  ) => {
    const emit = (e: AgentEvent) =>
      history.observe(e, automatic, () => [worker]);
    const runId = "r";
    emit({
      type: "run.started",
      runId,
      at: 0,
      goal: request,
      model: parent,
      preparationMs,
    });
    const usage = {
      type: "usage" as const,
      runId,
      stepId: "s",
      promptTokens: 10,
      completionTokens: 1,
      ttftMs: 3,
      tokensPerSec: 10,
    };
    if (mode !== "skip")
      emit({ ...usage, analysisModel: worker, subtaskCallId: "c" });
    if (mode !== "accept") emit({ ...usage, analysisModel: parent });
    emit({
      type: "run.finished",
      runId,
      status: mode === "stop" ? "stopped" : "done",
      at: ms,
      detail: "",
    });
  };
  return {
    run,
    file,
    reload: () => (history = new RouteHistory(file)),
    skip: () => history.skipped(),
    pressure: () => history.pressureRoutes(),
  };
}
it("remembers costly fallback across restarts without storing prompt or path and probes again", () => {
  const f = fixture();
  f.run("fallback");
  expect(f.skip()).toEqual([]);
  f.run("accept");
  f.run("fallback");
  f.reload();
  expect(f.skip()).toEqual([routeKey(goal, parent, worker)]);
  expect(readFileSync(f.file, "utf8")).not.toMatch(/private|minutes|csv/);
  for (let i = 0; i < 3; i++) f.run("skip");
  expect(f.skip()).toHaveLength(1);
  f.run("skip");
  f.reload();
  expect(f.skip()).toEqual([]);
  f.run("fallback");
  expect(f.skip()).toEqual([]);
});
it("isolates task class, worker and parent", () => {
  const key = routeKey(goal, parent, worker);
  expect(routeKey(goal.replace("private", "other"), parent, worker)).toBe(key);
  expect(
    routeKey(goal.replace("toplamını", "ortalamasını"), parent, worker),
  ).not.toBe(key);
  expect(routeKey(goal, parent + "2", worker)).not.toBe(key);
  expect(routeKey(goal, parent, worker + "2")).not.toBe(key);
});
it("ignores manual and stopped runs, and tolerates corrupt stats", () => {
  const f = fixture();
  writeFileSync(f.file, "{");
  f.reload();
  f.run("fallback", false);
  f.run("stop");
  f.run("fallback");
  expect(f.skip()).toEqual([]);
});
const step = (index: number): AgentEvent => ({
  type: "step.started",
  runId: "r",
  stepId: "r.table" + index,
  index,
  at: 1,
});
it("delivers small tasks immediately, flushes large reads before controls and preserves order", () => {
  vi.useFakeTimers();
  const send = vi.fn(),
    push = readDelivery(send);
  push(1, step(499));
  expect(send).toHaveBeenCalledWith(1, step(499));
  push(1, step(500));
  push(1, step(501));
  expect(send).toHaveBeenCalledTimes(1);
  const end: AgentEvent = {
    type: "run.finished",
    runId: "r",
    at: 3,
    status: "stopped",
    detail: "",
  };
  push(1, end);
  vi.runAllTimers();
  expect(send.mock.calls).toEqual([
    [1, step(499)],
    [1, [step(500), step(501)]],
    [1, end],
  ]);
});
it("bounds pending events by time and count and never forwards to a replacement window", () => {
  vi.useFakeTimers();
  const send = vi.fn(),
    push = readDelivery(send);
  for (let i = 500; i < 628; i++) push(1, step(i));
  expect(send.mock.calls[0]?.[1]).toHaveLength(128);
  push(1, step(628));
  push(2, step(629));
  expect(send).toHaveBeenLastCalledWith(1, [step(628)]);
  vi.advanceTimersByTime(24);
  expect(send).toHaveBeenLastCalledWith(2, [step(629)]);
});

it("flushes related table events in order before reporting a failed read", () => {
  vi.useFakeTimers();
  const send = vi.fn(),
    push = readDelivery(send);
  const events: AgentEvent[] = [
    step(500),
    {
      type: "tool.proposed",
      batchSourceRead: true,
      tool: "files_read",
      args: {},
      actionClass: "read",
      runId: "r",
      stepId: "r.table500",
      callId: "read",
    },
    { type: "tool.started", runId: "r", callId: "read", at: 1 },
  ];
  for (const e of events) push(1, e);
  expect(send).not.toHaveBeenCalled();
  const failed: AgentEvent = {
    type: "tool.finished",
    runId: "r",
    callId: "read",
    ok: false,
    output: "changed",
    durationMs: 1,
  };
  push(1, failed);
  expect(send.mock.calls).toEqual([
    [1, events],
    [1, failed],
  ]);
  vi.runAllTimers();
  expect(send).toHaveBeenCalledTimes(2);
});

it("avoids a recently unsuccessful 4B route under pressure and restores it on verified success", () => {
  const f = fixture();
  f.run("fallback");
  expect(f.pressure()).toHaveLength(1);
  expect(f.skip()).toEqual([]);
  f.run("accept");
  expect(f.pressure()).toEqual([]);
});
it.each([
  [6100, false],
  [6300, true],
])(
  "compares a probe of %i ms to four completed direct timings",
  (ms, skipped) => {
    const f = fixture();
    f.run("fallback");
    f.run("fallback");
    for (let i = 0; i < 4; i++) f.run("skip", true, 5000);
    f.reload();
    expect(f.skip()).toEqual([]);
    f.run("fallback", true, ms);
    expect(f.skip().length > 0).toBe(skipped);
  },
);
it("never penalizes a slow but accepted worker after a probe", () => {
  const f = fixture();
  f.run("fallback");
  f.run("fallback");
  for (let i = 0; i < 4; i++) f.run("skip", true, 3500);
  f.run("accept", true, 12000);
  expect(f.skip()).toEqual([]);
});

it("includes model preparation in the direct baseline and in probe latency", () => {
  const f = fixture();
  f.run("fallback");
  f.run("fallback");
  for (let i = 0; i < 4; i++) f.run("skip", true, 2000, 4000);
  f.run("fallback", true, 7000, 100);
  expect(f.skip()).toEqual([]);
  expect(JSON.parse(readFileSync(f.file, "utf8"))[0]).toMatchObject({
    direct: [6000, 6000, 6000, 6000],
    recent: [{ fallback: true, ms: 7100 }],
  });
});

it("isolates paired sum and average failures after a restart", () => {
  const pair = '"/tmp/private.csv" her site için kg toplamını ve ortalamasını hesapla. Tesis, toplam ve ortalama sütunlarını toplam ağırlığa göre büyükten küçüğe listele.';
  const mean = '"/tmp/private.csv" her site için ortalama kg hesapla.';
  const f = fixture(pair);
  f.run("fallback");
  f.run("fallback");
  f.reload();
  expect(f.skip()).toEqual([routeKey(pair, parent, worker)]);
  expect(f.pressure()).not.toContain(routeKey(mean, parent, worker));
  expect(f.skip()).not.toContain(routeKey(mean, parent, worker));
});

it("tracks fallback cost against the preferred worker instead of the original default",()=>{
  const dir=mkdtempSync(join(tmpdir(),"vunemi-preferred-route-"));
  dirs.push(dir);
  const history=new RouteHistory(join(dir,"stats.json"));
  const small="vunemi:gemma-3-1b-it";
  const query='"/tmp/a.txt" ve "/tmp/b.txt" dosyalarını karşılaştır.';
  const observe=(event:AgentEvent)=>history.observe(event,true,()=>[small,worker]);
  const usage={promptTokens:10,completionTokens:2,ttftMs:1,tokensPerSec:1};
  for(const runId of ["first","second"]){
    observe({type:"run.started",runId,model:parent,goal:query,at:1,preferredWorker:worker});
    observe({type:"usage",runId,stepId:"s",analysisModel:worker,subtaskCallId:"child",...usage});
    observe({type:"usage",runId,stepId:"s",analysisModel:parent,...usage});
    observe({type:"run.finished",runId,status:"done",detail:"ok",at:10});
  }
  expect(history.skipped()).toEqual([routeKey(query,parent,worker)]);
});
