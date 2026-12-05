import { type ChildProcess, spawn } from "node:child_process";
import type { Readable, Writable } from "node:stream";

type Pending = { resolve: (value: any) => void; reject: (error: Error) => void };

/**
 * The Chrome DevTools Protocol over the pipe Chrome opens with --remote-debugging-pipe:
 * commands go to the browser's fd 3, answers and events come back on its fd 4, each
 * message is JSON followed by a NUL byte. Only Vunemi holds the pipe; no port is open.
 */
export class PipeCdp {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Map<string, Set<(params: any) => void>>();
  private buffer = Buffer.alloc(0);
  private closed = false;

  constructor(
    private readonly write: NodeJS.WritableStream,
    read: NodeJS.ReadableStream,
  ) {
    read.on("data", (chunk: Buffer | string) => this.receive(chunk));
    read.on("end", () => this.close());
    read.on("error", () => this.close());
    write.on("error", () => this.close());
  }

  send<T = any>(method: string, params: object = {}): Promise<T> {
    if (this.closed) return Promise.reject(new Error("closed"));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.write.write(JSON.stringify({ id, method, params }) + "\0");
    });
  }

  /** Listens for an event; returns a function that stops listening. */
  on(event: string, listener: (params: any) => void): () => void {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(listener);
    return () => set.delete(listener);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const { reject } of this.pending.values()) reject(new Error("closed"));
    this.pending.clear();
    this.listeners.get("close")?.forEach((listener) => listener({}));
  }

  private receive(chunk: Buffer | string): void {
    // Kept as bytes until a NUL arrives, so a character split across chunks stays whole.
    this.buffer = Buffer.concat([this.buffer, typeof chunk === "string" ? Buffer.from(chunk) : chunk]);
    let end: number;
    while ((end = this.buffer.indexOf(0)) !== -1) {
      const text = this.buffer.subarray(0, end).toString("utf8");
      this.buffer = this.buffer.subarray(end + 1);
      let message: any;
      try {
        message = JSON.parse(text);
      } catch {
        continue;
      }
      this.dispatch(message);
    }
  }

  private dispatch(message: any): void {
    if (typeof message.id === "number") {
      const waiting = this.pending.get(message.id);
      if (!waiting) return;
      this.pending.delete(message.id);
      if (message.error) waiting.reject(new Error(message.error.message ?? "DevTools error"));
      else waiting.resolve(message.result ?? {});
    } else if (typeof message.method === "string") {
      this.listeners.get(message.method)?.forEach((listener) => listener(message.params ?? {}));
    }
  }
}

/** Starts a browser with the DevTools pipe on fds 3 and 4. */
export function launchBrowser(path: string, args: string[]): { child: ChildProcess; cdp: PipeCdp } {
  const child = spawn(path, args, { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], detached: false });
  const cdp = new PipeCdp(child.stdio[3] as Writable, child.stdio[4] as Readable);
  child.on("exit", () => cdp.close());
  child.on("error", () => cdp.close());
  return { child, cdp };
}
