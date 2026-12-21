import type { AgentEvent } from "./events.js";
import type { ChatMessage } from "./provider.js";
import { isTrackingTool, type TaskRecord } from "./tasks.js";

export interface Continuation {
  /** A durable checkpoint acknowledgement, not a fire-and-forget notification. */
  save(messages: ChatMessage[]): Promise<void>;
  current(): boolean;
}

// These limits apply to extensions only. The original turn retains its own limits.
// Usage is cumulative across segments, including repeated prompt processing.
export const CONTINUATION_LIMITS = {segments:3, ms:15*60_000, tokens:500_000, calls:120} as const;

export class TaskOrchestrator {
  segment = 1;
  private tokens = 0;
  private calls = 0;
  private started: number;
  private readonly recent: boolean[] = [];

  constructor(private readonly owner: Continuation, private readonly now: () => number) {
    this.started = now();
  }

  record(event: AgentEvent): void {
    if (event.type === "tool.proposed") this.calls++;
    if (event.type !== "usage") return;
    for (const n of [event.promptTokens, event.completionTokens]) {
      // An unmetered model keeps the original manual continuation behavior.
      this.tokens += n !== null && Number.isSafeInteger(n) && n >= 0 ? n : Infinity;
    }
  }

  turn(progress: boolean): void {
    this.recent.push(progress);
    if (this.recent.length > 6) this.recent.shift();
  }

  withinBudget(batch = 0): boolean {
    return this.owner.current() && this.now() - this.started < CONTINUATION_LIMITS.ms &&
      this.tokens < CONTINUATION_LIMITS.tokens && this.calls + batch <= CONTINUATION_LIMITS.calls;
  }

  async advance(task: TaskRecord, messages: ChatMessage[], signal: AbortSignal): Promise<boolean> {
    if (signal.aborted || this.segment >= CONTINUATION_LIMITS.segments || !this.withinBudget(1) ||
        task.status !== "running" || task.waitingPlan || task.paused || task.executionMode ||
        !this.recent.at(-1) || this.recent.filter(Boolean).length < 3 ||
        task.steps.every(s => s.status === "completed")) return false;
    // Extend research only. Never cross uncertain, rejected or mutating work.
    if (task.operations.some(op => op.actionClass !== "read" ||
        !["completed", "failed"].includes(op.status))) return false;
    const last = task.operations.findLast(op => !isTrackingTool(op.tool));
    if (!last || last.status !== "completed" || last.runId !== task.activeRunId) return false;
    try { await this.owner.save(messages); } catch { return false; }
    if (signal.aborted || !this.withinBudget(1)) return false;
    this.segment++;
    this.recent.length = 0;
    return true;
  }
}
