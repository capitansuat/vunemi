import { expect, it } from "vitest";
import {
  analysisRequest,
  computePlan,
  runAnalysis,
  groupedMeasures,
} from "../src/analysis-plan.js";
import { localCandidates } from "../src/local-routing.js";
import {
  createPrivateTaskReducer,
  foldTasks,
  tasksFromEvents,
  type AgentEvent,
} from "../src/index.js";
const rows = [
  ["A", "-2.25"],
  ["A", "1.75"],
  ["B", "0.12"],
].map(
  ([id, value]) =>
    new Map([
      ["id", id!],
      ["v", value!],
    ]),
);
const metrics = ["min", "max", "sum", "avg", "count"].map((fn) => ({
  field: "v",
  fn,
  as: fn,
}));
const group = { op: "group", by: "id", metrics };
const columns = ["id", ...metrics.map((m) => m.as)];
it("groups signed decimals once and supports a sorted limit after multiple trace entries", () => {
  const plan = {
    steps: [
      group,
      { op: "sort", field: "sum", direction: "asc" },
      { op: "limit", n: 1 },
    ],
    columns,
  };
  const result = computePlan(plan, [rows]);
  expect(result.output).toEqual([
    columns,
    ["A", "-2.25", "1.75", "-0.5", "-0.25", "2"],
  ]);
  expect(result.trace).toHaveLength(7);
  expect(() =>
    computePlan({ ...plan, steps: [group, plan.steps[2]] }, [rows]),
  ).toThrow();
});
it("rejects invalid, ambiguous and oversized aggregates", () => {
  for (const patch of [
    { metrics: [] },
    { metrics: null },
    { metrics: [...metrics, ...metrics] },
    { fn: "sum" },
    { metrics: [{ fn: "avg", as: "id", field: "v" }] },
    { metrics: [metrics[0], metrics[0]] },
    { metrics: [{ fn: "eval", as: "x", field: "v" }] },
  ]) {
    expect(() =>
      computePlan({ steps: [{ ...group, ...patch }], columns: ["id"] }, [rows]),
    ).toThrow();
  }
});
const goal = '"/tmp/data.csv" Her id için v toplamını ve ortalamasını hesapla.';
it("uses the parent for combined aggregates and retries missing output columns", async () => {
  expect(localCandidates(goal, ["vunemi:gemma-3-4b-it"])).toEqual([]);
  expect(
    groupedMeasures("minimum ve maksimum stok alanlarını listele"),
  ).toEqual([]);
  const task = analysisRequest(goal)!;
  let attempts = 0;
  const result = await runAnalysis(
    task,
    async () => "id,v\nA,5\nA,7",
    async (prompt) => {
      expect(prompt).toContain("metrics");
      return JSON.stringify({
        steps: [{ ...group, metrics: metrics.slice(2, 4) }],
        columns: ++attempts === 1 ? ["id", "sum"] : ["id", "sum", "avg"],
      });
    },
    4000,
    undefined,
    [],
    true,
  );
  expect(attempts).toBe(2);
  expect(result).toContain("| A | 12 | 6 |");
  expect(analysisRequest(goal + " Dosyaya kaydet.")).toBeNull();
});
it("matches immutable replay across runs and preserves the starting view", () => {
  const events: AgentEvent[] = [];
  for (const runId of ["a", "b"]) {
    events.push({ type: "run.started", runId, model: "m", goal: "g", at: 0 });
    for (const callId of ["1", "2"])
      events.push({
        type: "tool.proposed",
        runId,
        stepId: "s",
        callId,
        tool: "files_read",
        args: { path: callId },
        actionClass: "read",
        batchSourceRead: true,
      });
  }
  for (const callId of ["2", "1"])
    for (const runId of ["b", "a"])
      events.push({
        type: "tool.finished",
        runId,
        callId,
        ok: true,
        durationMs: 1,
        output: "ok",
      });
  const start = tasksFromEvents(events.slice(0, 2)),
    snapshot = structuredClone(start);
  const expected = events.reduce(foldTasks, [] as ReturnType<typeof foldTasks>);
  expect(events.slice(2).reduce(createPrivateTaskReducer(), start)).toEqual(
    expected,
  );
  expect(tasksFromEvents(events)).toEqual(expected);
  expect(start).toEqual(snapshot);
});
