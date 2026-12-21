import type { AgentEvent } from "@vunemi/agent-core";

/** Batch only large table progress across IPC. Persistence stays synchronous.
 * Flush before controls and never forward pending events to another window. */
export function readDelivery<T>(
  deliver: (target: T, events: AgentEvent | AgentEvent[]) => void,
) {
  let owner: T | undefined,
    run: string | undefined,
    timer: ReturnType<typeof setTimeout> | undefined;
  let queue: AgentEvent[] = [];
  const reads = new Set<string>();
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    const events = queue;
    queue = [];
    if (events.length && owner !== undefined) deliver(owner, events);
  }
  return (target: T, event: AgentEvent) => {
    if (target !== owner || run !== event.runId) {
      flush();
      reads.clear();
      run = undefined;
      owner = target;
    }
    const step =
      event.type === "step.started" &&
      event.stepId.startsWith(event.runId + ".table");
    if (step && event.index >= 500) run = event.runId;
    if (run !== undefined) {
      if (event.type === "tool.proposed" && event.batchSourceRead)
        reads.add(event.callId);
      if (
        step ||
        (event.type === "tool.proposed" && event.batchSourceRead) ||
        (event.type === "tool.started" && reads.has(event.callId)) ||
        (event.type === "tool.finished" &&
          reads.delete(event.callId) &&
          event.ok)
      ) {
        queue.push(event);
        if (queue.length >= 128) flush();
        else timer ??= setTimeout(flush, 24);
        return;
      }
      flush();
      if (event.type === "run.finished") {
        reads.clear();
        run = undefined;
      }
    }
    deliver(target, event);
  };
}
