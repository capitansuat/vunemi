import { isTrackingTool, type AgentEvent, type FeedbackTarget } from "@vunemi/agent-core";
import type { PreferenceRow, PreferenceTask } from "../shared/ipc.js";

// Classify by the work performed, independent of UI and prompt language.
// Never retain tool inputs, free text, paths, or the identity of a run.
function category(tool: string): PreferenceTask {
  if (/^(?:page_|browser_|web_|search_|search$|research_)/.test(tool)) return "research";
  if (/^(?:sheet|sheets|slides|document|documents|pdf|office)_/.test(tool)) return "office";
  if (/^(?:file|files|folder|archive)_/.test(tool)) return "files";
  return "general";
}

function combine(previous: PreferenceTask, next: PreferenceTask): PreferenceTask {
  if (previous === "chat" || previous === next) return next;
  // Source file reads and output writes are common to research and office tasks.
  if (next === "files") return previous;
  if (previous === "files") return next;
  return "mixed";
}

function add(rows: Map<string, PreferenceRow>, row: PreferenceRow) {
  const key = JSON.stringify([row.task, row.target, row.primary, row.workers]);
  const existing = rows.get(key);
  if (existing) {
    existing.up += row.up;
    existing.down += row.down;
  } else rows.set(key, {...row, workers:[...row.workers]});
}

function summarize(events: readonly AgentEvent[], generation: Partial<Record<FeedbackTarget,string>>): PreferenceRow[] {
  if (!events.some(e => e?.type === "run.finished" && e.satisfaction)) return [];
  const rows = new Map<string, PreferenceRow>();
  const categories = new Map<string, PreferenceTask>();
  // A conversation runs one turn at a time. Keep call IDs scoped to that turn.
  let current: Extract<AgentEvent, {type:"run.started"}> | undefined;
  const proposed = new Map<string, PreferenceTask>();
  let task: PreferenceTask = "chat";
  let worked = false;
  for (const event of events) {
    if (!event) continue;
    if (event.type === "run.started") {
      current = event;
      proposed.clear();
      worked = false;
      task = categories.get(event.taskId ?? event.runId) ?? "chat";
      continue;
    }
    if (!current || event.runId !== current.runId) continue;
    if (event.type === "tool.proposed" && typeof event.tool === "string" && !isTrackingTool(event.tool)) {
      proposed.set(event.callId, category(event.tool));
    }
    if (event.type === "tool.started" || event.type === "tool.finished") {
      const kind = proposed.get(event.callId);
      if (kind) {
        worked = true;
        task = combine(task,kind);
        proposed.delete(event.callId);
      }
    }
    if (event.type !== "run.finished") continue;
    const start = current;
    current = undefined;
    categories.set(start.taskId ?? start.runId, task);
    const primary = start.model;
    if (!event.satisfaction || start.executionMode === "native-recipe" ||
        typeof primary !== "string" || !primary.trim() || primary === "ChatGPT" || primary === "Claude") continue;
    const record = (target: FeedbackTarget, workers: string[]) => {
      if (event.preferenceGeneration?.[target] !== generation[target]) return;
      const vote = event.satisfaction?.[target];
      if (vote !== "up" && vote !== "down") return;
      add(rows,{task,target,primary,workers,up:Number(vote === "up"),down:Number(vote === "down")});
    };
    if (event.status === "done" || event.status === "max_steps") record("answer", []);
    if (worked) {
      const workers = Array.isArray(event.modelRoles?.workers) ? event.modelRoles.workers : [];
      const ids = workers.filter(w => w && typeof w.model === "string" && w.model && w.model !== primary && w.calls > 0)
        .map(w => w.model);
      record("work", [...new Set(ids)].sort());
    }
  }
  return [...rows.values()];
}

/** Derived only from saved votes. Replacing a session makes edits and undo
 * idempotent. No separate on-disk profile can outlive the source conversation. */
