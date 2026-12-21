import { validSettings } from "./tuning.js";
import type { RuntimeSettings } from "../../shared/ipc.js";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { totalmem } from "node:os";

/**
 * Runs the built-in model server. One process at a time, on 127.0.0.1 with a
 * fresh port and key each launch, so nothing else on the Mac can talk to it.
 * A loaded model holds gigabytes, so the process goes when Vunemi has had
 * nothing to do for a while, and comes back on the next task.
 */

export type EngineStateName = "absent" | "idle" | "starting" | "ready" | "failed";

export interface EngineSnapshot {
  state: EngineStateName;
  model: string | null;
  error?: string;
  /** Why it failed, when its output says: the memory ran out, or the model file couldn't be loaded. */
  cause?: FailureCause;
}

export type FailureCause = "memory" | "model";

export interface Endpoint {
  baseUrl: string;
  apiKey: string;
}

export interface LaunchSpec {
  id: string;
  path: string;
  context: number;
  /** The vision part, when the model has one on disk. */
  projector?: string;
  /** Serves embeddings instead of chat, one sequence at a time, pooled this way. */
  pooling?: "mean" | "last";
  tuning?: RuntimeSettings;
}

export interface EngineOptions {
  /** The llama-server binary; null when this build has none. */
  binary: string | null;
  /** True while a task runs or waits: then the engine is never unloaded. */
  isBusy: () => boolean;
  onChange?: (s: EngineSnapshot) => void;
  idleMs?: number;
  readyTimeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  /**
   * Where the running server's pid is kept. macOS does not stop a child when
   * its parent dies, so after a crash the server would hold its gigabytes
   * until someone noticed; the next Vunemi reads this and stops it.
   */
  pidFile?: string;
}

const IDLE_MS = 15 * 60_000;
const READY_MS = 3 * 60_000;
const STOP_GRACE_MS = 3_000;
const STOPPED = "The engine stopped while loading the model.";

/** Measured on the local 35B model: 2048 cuts cold prefill by ~11%.
 * Keep the original 512 on smaller Macs, where a larger compute graph competes
 * with the model and KV cache for unified memory. Embeddings have their own batch. */
export function serverArgs(spec: LaunchSpec, port: number, apiKey: string, memoryBytes = totalmem()): string[] {
  if (spec.tuning && !validSettings(spec.tuning)) throw new Error("Invalid runtime settings.");
  if (spec.pooling) {
    // The whole context goes to one sequence, and a sequence must fit one batch.
    const n = String(spec.context);
    return [
      "-m", spec.path, "--host", "127.0.0.1", "--port", String(port), "--api-key", apiKey,
      "--embedding", "--pooling", spec.pooling, "-c", n, "-b", n, "-ub", n, "-np", "1", "-ngl", "999", "--no-webui",
    ];
  }
  return [
    "-m", spec.path, "--host", "127.0.0.1", "--port", String(port), "--api-key", apiKey,
    "--jinja", "-c", String(spec.context), "-fa", "on", "-ngl", "999", "--no-webui",
    "-ub", String(spec.tuning?.microBatch ?? (memoryBytes >= 32 * 1024 ** 3 ? 2048 : 512)),
    ...(spec.tuning?.microBatch ? ["-b", String(Math.max(512, spec.tuning.microBatch))] : []),
    ...(spec.tuning?.threads ? ["-t", String(spec.tuning.threads)] : []),
    ...(spec.projector ? ["--mmproj", spec.projector] : []),
  ];
}

function sameLaunch(a: LaunchSpec, b: LaunchSpec): boolean {
  return a.id === b.id && a.path === b.path && a.context === b.context && a.projector === b.projector && a.pooling === b.pooling && a.tuning?.threads === b.tuning?.threads && a.tuning?.microBatch === b.tuning?.microBatch;
}

export class Engine {
  private state: EngineSnapshot;
  private child: ChildProcess | null = null;
  private current: { spec: LaunchSpec; endpoint: Endpoint } | null = null;
  private starting: Promise<Endpoint> | null = null;
  /** A launch asked for but not begun yet (the previous process is still stopping). */
  private queued: { spec: LaunchSpec; promise: Promise<Endpoint> } | null = null;
  private restarts = 0;
  private idleTimer: NodeJS.Timeout | null = null;
  private touchedAt: number | null = null;
  /**
   * Bumped by every launch and every stop. A launch that is no longer the
   * latest ends quietly: the process and state now belong to whatever came after.
   */
  private generation = 0;

