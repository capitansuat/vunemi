import {briefRequest} from "./web-brief.js";
import {comparisonRequest} from "./web-comparison.js";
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
  grouping=false,
) {
  if (parent && !parent.startsWith("vunemi:")) return [];
  const analysis = analysisRequest(goal);
  const table = tableJob(goal);
  const comparison=comparisonRequest(goal);
  // Competing named measurements need the primary. Avoid paying for a
  // second inference when compact selectors cannot distinguish them.
  if(comparison && "property" in comparison)return [];
  const sizes = briefRequest(goal)?["4"]:comparison ? ["1","4"] : grouping ? ["4","1"] :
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
export function routeKey(goal: string, parent: string, worker: string, grouping=false) {
  if(briefRequest(goal)&&parent.startsWith("vunemi:")&&worker.startsWith("vunemi:"))return JSON.stringify([parent,worker,"brief",2]);
  if(grouping && parent.startsWith("vunemi:") && worker.startsWith("vunemi:"))return JSON.stringify([parent,worker,"group",1]);
  const comparison=comparisonRequest(goal);
  if(comparison && !("property" in comparison) && parent.startsWith("vunemi:") && worker.startsWith("vunemi:"))
    return JSON.stringify([parent,worker,"web-measurement",2]);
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
