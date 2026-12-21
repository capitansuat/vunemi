import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { tmpdir, totalmem } from "node:os";
import { expect, it } from "vitest";
import { createModel } from "@vunemi/agent-core";
import { Subtasks } from "../../../../packages/agent-core/src/subtask.js";
import { EngineService } from "../../src/main/engine/service.js";
import { ModelStore } from "../../src/main/engine/models.js";
import { createSubagentModel, DEFAULT_MODEL_SETTINGS, modelConfig } from "../../src/main/providers.js";

// Opt in with an existing engine directory, installed main ID, second GGUF and server binary.
// Never write to the real model catalog or start a download.
const { VUNEMI_TEST_ENGINE: source, VUNEMI_TEST_MAIN: id, VUNEMI_TEST_CHILD: file, VUNEMI_TEST_BINARY: binary } = process.env;
it.skipIf(!source || !id || !file || !binary)("keeps the live parent loaded during isolated delegation", async () => {
  const main = new ModelStore(source!).get(id!)!;
  const dir = mkdtempSync(join(tmpdir(), "vunemi-dual-"));
  const store = new ModelStore(dir);
  const engine = new EngineService({ dir, binary: binary!, totalMemory: totalmem(), isBusy: () => true,
    onChange: () => {}, testModel: async () => false });
  try {
    for (const part of main.parts ?? [main]) symlinkSync(join(source!, part.file), join(dir, part.file));
    store.add(main);
    symlinkSync(file!, join(dir, basename(file!)));
    const second = store.add({ file: basename(file!), size: statSync(file!).size, name: "test", license: "", repo: "", commit: "", sha256: "" });
    const spec = "vunemi:" + id;
    const childSpec = "vunemi:" + second.id;
    const signal = AbortSignal.timeout(150_000);
    await engine.prepare(spec);
    const pid = engine.pid();
    const parent = createModel(spec, modelConfig(spec, DEFAULT_MODEL_SETTINGS, s => engine.endpoint(s)));
    const ask = async (content: string) => (await parent.chat({ tools: [], thinking: false, signal,
      messages: [{ role: "user", content }] }, () => {})).text.trim();
    expect(await ask("Reply with the number 17 only.")).toContain("17");
    const child = createSubagentModel(childSpec, DEFAULT_MODEL_SETTINGS, engine);
    const pidFile = join(dir, "subagent.pid");
    expect(existsSync(pidFile)).toBe(false);
    const pool = new Subtasks();
    pool.remember("r1", "lookup", "The order code is BLUE42.");
    pool.remember("r2", "lookup", "The order is confirmed.");
    const answer = await pool.execute({ id: "code", role: "analyze", question: "What is the order code?", sources: ["r1"] },
      child, signal, () => {}, async text => text);
    expect(answer.summary).toContain("BLUE42");
    const childPid = Number(readFileSync(pidFile, "utf8"));
    expect(childPid).toBeGreaterThan(0);
    expect(childPid).not.toBe(pid);
    expect((await engine.prepareSubagent(childSpec, signal))?.baseUrl).not.toBe(engine.endpoint(spec)?.baseUrl);
    expect(Number(readFileSync(pidFile, "utf8"))).toBe(childPid);
    await engine.releaseSubagent();
    expect(existsSync(pidFile)).toBe(false);
    expect(engine.pid()).toBe(pid);
    const report = await ask("Return only the order code from this analysis. " + answer.summary);
    expect(report).toContain("BLUE42");
    console.log({ spec, childSpec, summary: answer.summary, report, parentPid: pid, childPid });
  } finally {
    await engine.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
}, 180_000);
