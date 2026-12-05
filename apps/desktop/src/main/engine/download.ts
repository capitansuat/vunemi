import { createHash, type Hash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { statfs } from "node:fs/promises";
import { once } from "node:events";
import { join } from "node:path";
import { GiB, type ModelSource } from "./catalog.js";
import { HF, safeRemote } from "./search.js";

/**
 * Downloads a model file the user asked for. The address comes from a pinned
 * source, every redirect is checked, and the bytes are hashed on the way in:
 * a file is only renamed from `.part` once its SHA-256 matches, so nothing
 * unverified is ever loaded. Tens of gigabytes take a while and connections
 * drop, so what arrived is kept and the next attempt carries on from there.
 */

export interface DownloadProgress {
  received: number;
  total: number;
  bytesPerSecond: number;
}

export type DownloadErrorCode = "space" | "network" | "integrity" | "host" | "cancelled";

export class DownloadError extends Error {
  constructor(readonly code: DownloadErrorCode, message: string, readonly needed?: number) {
    super(message);
    this.name = "DownloadError";
  }
}

export interface DownloadOptions {
  signal: AbortSignal;
  onProgress?: (p: DownloadProgress) => void;
  fetchFn?: typeof fetch;
  base?: string;
  allowUrl?: (url: URL) => boolean;
  freeBytes?: (dir: string) => Promise<number>;
  /** The name on disk, when it must differ from the one in the repository. */
  saveAs?: string;
}

/** Room left over after the file: macOS misbehaves on a full disk. */
const SPARE = 2 * GiB;
const PROGRESS_MS = 250;
const MAX_REDIRECTS = 5;
const MODEL_FILE = /^[^/\\]+\.(gguf|bin|onnx)$/;

export function allowedUrl(url: URL): boolean {
  const host = url.hostname;
  return url.protocol === "https:" &&
    (host === "huggingface.co" || host.endsWith(".huggingface.co") || host.endsWith(".hf.co"));
}

export function downloadUrl(src: Pick<ModelSource, "repo" | "commit" | "file" | "remote">, base = HF): string {
  const path = (src.remote ?? src.file).split("/").map(encodeURIComponent).join("/");
  return `${base}/${src.repo}/resolve/${src.commit}/${path}`;
}

export function partPath(dir: string, file: string): string {
  return join(dir, `${file}.part`);
}

export async function freeBytesOf(dir: string): Promise<number> {
  const s = await statfs(dir);
  return s.bavail * s.bsize;
}

export async function download(src: ModelSource, dir: string, opts: DownloadOptions): Promise<string> {
  if (src.parts?.length) return downloadParts(src, dir, opts);
  const name = opts.saveAs ?? src.file;
  // GGUF for language models, ggml .bin for the speech model, ONNX for telling speakers apart; nothing else.
  if (!MODEL_FILE.test(src.file) || !MODEL_FILE.test(name) || name.startsWith(".")) {
    throw new DownloadError("host", `Refusing file name ${name}`);
  }
  if (src.remote !== undefined && !safeRemote(src.remote)) throw new DownloadError("host", `Refusing path ${src.remote}`);
  return downloadPinned({ url: downloadUrl(src, opts.base), name, size: src.size, sha256: src.sha256 }, dir, opts);
}

/**
 * A model split into numbered parts: each part is pinned and checked like a
 * single file, and they are kept side by side, where the engine looks for
 * the rest when it opens the first. Room for all of them is asked for before
 * any is fetched, so a full disk doesn't stop it halfway through.
 */
async function downloadParts(src: ModelSource, dir: string, opts: DownloadOptions): Promise<string> {
  const parts = src.parts!;
  for (const p of parts) {
    if (!MODEL_FILE.test(p.file) || p.file.startsWith(".") || (p.remote !== undefined && !safeRemote(p.remote))) {
      throw new DownloadError("host", `Refusing file name ${p.remote ?? p.file}`);
    }
  }
  if (parts[0]!.file !== src.file || opts.saveAs !== undefined) throw new DownloadError("host", `Refusing file name ${src.file}`);
  const left = parts.reduce((n, p) => {
    if (existsSync(join(dir, p.file))) return n;
    const part = partPath(dir, p.file);
    return n + p.size - (existsSync(part) ? Math.min(statSync(part).size, p.size) : 0);
  }, 0);
  mkdirSync(dir, { recursive: true });
  if (left > 0 && (await (opts.freeBytes ?? freeBytesOf)(dir)) < left + SPARE) {
    throw new DownloadError("space", "Not enough disk space", left + SPARE);
  }
  let done = 0;
  let first = "";
  for (const p of parts) {
    const offset = done;
    const path = await downloadPinned({ url: downloadUrl({ ...src, file: p.file, remote: p.remote }, opts.base), name: p.file, size: p.size, sha256: p.sha256 }, dir, {
      ...opts,
      // Each part's own check was made above, for all of them at once.
      freeBytes: async () => Number.MAX_SAFE_INTEGER,
      onProgress: (q) => opts.onProgress?.({ received: offset + q.received, total: src.size, bytesPerSecond: q.bytesPerSecond }),
    });
    first ||= path;
    done += p.size;
  }
  opts.onProgress?.({ received: src.size, total: src.size, bytesPerSecond: 0 });
  return first;
}

/** One file at a fixed address, of a known size and SHA-256. */
export interface PinnedFile {
  url: string;
  /** The name on disk: a plain file name, never a path. */
  name: string;
  size: number;
  sha256: string;
}

/** The download itself, for any pinned file; the caller decides which names and hosts it accepts. */
export async function downloadPinned(src: PinnedFile, dir: string, opts: DownloadOptions): Promise<string> {
  const name = src.name;
  if (!/^[^/\\]+$/.test(name) || name.startsWith(".")) throw new DownloadError("host", `Refusing file name ${name}`);
  mkdirSync(dir, { recursive: true });
  const final = join(dir, name);
  const part = partPath(dir, name);
  if (existsSync(final)) return final;

  let have = existsSync(part) ? statSync(part).size : 0;
  if (have > src.size) {
    rmSync(part);
    have = 0;
  }
  const needed = src.size - have + SPARE;
  if ((await (opts.freeBytes ?? freeBytesOf)(dir)) < needed) {
    throw new DownloadError("space", "Not enough disk space", needed);
  }

  let hash = createHash("sha256");
  if (have > 0) await hashInto(part, hash);

  if (have < src.size) {
    const res = await follow(src.url, have, opts);
    if (res.status === 200 && have > 0) {
      // The server sent the whole file, not the rest: start the file over.
      have = 0;
      hash = createHash("sha256");
    } else if (res.status !== 200 && res.status !== 206) {
      throw new DownloadError("network", `The server answered ${res.status}`);
    }
    await receive(res, part, have, src.size, hash, opts);
  }

  if (statSync(part).size !== src.size || hash.digest("hex") !== src.sha256) {
    rmSync(part, { force: true });
    throw new DownloadError("integrity", "The downloaded file does not match its checksum");
  }
  renameSync(part, final);
  return final;
}

async function hashInto(path: string, hash: Hash): Promise<void> {
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
}

/** Follows redirects by hand so each hop's address can be checked. */
async function follow(url: string, from: number, opts: DownloadOptions): Promise<Response> {
  const allow = opts.allowUrl ?? allowedUrl;
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!allow(new URL(current))) throw new DownloadError("host", `Refusing to download from ${new URL(current).host}`);
    let res: Response;
    try {
      res = await (opts.fetchFn ?? fetch)(current, {
        redirect: "manual",
        signal: opts.signal,
        headers: from > 0 ? { range: `bytes=${from}-` } : {},
      });
    } catch (err) {
      throw opts.signal.aborted ? new DownloadError("cancelled", "Cancelled") : new DownloadError("network", String(err));
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) throw new DownloadError("network", "Redirect without a location");
      current = new URL(location, current).toString();
      continue;
    }
    return res;
  }
  throw new DownloadError("network", "Too many redirects");
}

async function receive(res: Response, part: string, have: number, total: number, hash: Hash, opts: DownloadOptions): Promise<void> {
  const out = createWriteStream(part, { flags: have > 0 ? "a" : "w" });
  const started = Date.now();
  let received = have;
  let fresh = 0;
  let last = 0;
  const report = (force: boolean) => {
    const now = Date.now();
    if (!force && now - last < PROGRESS_MS) return;
    last = now;
    const seconds = Math.max((now - started) / 1000, 0.001);
    opts.onProgress?.({ received, total, bytesPerSecond: Math.round(fresh / seconds) });
  };
  try {
    if (!res.body) throw new DownloadError("network", "Empty response");
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      hash.update(chunk);
      received += chunk.length;
      fresh += chunk.length;
      if (!out.write(chunk)) await once(out, "drain");
      report(false);
    }
    report(true);
  } catch (err) {
    if (err instanceof DownloadError) throw err;
    throw opts.signal.aborted ? new DownloadError("cancelled", "Cancelled") : new DownloadError("network", String(err));
  } finally {
    await new Promise<void>((resolve) => out.end(resolve));
  }
}
