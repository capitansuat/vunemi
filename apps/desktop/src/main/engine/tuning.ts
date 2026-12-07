import { createHash } from "node:crypto";
import { cpus, totalmem } from "node:os";
import { readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import type { Endpoint } from "./engine.js";
import type { RuntimeSettings, TuningScore } from "../../shared/ipc.js";

export function validSettings(value: unknown): value is RuntimeSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return Object.keys(v).every((k) => k === "threads" || k === "microBatch") &&
    (v.threads === undefined || (Number.isInteger(v.threads) && Number(v.threads) >= 1 && Number(v.threads) <= 64)) &&
    (v.microBatch === undefined || [128, 256, 512, 1024, 2048].includes(Number(v.microBatch)) && typeof v.microBatch === "number");
}

export function candidates(memory: number, cores: number): RuntimeSettings[] {
  const threads = [...new Set([Math.min(32, Math.max(1, cores)), Math.min(32, Math.max(1, Math.floor(cores / 2)))])];
  const batches = memory >= 32 * 1024 ** 3 ? [512, 1024, 2048] : [256, 512];
  return [{}, ...threads.flatMap((t) => batches.map((microBatch) => ({ threads: t, microBatch })))];
}

export function choose(scores: TuningScore[]): TuningScore {
  if (!scores.length) throw new Error("No successful baseline measurement.");
  const baseline = scores[0]!;
  const best = scores.reduce((a, b) => b.generation > a.generation ? b : a);
  return best.generation >= baseline.generation * 1.02 ? best : baseline;
}

/** Recheck in ABBA order so cold-start or background-load drift does not become a saved gain. */
export async function confirmWinner(baseline: TuningScore, provisional: TuningScore,
  evaluate: (settings: RuntimeSettings) => Promise<Omit<TuningScore, "settings">>, onStep?: () => void,
): Promise<{ baseline: TuningScore; best: TuningScore }> {
  const checked: Omit<TuningScore, "settings">[] = [];
  for (const settings of [baseline.settings, provisional.settings, provisional.settings, baseline.settings]) {
    checked.push(await evaluate(settings));
    onStep?.();
  }
  const average = (a: number, b: number, settings: RuntimeSettings): TuningScore => ({ settings,
    generation: (checked[a]!.generation + checked[b]!.generation) / 2,
    prompt: (checked[a]!.prompt + checked[b]!.prompt) / 2 });
  const a = average(0, 3, baseline.settings), b = average(1, 2, provisional.settings);
  return { baseline: a, best: choose([a, b]) };
}

const PROMPT = "Continue this description of a quiet garden in plain prose. " +
  "The garden has trees, paths, flowers and a pond. Describe the light, leaves, water and changing seasons. ".repeat(20);
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

/** Native completion timings exclude restart time. Cache disabled for comparable prefill. */
export async function measure(endpoint: Endpoint, signal: AbortSignal, fetchFn: typeof fetch = fetch): Promise<Omit<TuningScore, "settings">> {
  const generation: number[] = [], prompt: number[] = [];
  for (let i = 0; i < 4; i++) {
    signal.throwIfAborted();
    const count = i === 0 ? 16 : 128;
    const res = await fetchFn(endpoint.baseUrl.replace(/\/v1\/?$/, "") + "/completion", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${endpoint.apiKey}` },
      body: JSON.stringify({ prompt: PROMPT, n_predict: count, temperature: 0, seed: 42, cache_prompt: false, ignore_eos: true, stream: false }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
    });
    if (!res.ok) throw new Error(`Benchmark request failed (${res.status}).`);
    const { timings: t } = await res.json() as { timings?: Record<string, number> };
    if (!t || t.predicted_n !== count || !(t.prompt_n! > 0) ||
        !Number.isFinite(t.predicted_per_second) || !(t.predicted_per_second! > 0) ||
        !Number.isFinite(t.prompt_per_second) || !(t.prompt_per_second! > 0)) throw new Error("Incomplete benchmark timings.");
    if (i > 0) { generation.push(t.predicted_per_second!); prompt.push(t.prompt_per_second!); }
  }
  return { generation: median(generation), prompt: median(prompt) };
}

/** Includes split weights and projector, actual engine file, device and effective context. */
export function fingerprint(files: string[], binary: string, context: number, wanted = context): string {
  const stamp = (path: string) => { const s = statSync(path); return [path, s.size, s.mtimeMs, s.ctimeMs]; };
  return createHash("sha256").update(JSON.stringify({ version: 1, files: files.map(stamp), binary: stamp(binary), context, wanted,
    platform: process.platform, arch: process.arch, memory: totalmem(), cpus: cpus().map((c) => c.model) })).digest("hex");
}

export interface TuningProfile { context: number; wanted: number; fingerprint: string; baseline: TuningScore; best: TuningScore; at: number }
const scoreValid = (s: TuningScore | undefined) => !!s && validSettings(s.settings) && Number.isFinite(s.generation) && s.generation > 0 && Number.isFinite(s.prompt) && s.prompt > 0;

export class TuningProfiles {
  constructor(private readonly path: string) {}
  get(id: string, key: string): TuningProfile | null {
    const p = this.saved(id);
    return p?.fingerprint === key ? p : null;
  }
  saved(id: string): TuningProfile | null {
    const p = this.read()[id];
    return p && Number.isInteger(p.context) && p.context >= 4096 && Number.isInteger(p.wanted) && p.wanted >= p.context &&
      scoreValid(p.baseline) && scoreValid(p.best) && Number.isFinite(p.at) ? p : null;
  }
  save(id: string, p: TuningProfile): void {
    const all = { ...this.read(), [id]: p };
    writeFileSync(`${this.path}.tmp`, JSON.stringify(all, null, 2));
    renameSync(`${this.path}.tmp`, this.path);
  }
  private read(): Record<string, TuningProfile> {
    try {
      const v = JSON.parse(readFileSync(this.path, "utf8"));
      return v && typeof v === "object" && !Array.isArray(v) ? v : {};
    } catch { return {}; }
  }
}
