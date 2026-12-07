import { mkdtempSync, rmSync, writeFileSync, readFileSync, copyFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Endpoint } from "../../src/main/engine/engine.js";
import { EngineService } from "../../src/main/engine/service.js";
import { ModelStore } from "../../src/main/engine/models.js";
const FAKE = fileURLToPath(new URL("./fixtures/fake-llama-server.mjs", import.meta.url));
let dir: string, binary: string, service: EngineService;
let busy = false;
beforeEach(() => {
  busy = false;
  dir = mkdtempSync(join(tmpdir(), "vunemi-tuning-"));
  binary = join(dir, "fake-llama-server.mjs");
  copyFileSync(FAKE, binary);
  chmodSync(binary, 0o755);
  writeFileSync(join(dir, "tiny.gguf"), "GGUF");
  new ModelStore(dir).add({ repo: "", commit: "", file: "tiny.gguf", size: 4, sha256: "", name: "tiny", license: "local" });
});
afterEach(async () => { await service?.dispose(); rmSync(dir, { recursive: true, force: true }); });
function make(benchmark = vi.fn(async (_endpoint: Endpoint, _signal: AbortSignal) => ({ generation: 40, prompt: 200 }))) {
  service = new EngineService({ dir, binary, totalMemory: 16 * 1024 ** 3, isBusy: () => busy, testModel: async () => true, onChange: () => {}, benchmark });
  return service;
}
it.skipIf(process.platform === "win32")("measures and persists a winner and applies it on the next launch", async () => {
  make(vi.fn(async (endpoint: Endpoint) => {
    const args = await (await fetch(endpoint.baseUrl.replace("/v1", "/args"), { headers: { Authorization: `Bearer ${endpoint.apiKey}` } })).json() as string[];
    return { generation: args.includes("-t") ? 40 : 20, prompt: 200 };
  }));
  await service.tune("tiny");
  expect(service.view().tuning?.state).toBe("done");
  expect(service.view().installed[0]?.performance?.best.generation).toBe(40);
  await service.prepare("vunemi:tiny");
  const ep = service.endpoint("vunemi:tiny")!;
  const args = await (await fetch(ep.baseUrl.replace("/v1", "/args"), { headers: { Authorization: `Bearer ${ep.apiKey}` } })).json();
  expect(args).toContain("-t");
  await service.unload();
  writeFileSync(join(dir, "tiny.gguf"), "GGUF changed");
  expect(service.view().installed[0]?.performance).toBeUndefined();
  await service.prepare("vunemi:tiny");
  const again = service.endpoint("vunemi:tiny")!;
  const plain = await (await fetch(again.baseUrl.replace("/v1", "/args"), { headers: { Authorization: `Bearer ${again.apiKey}` } })).json();
  expect(plain).not.toContain("-t");
}, 15000);
it("refuses to start while a task is running or queued", async () => {
  make(); busy = true;
  await expect(service.tune("tiny")).rejects.toThrow();
  expect(service.view().tuning).toBeUndefined();
});
it.skipIf(process.platform === "win32")("cancels, defers new preparation, blocks mutations and preserves the previous profile", async () => {
  const benchmark = vi.fn(async (_endpoint: Endpoint, _signal: AbortSignal) => ({ generation: 40, prompt: 200 }));
  make(benchmark);
  await service.tune("tiny");
  const previous = readFileSync(join(dir, "performance.json"), "utf8");
  let entered!: () => void;
  const started = new Promise<void>((r) => { entered = r; });
  benchmark.mockImplementation(async (_endpoint: unknown, signal: AbortSignal) => {
    entered();
    await new Promise<void>((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
    return { generation: 999, prompt: 999 };
  });
  const tuning = service.tune("tiny");
  await started;
  let prepared = false;
  const waiting = service.prepare("vunemi:tiny").then(() => { prepared = true; });
  await expect(service.setContext("tiny", 4096)).rejects.toThrow();
  await expect(service.remove("tiny")).rejects.toThrow();
  await expect(service.tune("tiny")).rejects.toThrow();
  expect(service.endpoint("vunemi:tiny")).toBeNull();
  expect(prepared).toBe(false);
  service.cancelTuning();
  await tuning;
  await waiting;
  expect(service.view().tuning?.state).toBe("cancelled");
  expect(service.endpoint("vunemi:tiny")).not.toBeNull();
  expect(readFileSync(join(dir, "performance.json"), "utf8")).toBe(previous);
}, 15000);
it.skipIf(process.platform === "win32")("a failed baseline restores the previously loaded model", async () => {
  make(vi.fn(async () => { throw new Error("missing timings"); }));
  await service.prepare("vunemi:tiny");
  await service.tune("tiny");
  expect(service.view().tuning?.state).toBe("failed");
  expect(service.endpoint("vunemi:tiny")).not.toBeNull();
  expect(service.view().installed[0]?.performance).toBeUndefined();
});

it.skipIf(process.platform === "win32")("uses the real authenticated native completion protocol through the engine", async () => {
  service = new EngineService({ dir, binary, totalMemory: 16 * 1024 ** 3, isBusy: () => false, testModel: async () => true, onChange: () => {} });
  await service.tune("tiny");
  expect(service.view().tuning).toMatchObject({ state: "done", baseline: { generation: 20, prompt: 200 }, best: { generation: 40, prompt: 300 } });
});

it.skipIf(process.platform === "win32")("cancels during startup and leaves no server or profile", async () => {
  let sawStart!: () => void;
  const started = new Promise<void>((resolve) => { sawStart = resolve; });
  service = new EngineService({ dir, binary, totalMemory: 16 * 1024 ** 3, isBusy: () => false, testModel: async () => true,
    onChange: (v) => { if (v.engine.state === "starting") sawStart(); } });
  const run = service.tune("tiny");
  await started;
  service.cancelTuning();
  await run;
  expect(service.view().tuning?.state).toBe("cancelled");
  expect(service.pid()).toBeNull();
  expect(service.view().installed[0]?.performance).toBeUndefined();
});

it.skipIf(process.platform === "win32")("rejects context changes and corrupt persisted runtime options", async () => {
  make();
  await service.tune("tiny");
  await service.setContext("tiny", 4096);
  expect(service.view().installed[0]?.performance).toBeUndefined();
  const path = join(dir, "performance.json");
  const profiles = JSON.parse(readFileSync(path, "utf8"));
  profiles.tiny.best.settings = { args: "--host 0.0.0.0" };
  writeFileSync(path, JSON.stringify(profiles));
  expect(service.view().installed[0]?.performance).toBeUndefined();
});

it.skipIf(process.platform === "win32")("shows measured speeds at a reduced fitted context and invalidates when the requested context changes", async () => {
  service = new EngineService({ dir, binary, totalMemory: 16 * 1024 ** 3, isBusy: () => false, testModel: async () => true, onChange: () => {},
    manager: { fit: async () => ({ context: 4096, tight: false }) }, benchmark: async () => ({ generation: 40, prompt: 200 }) });
  await service.tune("tiny");
  expect(service.view().tuning?.state).toBe("done");
  expect(service.view().installed[0]?.performance).toMatchObject({ context: 4096, best: { generation: 40 } });
  await service.setContext("tiny", 8192);
  expect(service.view().installed[0]?.performance).toBeUndefined();
});

it.skipIf(process.platform === "win32")("does not persist a false gain caused by baseline timing drift", async () => {
  let call = 0;
  make(vi.fn(async () => ({ generation: call++ === 0 ? 20 : 40, prompt: 200 })));
  await service.tune("tiny");
  expect(service.view().tuning).toMatchObject({ state: "done", total: 9, completed: 9 });
  expect(service.view().installed[0]?.performance).toMatchObject({ baseline: { generation: 40 }, best: { settings: {}, generation: 40 } });
});