  constructor(private readonly opts: EngineOptions) {
    this.state = { state: opts.binary ? "idle" : "absent", model: null };
    if (opts.pidFile && opts.binary) reapStale(opts.pidFile, opts.binary);
  }

  get snapshot(): EngineSnapshot {
    return { ...this.state };
  }

  endpoint(id: string): Endpoint | null {
    return this.state.state === "ready" && this.current?.spec.id === id ? this.current.endpoint : null;
  }

  /** The server's process while one runs or starts, for measuring its memory. */
  pid(): number | null {
    return this.child?.pid ?? null;
  }

  /** What the running (or starting) server was launched with. */
  loaded(): LaunchSpec | null {
    return this.current?.spec ?? null;
  }

  ensure(spec: LaunchSpec, signal?: AbortSignal): Promise<Endpoint> {
    signal?.throwIfAborted();
    if (!this.opts.binary) return Promise.reject(new Error("This Vunemi has no built-in engine."));
    this.touch();
    // The same model with another context length is a new launch.
    if (this.current && sameLaunch(this.current.spec, spec)) {
      if (this.state.state === "ready") return Promise.resolve(this.current.endpoint);
      if (this.starting) return this.starting;
    }
    // Two callers asking at once get the same launch, not two processes.
    if (this.queued && sameLaunch(this.queued.spec, spec)) return this.queued.promise;
    const promise = this.stop().then(() => {
      this.restarts = 0;
      return this.launch(spec, signal);
    });
    const queued = { spec, promise };
    this.queued = queued;
    void promise.finally(() => {
      if (this.queued === queued) this.queued = null;
    }).catch(() => {});
    return promise;
  }

  /** When something last happened, for the model manager; null before anything has. */
  usedAt(): number | null {
    return this.touchedAt;
  }

  /** Something happened: the idle clock starts again. */
  touch(maxIdleMs = Infinity): void {
    this.touchedAt = Date.now();
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.onIdle(), Math.min(maxIdleMs,this.opts.idleMs ?? IDLE_MS));
    this.idleTimer.unref();
  }

  async stop(): Promise<void> {
    this.generation++;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    const child = this.child;
    if (this.opts.pidFile) rmSync(this.opts.pidFile, { force: true });
    // Cleared first, so the exit that follows is not taken for a crash.
    this.child = null;
    this.current = null;
    this.starting = null;
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
      const exited = once(child, "exit");
      const late = new Promise((r) => setTimeout(r, STOP_GRACE_MS).unref());
      if ((await Promise.race([exited.then(() => "exited"), late])) !== "exited") child.kill("SIGKILL");
    }
    if (this.state.state !== "absent" && this.state.state !== "idle") this.set({ state: "idle", model: null });
  }

  private launch(spec: LaunchSpec, signal?: AbortSignal): Promise<Endpoint> {
    const generation = ++this.generation;
    this.set({ state: "starting", model: spec.id });
    const started = this.start(spec, generation, signal).then(
      (endpoint) => {
        if (generation !== this.generation) throw new Error(STOPPED);
        this.set({ state: "ready", model: spec.id });
        this.touch();
        return endpoint;
      },
      (err: unknown) => {
        // Stopped on purpose meanwhile, perhaps relaunched: not this launch's failure.
        if (generation !== this.generation) throw err;
        const child = this.child;
        this.child = null;
        this.current = null;
        child?.kill("SIGKILL");
        const message = err instanceof Error ? err.message : String(err);
        const cause = err instanceof Error ? (err.cause as FailureCause | undefined) : undefined;
        this.set({ state: "failed", model: spec.id, error: message, ...(cause && { cause }) });
        throw err;
      },
    );
    this.starting = started;
    void started.finally(() => {
      if (this.starting === started) this.starting = null;
    }).catch(() => {});
    return started;
  }

  private async start(spec: LaunchSpec, generation: number, signal?: AbortSignal): Promise<Endpoint> {
    const port = await freePort();
    // Stopped while a port was found: nothing is spawned.
    if (generation !== this.generation) throw new Error(STOPPED);
    signal?.throwIfAborted();
    const apiKey = randomBytes(24).toString("hex");
    const endpoint = { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey };
    const child = spawn(this.opts.binary!, serverArgs(spec, port, apiKey), {
      stdio: ["ignore", "ignore", "pipe"],
      env: this.opts.env ?? process.env,
    });
    this.child = child;
    this.current = { spec, endpoint };
    if (this.opts.pidFile && child.pid) writeFileSync(this.opts.pidFile, String(child.pid));
    let tail = "";
    child.stderr?.on("data", (d: Buffer) => { tail = (tail + d.toString()).slice(-4_000); });
    let exited = false;
    child.once("exit", () => {
      exited = true;
      this.onExit(child, tail);
    });
    child.once("error", () => { exited = true; });

    const deadline = Date.now() + (this.opts.readyTimeoutMs ?? READY_MS);
    while (Date.now() < deadline) {
      signal?.throwIfAborted();
      if (exited) {
        const cause = causeOf(tail);
        throw new Error(lastLine(tail) || STOPPED, cause ? { cause } : undefined);
      }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2_000) });
        if (res.ok) return endpoint;
      } catch {
        // Not listening yet.
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error("The engine did not get ready in time.");
  }

  private onExit(child: ChildProcess, tail: string): void {
    if (child !== this.child) return; // stopped on purpose, or replaced
    const spec = this.current?.spec;
    this.child = null;
    this.current = null;
    if (this.state.state !== "ready" || !spec) return; // a failed start is handled by start()
    if (this.restarts < 1) {
      this.restarts++;
      void this.launch(spec).catch(() => {});
      return;
    }
    const cause = causeOf(tail);
    this.set({ state: "failed", model: spec.id, error: lastLine(tail) || "The engine stopped unexpectedly.", ...(cause && { cause }) });
  }

  private onIdle(): void {
    if (!this.child) return;
    if (this.opts.isBusy()) {
      this.touch();
      return;
    }
    void this.stop();
  }

  private set(state: EngineSnapshot): void {
    this.state = state;
    this.opts.onChange?.(this.snapshot);
  }
}

