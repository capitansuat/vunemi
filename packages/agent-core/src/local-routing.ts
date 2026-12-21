import {
  analysisRequest,
  needsParentPlan,
  pairedMetrics,
} from "./analysis-plan.js";
import { tableJob } from "./table-route.js";

/** Only installed local models may be used, and only for bounded tasks. */
export function localCandidates(
  goal: string,
  installed: readonly string[],
  parent?: string,
) {
  if (parent && !parent.startsWith("vunemi:")) return [];
  const analysis = analysisRequest(goal);
  const table = tableJob(goal);
  const sizes =
    table?.mixed && table.strategy !== "main"
      ? table.strategy === "auto" && table.count <= 100
        ? ["1", "4"]
        : ["4"]
      : analysis?.mode === "grid"
        ? analysis.sources.length > 1 || needsParentPlan(analysis.question)
          ? []
          : ["4"]
        : analysis && analysis.sources.length >= 2
          ? ["1", "4"]
          : [];
  return sizes.flatMap((size) => {
    const id = installed.find(
      (s) =>
        s !== parent &&
        new RegExp("^vunemi:gemma[-._]3[-._]" + size + "b[-._]", "i").test(s),
    );
    return id ? [id] : [];
  });
}

// A stable task class, never the question, file names or column values.
export function routeKey(goal: string, parent: string, worker: string) {
  const task = analysisRequest(goal);
  if (!task || !parent.startsWith("vunemi:") || !worker.startsWith("vunemi:"))
    return;
  const q = task.question.toLocaleLowerCase("tr");
  const shape =
    task.mode !== "grid"
      ? task.mode
      : pairedMetrics(task.question)
        ? "sum-avg"
        : /ortalama|average|mean/u.test(q)
          ? "mean"
          : /topla|sum/u.test(q)
            ? "sum"
            : "table";
  return JSON.stringify([parent, worker, shape, task.sources.length]);
}
