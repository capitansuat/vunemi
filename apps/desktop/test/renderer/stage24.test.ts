import { expect, it, vi } from "vitest";
import { createEventBatcher } from "../../src/renderer/src/lib/event-batcher.js";

it("bounds large bursts, flushes before controls and cancels deferred work", () => {
  vi.useFakeTimers();
  try {
    const sizes: number[] = [];
    const stream = createEventBatcher(
      () => sizes.push(-1),
      () => {
        throw Error("Unexpected animation frame");
      },
      (batch) => sizes.push(batch.length),
    );
    const step = (index: number) =>
      stream.push({
        type: "step.started",
        runId: "a",
        stepId: "a.table" + index,
        index,
        at: 1,
      });
    for (let i = 500; i < 1013; i++) step(i);
    expect(sizes).toEqual([512]);
    vi.advanceTimersByTime(100);
    expect(sizes).toEqual([512, 1]);
    step(1013);
    stream.push({
      type: "approval.required",
      runId: "a",
      stepId: "a.table1013",
      callId: "c",
      tool: "files_write",
      actionClass: "write-local",
      args: {},
      reason: "write",
    });
    expect(sizes).toEqual([512, 1, 1, -1]);
    step(1014);
    stream.dispose();
    vi.runAllTimers();
    expect(sizes).toEqual([512, 1, 1, -1, 1]);
  } finally {
    vi.useRealTimers();
  }
});
