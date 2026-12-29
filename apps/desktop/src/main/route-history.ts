import { localCandidates, routeKey, type AgentEvent } from "@vunemi/agent-core";
import { readFileSync, writeFileSync, renameSync } from "node:fs";

type Sample = { fallback: boolean; ms: number };
type RecordRow = {
  key: string;
  recent: Sample[];
  remaining: number;
  direct?: number[];
};
type Trial = {
  key: string;
  parent: string;
  worker: string;
  start: number;
  used: boolean;
  fallback: boolean;
  skipped: boolean;
};

/** Per-profile bounded local statistics. Only a completed run with observable
 * worker usage and subsequent parent usage counts as a costly fallback. */
export class RouteHistory {
  private rows: RecordRow[] = [];
  private pending = new Map<string, Trial>();
  constructor(private file: string) {
    try {
      const rows: unknown = JSON.parse(readFileSync(file, "utf8"));
      if (Array.isArray(rows))
        this.rows = rows
          .slice(-64)
          .filter(
            (r) =>
              typeof r?.key === "string" &&
              r.key.length <= 512 &&
              Number.isInteger(r.remaining) &&
              r.remaining >= 0 &&
              r.remaining <= 4 &&
              Array.isArray(r.recent) &&
              r.recent.length <= 3 &&
              (r.direct === undefined ||
                (Array.isArray(r.direct) &&
                  r.direct.length <= 4 &&
                  r.direct.every(
                    (ms: unknown) =>
                      typeof ms === "number" && Number.isFinite(ms) && ms > 0,
                  ))) &&
              r.recent.every(
                (s: Sample) =>
                  typeof s?.fallback === "boolean" &&
                  Number.isFinite(s.ms) &&
                  s.ms >= 0,
              ),
          );
    } catch {
      /* absent or invalid statistics start cold */
    }
  }
  skipped() {
    return this.rows.filter((r) => r.remaining > 0).map((r) => r.key);
  }
  // Under pressure, avoid repeating a failed 4B load before the parent.
  pressureRoutes() {
    return this.rows
      .filter((r) => r.recent.at(-1)?.fallback && r.key.includes("4b-"))
      .map((r) => r.key);
  }
  observe(e: AgentEvent, automatic: boolean, installed: () => string[]) {
    if (e.type === "run.started") {
      if (!automatic || !e.model.startsWith("vunemi:")) return;
      const candidates = localCandidates(e.goal, installed(), e.model);
      const worker = e.preferredWorker && candidates.includes(e.preferredWorker) ? e.preferredWorker : candidates[0];
      if (!worker) return;
      const key = routeKey(e.goal, e.model, worker);
      if (!key) return;
      this.pending.set(e.runId, {
        key,
        parent: e.model,
        worker,
        start: e.at - Math.max(0, e.preparationMs ?? 0),
        used: false,
        fallback: false,
        skipped:
          this.skipped().includes(key) || this.pressureRoutes().includes(key),
      });
      return;
    }
    const trial = this.pending.get(e.runId);
    if (!trial) return;
    if (!automatic) {
      this.pending.delete(e.runId);
      return;
    }
    if (e.type === "usage" && e.analysisModel) {
      if (e.analysisModel === trial.worker && e.subtaskCallId)
        trial.used = true;
      if (e.analysisModel === trial.parent && (trial.used || trial.skipped))
        trial.fallback = true;
    }
    if (e.type !== "run.finished") return;
    this.pending.delete(e.runId);
    if (e.status !== "done") return;
    const { key, used, fallback, skipped } = trial;
    const row: RecordRow = this.rows.find((r) => r.key === key) ?? {
      key,
      recent: [],
      remaining: 0,
    };
    if (skipped && !used && fallback) {
      const ms = e.at - trial.start;
      if (ms > 0) row.direct = [...(row.direct ?? []), ms].slice(-4);
      row.remaining = Math.max(0, row.remaining - 1);
      if (!row.remaining) row.recent = [];
    } else if (used) {
      row.recent = [
        ...row.recent,
        { fallback, ms: Math.max(0, e.at - trial.start) },
      ].slice(-3);
      // A slow successful small model alone does not justify loading a larger one.
      // After a probe, use end-to-end timings of completed direct runs.
      const direct = row.direct ?? [];
      const baseline =
        direct.reduce((a, b) => a + b, 0) / Math.max(1, direct.length);
      const costlyProbe =
        fallback &&
        direct.length >= 2 &&
        e.at - trial.start > baseline + Math.max(1000, baseline * 0.25);
      if (costlyProbe || row.recent.filter((s) => s.fallback).length >= 2)
        row.remaining = 4;
    } else return;
    this.rows = [...this.rows.filter((r) => r.key !== key), row].slice(-64);
    try {
      writeFileSync(this.file + ".tmp", JSON.stringify(this.rows), {
        mode: 0o600,
      });
      renameSync(this.file + ".tmp", this.file);
    } catch {
      /* optional local statistics must never stop a run */
    }
  }
}
