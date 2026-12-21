import { it, expect } from "vitest";
import { tasksFromEvents } from "../src/tasks.js";
import type { AgentEvent } from "../src/events.js";
const start: AgentEvent = {
  type: "run.started",
  goal: "read",
  model: "local",
  runId: "test",
  at: 1,
};
const proposal: AgentEvent = {
  type: "tool.proposed",
  runId: "test",
  stepId: "a",
  callId: "read",
  tool: "files_read",
  args: {},
  actionClass: "read",
  batchSourceRead: true,
};
const progress: AgentEvent = {
  type: "task.progress",
  runId: "test",
  at: 3,
  step: 1,
  status: "working",
  evidenceCallIds: [],
};
it("preserves pause and pending approval across progress", () => {
  const events: AgentEvent[] = [
    start,
    proposal,
    {
      type: "approval.required",
      runId: "test",
      stepId: "a",
      callId: "read",
      tool: "files_read",
      args: {},
      actionClass: "read",
      reason: "check",
    },
    progress,
  ];
  expect(tasksFromEvents(events)[0]?.status).toBe("waiting_approval");
  expect(
    tasksFromEvents([
      ...events,
      { type: "run.paused", runId: "test", at: 4 },
      progress,
    ])[0]?.status,
  ).toBe("paused");
});
it("keeps successful read receipts and ignores invalid progress", () => {
  const task = tasksFromEvents([
    start,
    proposal,
    {
      type: "tool.finished",
      runId: "test",
      callId: "read",
      ok: true,
      output: "ok",
      durationMs: 1,
    },
    { ...progress, evidenceCallIds: ["read"] },
    { ...progress, evidenceCallIds: ["wrong"] },
  ])[0]!;
  expect(task.status).toBe("running");
  expect(task.steps[0]?.receipts).toEqual([{ runId: "test", callId: "read" }]);
});

import { analysisRequest, runAnalysis } from "../src/analysis-plan.js";
it("identifies a dropped quantity during review without accepting its omission", async () => {
  const job = analysisRequest(
    '"/tmp/first.txt" ve "/tmp/second.txt" oda sayılarını karşılaştır.',
  )!;
  let i = 0;
  const read = async () =>
    [
      "The library has 17 reading rooms for visitors.",
      "The college has several classrooms available for seminars.",
    ][i++]!;
  const finding = {
    findings: [
      { id: "S1", passage: 1, summary: "Kütüphanede 17 okuma odası var." },
      { id: "S2", passage: 1, summary: "Kolejde derslikler bulunuyor." },
    ],
    conclusion: "İki bina da eğitime hizmet ediyor.",
  };
  const prompts: string[] = [];
  const ask = async (prompt: string) => {
    if (prompt.includes("Restate"))
      return JSON.stringify({
        questions: ["Kaç oda var?"],
        keywords: ["rooms"],
      });
    if (!prompt.includes("independent Turkish")) return JSON.stringify(finding);
    prompts.push(prompt);
    return JSON.stringify({
      ...finding,
      findings: [
        { ...finding.findings[0], summary: "Kütüphanede okuma odaları var." },
        finding.findings[1],
      ],
    });
  };
  await expect(
    runAnalysis(job, read, ask, 5000, ask, [], true),
  ).rejects.toThrow(/Keep 17 in the finding for S1/);
  expect(prompts[1]).toContain("Keep 17 in the finding for S1");
  expect(i).toBe(2);
});
