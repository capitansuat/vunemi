import { isTrackingTool, type TaskRecord } from "./tasks.js";
import { requiresOutcomeEvidence, validOutcomeEvidence } from "./outcome-evidence.js";

/** Rebuilt from the task projection. Never copy arguments, account details or output text. */
export function taskFocus(task: TaskRecord) {
  const work = task.operations.filter(op => !isTrackingTool(op.tool));
  const uncertain = work.filter(op => op.status === "unknown" ||
    (op.status === "completed" && requiresOutcomeEvidence(op.tool) && !validOutcomeEvidence(op.outcomeEvidence, op.tool)));
  const completed = work.filter(op => op.status === "completed" &&
    (!requiresOutcomeEvidence(op.tool) || validOutcomeEvidence(op.outcomeEvidence, op.tool)));
  const plan = task.planAccepted ? task.steps.map((step, i) => ({
    step: i + 1, title: step.title, status: step.status, evidence: step.evidence,
  })) : [];
  const next = plan.find(s => s.status === "working") ?? plan.find(s => s.status === "pending");
  return {
    goal: task.goal, plan,
    next: uncertain.length ? "Check unresolved operations before further action" :
      next?.step ?? "Check remaining requirements against the original request",
    unresolvedCount: uncertain.length,
    unresolved: uncertain.slice(-4).map(o => ({tool:o.tool, callId:o.callId})),
    outputKinds: [...new Set(task.outputs.map(o => o.kind))],
    archives: completed.filter(o => o.archiveId).slice(-5).map(o => ({tool:o.tool, id:o.archiveId})),
    recent: completed.slice(-6).map(o => ({
      tool:o.tool, callId:o.callId, evidence:o.fileEvidence?.kind ?? o.desktopEvidence?.kind ??
        (o.outcomeEvidence ? "verified outcome" : "tool success"),
    })),
  };
}
