import type { TaskOperation } from "./tasks.js";
import { isTrackingTool } from "./tasks.js";

const hints = new Map([
  [3, "Recent calls returned the same results. Check the remaining goal before continuing."],
  [5, "Try a different source or approach. Do not repeat an action that may already have succeeded."],
  [8, "Reassess the unfinished step within the approved scope. If blocked, explain what is missing."],
]);

/** A model turn can contain many calls. Count it once, after all results have arrived.
 * Distinct arguments (pagination, ranges) or changed results are new observations.
 * Keep only fingerprints, never page text or credentials. */
export class ProgressMonitor {
  private seen = new Set<string>();
  private repeated = 0;
  private fresh = false;
  private observed = false;
  private newRead = false;
  advanced = false;

  get hint(): string | undefined { return hints.get(this.repeated); }

  async observe(op: TaskOperation | undefined, args: string, output: string): Promise<void> {
    if (!op || isTrackingTool(op.tool)) return;
    if (op.status === "completed" && op.actionClass !== "read") {
      this.fresh = true;
      this.seen.clear();
      return;
    }
    if (op.status !== "completed" && op.status !== "failed") return;
    this.observed = true;
    const body = output.replace(/\n\[Vunemi successful call receipt: .*\]$/, "");
    const bytes = new TextEncoder().encode(JSON.stringify([op.tool, op.status, args, body]));
    const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    const key = new Uint8Array(digest).join(",");
    if (!this.seen.has(key)) {
      this.fresh = true;
      if (op.status === "completed" && body.trim()) this.newRead = true;
      this.seen.add(key);
      if (this.seen.size > 32) this.seen.delete(this.seen.values().next().value!);
    }
  }

  endTurn(advanced: boolean): boolean {
    this.advanced = advanced || this.newRead;
    this.newRead = false;
    if (advanced || this.fresh) this.repeated = 0;
    else if (this.observed) this.repeated++;
    this.fresh = this.observed = false;
    return this.repeated >= 12;
  }
}