export class PreferenceMemory {
  private readonly sessions = new Map<string, PreferenceRow[]>();
  private cached?: PreferenceRow[];
  constructor(private generation: Partial<Record<FeedbackTarget,string>> = {}) {}
  reset(target: FeedbackTarget, token: string) {
    this.generation = {...this.generation,[target]:token};
    for (const [id,rows] of this.sessions) {
      const keep = rows.filter(row => row.target !== target);
      if (keep.length) this.sessions.set(id,keep);
      else this.sessions.delete(id);
    }
    this.cached = undefined;
  }
  update(id: string, events: readonly AgentEvent[]) {
    this.cached = undefined;
    const rows = summarize(events,this.generation);
    if (rows.length) this.sessions.set(id,rows);
    else this.remove(id);
  }
  remove(id: string) { this.sessions.delete(id); this.cached = undefined; }
  clear() { this.sessions.clear(); this.cached = undefined; }
  snapshot(): PreferenceRow[] {
    this.cached ??= this.aggregate();
    return this.cached.map(row => ({...row, workers:[...row.workers]}));
  }
  private aggregate(): PreferenceRow[] {
    const rows = new Map<string, PreferenceRow>();
    for (const session of this.sessions.values()) for (const row of session) add(rows,row);
    return [...rows.values()].sort((a,b) => a.task.localeCompare(b.task) ||
      a.target.localeCompare(b.target) || b.up+b.down-a.up-a.down || a.primary.localeCompare(b.primary));
  }
}

/** Use the same tool categories when picking a new owner for an existing task. */
export function recoveryCategory(task: import("@vunemi/agent-core").TaskRecord): PreferenceTask {
  let kind: PreferenceTask = "chat";
  for (const op of task.operations) {
    if (!isTrackingTool(op.tool) && ["completed","failed","unknown"].includes(op.status))
      kind = combine(kind,category(op.tool));
  }
  return kind;
}

/** Compare research work by this local parent alone with the same parent
 * plus one eligible worker. Never turn an answer vote into a work vote. */
export function prefersSoloResearch(rows:readonly PreferenceRow[],primary:string,worker:string){
  if(!primary.startsWith("vunemi:")||!worker.startsWith("vunemi:")||primary===worker)return false;
  let solo:number|undefined,team:number|undefined;
  for(const r of rows){
    if(r.primary!==primary||r.target!=="work"||r.task!=="research"||
       !Number.isSafeInteger(r.up)||!Number.isSafeInteger(r.down)||r.up<0||r.down<0||r.up+r.down<3)continue;
    const score=(r.up+1)/(r.up+r.down+2);
    if(!r.workers.length)solo=score;
    else if(r.workers.length===1&&r.workers[0]===worker)team=score;
  }
  return solo!==undefined&&team!==undefined&&solo>0.5&&solo>=team+0.2-Number.EPSILON;
}

/** Compare only eligible alternatives to the current default. A team vote
 * cannot identify which of several workers was helpful. Keep those votes
 * visible in the summary, but never attribute them to a single worker. */
export function preferenceChoice(
  rows: readonly PreferenceRow[], task: PreferenceTask, candidates: readonly string[], primary?: string,
): string | undefined {
  const baseline = candidates[0];
  if (!baseline || candidates.length < 2 || !baseline.startsWith("vunemi:")) return;
  const scores = new Map<string, number>();
  for (const row of rows) {
    if (row.task !== task || !Number.isSafeInteger(row.up) || !Number.isSafeInteger(row.down) ||
        row.up < 0 || row.down < 0 || row.up + row.down < 3) continue;
    const id = primary === undefined
      ? row.target === "answer" && !row.workers.length && row.primary
      : row.target === "work" && row.primary === primary && row.workers.length === 1 && row.workers[0];
    if (id && id.startsWith("vunemi:") && candidates.includes(id)) {
      // One neutral pair smooths small samples. No vote counts as execution evidence.
      scores.set(id, (row.up + 1) / (row.up + row.down + 2));
    }
  }
  const baseScore = scores.get(baseline);
  if (baseScore === undefined) return;
  let choice: string | undefined;
  let best = 0.5;
  for (const candidate of candidates.slice(1)) {
    const score = scores.get(candidate);
    if (score !== undefined && score > best && score >= baseScore + 0.2 - Number.EPSILON) {
      best = score;
      choice = candidate;
    }
  }
  return choice;
}
