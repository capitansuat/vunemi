import { it, expect } from "vitest";
import { tableJob, tableAccumulator } from "../src/table-route.js";
it("checks all ties and their exact order before accepting a compact model review", () => {
  const goal =
    '"/tmp/in" klasöründeki 2 PDF dosyasını incele. Sadece status=approved satırlarını item alanına göre grupla. kg için minimum ve maksimum değerleri farklı olan grupları artan grup sırasıyla "/tmp/result.csv" dosyasına kaydet ve doğrula.';
  const acc = tableAccumulator(tableJob(goal)!);
  for (const values of [
    [33, 57, 19],
    [41, 65, 23],
  ]) {
    acc.add(
      "item,kg,status\n" +
        ["X-8-2", "Y-8-1", "A-2"]
          .map((id, i) => id + "," + values[i] + ",approved")
          .join("\n"),
    );
  }
  const result = acc.finish(),
    { data, decode } = result.rangeInput();
  expect(data).toEqual([
    [1, "4"],
    [2, "8"],
    [3, "8"],
  ]);
  expect(
    result.reviewSummary(decode('{"spread":"8","rows":[2,3]}')),
  ).not.toContain("doğrulanamadı");
  for (const rows of [
    [3, 2],
    [1, 2],
    [2],
    [2, 3, 3],
    ["2", 3],
    [0, 1],
    [2, 4],
    [2.1, 3],
  ]) {
    const answer = result.reviewSummary(
      decode(JSON.stringify({ spread: "8", rows })),
    );
    expect(answer).toContain("doğrulanamadı");
    expect(answer).toContain("X-8-2 (33), Y-8-1 (57)");
  }
  expect(decode("not JSON")).toBe("");
  expect(result.reviewSummary(decode('{"spread":"4","rows":[2,3]}'))).toContain(
    "doğrulanamadı",
  );
});

import { foldTaskReadBatch, foldTasks, type AgentEvent } from "../src/index.js";
it("folds a read burst without mutating earlier task views or losing interleaved results", () => {
  const runId = "r";
  const propose = (callId: string): AgentEvent => ({
    type: "tool.proposed",
    runId,
    stepId: "r.table1",
    callId,
    tool: "files_read",
    args: { path: callId },
    actionClass: "read",
    batchSourceRead: true,
  });
  const finish = (callId: string): AgentEvent => ({
    type: "tool.finished",
    runId,
    callId,
    ok: true,
    durationMs: 15,
    output: "ok",
    fileEvidence: { path: callId, kind: "source-read" },
  });
  const initial = foldTasks(
    foldTasks([], { type: "run.started", runId, model: "m", goal: "g", at: 0 }),
    propose("A"),
  );
  const before = structuredClone(initial);
  const batch = [
    propose("B"),
    propose("C"),
    finish("B"),
    finish("A"),
    finish("C"),
  ];
  const expected = batch.reduce(foldTasks, structuredClone(initial));
  const next = foldTaskReadBatch(initial, batch);
  expect(next).toEqual(expected);
  expect(initial).toEqual(before);
  const fork = foldTaskReadBatch(initial, [propose("D"), finish("D")]);
  expect(fork[0]?.operations.map((op) => op.callId)).toEqual(["A", "D"]);
  expect(next).toEqual(expected);
});