/** Stops a server a previous Vunemi left running, and nothing else. */
function reapStale(pidFile: string, binary: string): void {
  let pid: number;
  try {
    pid = Number(readFileSync(pidFile, "utf8").trim());
  } catch {
    return;
  }
  rmSync(pidFile, { force: true });
  if (!Number.isInteger(pid) || pid <= 1) return;
  // By now the pid may belong to anything: only our own engine is stopped.
  if (!staleEngine(pid, binary)) return;
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // Already gone.
  }
}

/**
 * What the system says a process is: its command line from `ps` on macOS
 * and Linux, its program's path on Windows (which has no `ps`). Null when
 * it is gone or can't be read.
 */
export function processPath(pid: number, system: NodeJS.Platform = process.platform): string | null {
  if (!Number.isInteger(pid) || pid <= 1) return null;
  try {
    const out = system === "win32"
      ? execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-Process -Id ${pid} -ErrorAction Stop).Path`], { encoding: "utf8", windowsHide: true, timeout: 15_000 })
      : execFileSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" });
    return out.trim() || null;
  } catch {
    return null;
  }
}

/**
 * Whether that pid is our engine. Windows compares the program's whole path
 * (in any letter case); elsewhere the command must start with the engine.
 */
export function staleEngine(pid: number, binary: string, system: NodeJS.Platform = process.platform, read: (pid: number) => string | null = (p) => processPath(p, system)): boolean {
  const seen = read(pid);
  if (!seen) return false;
  if (system === "win32") return seen.toLowerCase() === binary.toLowerCase();
  return seen.startsWith(`${binary} `) || seen.includes(` ${binary} `);
}

/**
 * What llama-server's output says about a failure. Memory first: a buffer it
 * couldn't allocate is also reported as an error loading the model.
 */
function causeOf(tail: string): FailureCause | undefined {
  if (/failed to allocate|out of memory|insufficient memory|not enough memory|unable to allocate/i.test(tail)) return "memory";
  if (/unknown model architecture|check_tensor_dims|wrong number of tensors|invalid magic|error loading model/i.test(tail)) return "model";
  return undefined;
}

function lastLine(text: string): string {
  return text.trim().split("\n").filter(Boolean).at(-1)?.trim() ?? "";
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address ? resolve(address.port) : reject(new Error("no port"))));
    });
  });
}
