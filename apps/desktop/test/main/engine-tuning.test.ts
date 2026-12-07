import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { candidates, choose, validSettings, measure, fingerprint, TuningProfiles } from "../../src/main/engine/tuning.js";
import { serverArgs } from "../../src/main/engine/engine.js";

describe("local performance tuning", () => {
  it("accepts only bounded, typed runtime settings", () => {
    expect(validSettings({ threads: 8, microBatch: 1024 })).toBe(true);
    for (const x of [{ threads: 0 }, { threads: 2.5 }, { threads: 1000 }, { microBatch: 999 }, { args: "--host 0.0.0.0" }, null]) expect(validSettings(x)).toBe(false);
  });
  it("keeps baseline first and bounds the search on smaller computers", () => {
    const all = candidates(16 * 1024 ** 3, 8);
    expect(all[0]).toEqual({});
    expect(all.length).toBeLessThanOrEqual(7);
    expect(all.every(validSettings)).toBe(true);
    expect(all.every((x) => !x.microBatch || x.microBatch <= 512)).toBe(true);
  });
  it("retains baseline for noise and selects a meaningful generation gain", () => {
    const baseline = { settings: {}, generation: 40, prompt: 200 };
    expect(choose([baseline, { settings: { threads: 4 }, generation: 40.5, prompt: 500 }])).toEqual(baseline);
    expect(choose([baseline, { settings: { threads: 4 }, generation: 44, prompt: 190 }]).generation).toBe(44);
  });
  it("sets both logical and physical batch sizes and refuses unknown options", () => {
    const spec = { id: "m", path: "/m.gguf", context: 4096, tuning: { threads: 4, microBatch: 1024 } };
    const args = serverArgs(spec, 1234, "k");
    expect(args.slice(args.indexOf("-ub"), args.indexOf("-ub") + 2)).toEqual(["-ub", "1024"]);
    expect(args).toContain("-b");
    expect(args).toContain("-t");
    expect(() => serverArgs({ ...spec, tuning: { threads: -1 } }, 1, "k")).toThrow();
  });
  it("warms up, disables prompt cache and takes repeated medians", async () => {
    const bodies: Record<string, unknown>[] = [];
    const rates = [999, 30, 50, 40];
    const result = await measure({ baseUrl: "http://127.0.0.1:1234/v1", apiKey: "k" }, new AbortController().signal, async (_url, init) => {
      const body = JSON.parse(String(init?.body)); bodies.push(body);
      return new Response(JSON.stringify({ timings: { predicted_n: body.n_predict, prompt_n: 256, predicted_per_second: rates.shift(), prompt_per_second: 200 } }));
    });
    expect(result).toEqual({ generation: 40, prompt: 200 });
    expect(bodies).toHaveLength(4);
    expect(bodies.every((b) => b.cache_prompt === false && b.ignore_eos === true && b.seed === 42)).toBe(true);
  });
  it("rejects truncated generations and missing timings", async () => {
    await expect(measure({ baseUrl: "http://127.0.0.1:1/v1", apiKey: "k" }, new AbortController().signal,
      async () => new Response(JSON.stringify({ timings: { predicted_n: 1, prompt_n: 256, predicted_per_second: 100, prompt_per_second: 200 } })))).rejects.toThrow();
  });
});

it("invalidates profiles when the binary, split weights, projector or context change", () => {
  const dir = mkdtempSync(join(tmpdir(), "vunemi-profile-"));
  try {
    const files = ["part1", "part2", "projector"].map((n) => join(dir, n));
    const binary = join(dir, "engine");
    for (const path of [...files, binary]) writeFileSync(path, "original");
    const key = fingerprint(files, binary, 4096);
    const profiles = new TuningProfiles(join(dir, "profiles.json"));
    const score = { settings: {}, generation: 40, prompt: 200 };
    profiles.save("m", { context: 4096, wanted: 4096, fingerprint: key, baseline: score, best: score, at: Date.now() });
    expect(profiles.get("m", key)).not.toBeNull();
    expect(profiles.get("m", fingerprint(files, binary, 8192))).toBeNull();
    for (const path of [...files, binary]) {
      const before = fingerprint(files, binary, 4096);
      writeFileSync(path, "changed data");
      expect(fingerprint(files, binary, 4096)).not.toBe(before);
      writeFileSync(path, "original");
    }
    writeFileSync(join(dir, "profiles.json"), "{broken");
    expect(profiles.get("m", key)).toBeNull();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it("rejects a provisional winner when ABBA confirmation shows only timing drift", async () => {
  const { confirmWinner } = await import("../../src/main/engine/tuning.js");
  const baseline = { settings: {}, generation: 20, prompt: 200 };
  const provisional = { settings: { threads: 5 }, generation: 30, prompt: 250 };
  const order: unknown[] = [];
  const confirmed = await confirmWinner(baseline, provisional, async (settings) => {
    order.push(settings);
    return { generation: 40, prompt: 300 };
  });
  expect(order).toEqual([{}, { threads: 5 }, { threads: 5 }, {}]);
  expect(confirmed.best.settings).toEqual({});
  expect(confirmed.baseline.generation).toBe(40);
});
it("keeps a winner only when its confirmed generation gain meets the threshold", async () => {
  const { confirmWinner } = await import("../../src/main/engine/tuning.js");
  const confirmed = await confirmWinner({ settings: {}, generation: 40, prompt: 200 },
    { settings: { threads: 5 }, generation: 44, prompt: 250 },
    async (settings) => ({ generation: settings.threads ? 44 : 40, prompt: 250 }));
  expect(confirmed.best.settings).toEqual({ threads: 5 });
});
