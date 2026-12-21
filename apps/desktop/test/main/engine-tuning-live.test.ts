import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { cpus, homedir, tmpdir, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { contextFor } from "../../src/main/engine/catalog.js";
import { EngineService } from "../../src/main/engine/service.js";
import { Engine, type LaunchSpec } from "../../src/main/engine/engine.js";
import { ModelStore, projectorFile, type InstalledModel } from "../../src/main/engine/models.js";
import { candidates, measure } from "../../src/main/engine/tuning.js";
import type { TuningScore } from "../../src/shared/ipc.js";

/** Explicit opt-in; reads installed weights, writes only a temporary profile and repository report. */
it.skipIf(process.env.VUNEMI_TUNING_LIVE !== "1")("measures installed weights with the real engine and independently rechecks the chosen settings", async () => {
  const source = join(homedir(), "Library/Application Support/Vunemi/engine");
  const binary = join(homedir(), ".vunemi-build/engine-cache/v1.1.1/llama-server");
  const requested = process.env.VUNEMI_TUNING_MODEL ?? "qwen4-35b-a3b-ud-q4_k_s";
  const model = (JSON.parse(readFileSync(join(source, "models.json"), "utf8")) as { models: InstalledModel[] }).models.find((m) => m.id === requested)!;
  expect(model).toBeDefined();
  const dir = mkdtempSync(join(tmpdir(), "vunemi-real-tuning-"));
  const rows: Array<TuningScore & { elapsedMs: number }> = [];
  const sampled: unknown[] = [];
  let service: EngineService | undefined;
  let verification: Engine | undefined;
  const started = Date.now();
  const reportDir = resolve("../../research/local-model-tuning-2026-12-07");
  mkdirSync(reportDir, { recursive: true });
  const context = model.context ?? contextFor(totalmem());
  const report = join(reportDir, `${model.id}-${context}.json`);
  try {
    for (const file of model.parts?.length ? model.parts.map((p) => p.file) : [model.file]) symlinkSync(join(source, file), join(dir, file));
    const projector = projectorFile(model.file);
    if (existsSync(join(source, projector))) symlinkSync(join(source, projector), join(dir, projector));
    const store = new ModelStore(dir);
    store.add(model);
    store.update(model.id, { context });
    let previous = "";
    service = new EngineService({
      dir, binary, totalMemory: totalmem(), isBusy: () => false, testModel: async () => true,
      onChange: (v) => {
        const stage = JSON.stringify(v.tuning);
        if (stage && stage !== previous) { previous = stage; console.log("LIVE_PROGRESS", stage); }
      },
      benchmark: async (endpoint, signal) => {
        const at = Date.now();
        const score = await measure(endpoint, signal, async (url, init) => {
          const response = await fetch(url, init);
          const data = await response.clone().json() as { timings?: unknown };
          sampled.push(data.timings);
          return response;
        });
        const progress = service!.view().tuning!;
        const all = candidates(totalmem(), cpus().length);
        const index = progress.completed;
        const settings = index < all.length ? all[index]! :
          (index === all.length || index === all.length + 3 ? progress.baseline!.settings : progress.best!.settings);
        rows.push({ settings, ...score, elapsedMs: Date.now() - at });
        console.log("LIVE_MEASURED", JSON.stringify(rows.at(-1)));
        return score;
      },
    });
    await service.tune(model.id);
    const view = service.view();
    expect(view.tuning?.state, view.tuning?.error).toBe("done");
    const profile = JSON.parse(readFileSync(join(dir, "performance.json"), "utf8"))[model.id];
    expect(profile.best.generation).toBeGreaterThanOrEqual(profile.baseline.generation);
    await service.dispose();
    service = undefined;
    verification = new Engine({ binary, isBusy: () => true });
    const spec: LaunchSpec = { id: model.id, path: join(dir, model.file), context: profile.context,
      ...(existsSync(join(dir, projector)) && { projector: join(dir, projector) }) };
    const rechecks: Array<TuningScore & { order: string }> = [];
    // A/B then B/A reduces the chance of attributing a warming or load trend to settings.
    for (const [order, settings] of [["baseline-1", profile.baseline.settings], ["best-1", profile.best.settings],
      ["best-2", profile.best.settings], ["baseline-2", profile.baseline.settings]] as const) {
      const endpoint = await verification.ensure({ ...spec, tuning: settings });
      const score = await measure(endpoint, AbortSignal.timeout(180_000));
      rechecks.push({ order, settings, ...score });
      console.log("LIVE_RECHECK", JSON.stringify(rechecks.at(-1)));
    }
    const summary = { model: model.id, context: profile.context, memoryGiB: totalmem() / 1024 ** 3,
      engine: "v1.1.1", started: new Date(started).toISOString(), elapsedMs: Date.now() - started,
      profile, candidateScores: rows, rawTimings: sampled, rechecks };
    writeFileSync(report, JSON.stringify(summary, null, 2));
    console.log("LIVE_REPORT", report);
  } catch (error) {
    writeFileSync(report, JSON.stringify({ model: model.id, elapsedMs: Date.now() - started, candidateScores: rows, rawTimings: sampled,
      error: error instanceof Error ? error.message : String(error), tuning: service?.view().tuning }, null, 2));
    throw error;
  } finally {
    await service?.dispose();
    await verification?.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}, 30 * 60_000);
