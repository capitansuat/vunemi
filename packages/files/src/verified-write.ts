import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, ftruncateSync, lstatSync, openSync, readSync, writeFileSync, type BigIntStats } from "node:fs";
import { t } from "@vunemi/i18n";

function changed(): never { throw Error(t("files.targetChanged")); }

function stamp(s: BigIntStats): string {
  if (!s.isFile() || s.nlink !== 1n) changed();
  return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(":");
}

/** Never inspect paths outside the active read roots. A missing stamp is a cache miss. */
export function readRevision(roots:import("./roots.js").Roots, path:string):string|undefined {
  try {
    const file=roots.resolve(path,"read");
    const identity=stamp(lstatSync(file,{bigint:true}));
    const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try {
      if(stamp(fstatSync(fd,{bigint:true}))!==identity)return;
      return "v1:"+createHash("sha256").update(JSON.stringify([file,identity])).digest("hex");
    } finally {closeSync(fd);}
  } catch { return undefined; }
}

function version(path: string) {
  const s = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  return s ? stamp(s) : null;
}

// The broker retains the same arguments object from preflight through approval.
// Abandoned approval cards do not keep paths or contents alive here.
export class WriteTargets {
  private readonly pending = new WeakMap<object, {path: string; version: string | null}>();

  capture(args: object, path: string) {
    const current = version(path);
    const previous = this.pending.get(args);
    if (previous && (previous.path !== path || previous.version !== current)) changed();
    if (!previous) this.pending.set(args, {path, version: current});
    return current;
  }

  write(args: object, path: string, text: string) {
    const before = this.capture(args, path);
    const flags = constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0);
    const fd = openSync(path, before === null ? flags | constants.O_CREAT | constants.O_EXCL : flags);
    try {
      const file = fstatSync(fd, {bigint:true});
      if (before !== null && stamp(file) !== before) changed();
      const bytes = Buffer.from(text);
      if (before !== null) ftruncateSync(fd);
      writeFileSync(fd, bytes);
      const saved = fstatSync(fd, {bigint:true});
      const expected = createHash("sha256").update(bytes).digest("hex");
      verify(path, saved, expected, true);
      // Keep only a digest. A later undo may have restored the same contents
      // in the same file with a newer timestamp.
      return () => verify(path, saved, expected, false);
    } finally { closeSync(fd); }
  }
}

function verify(path: string, saved: BigIntStats, expected: string, immediate: boolean) {
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const s = fstatSync(fd, {bigint:true});
    if (saved.dev !== s.dev || saved.ino !== s.ino || saved.size !== s.size ||
        (immediate && stamp(saved) !== stamp(s))) changed();
    const hash = createHash("sha256");
    const size = Number(saved.size);
    const block = Buffer.allocUnsafe(Math.min(size, 65536));
    for (let offset = 0; offset < size;) {
      const n = readSync(fd, block, 0, Math.min(block.length, size - offset), offset);
      if (!n) changed();
      hash.update(block.subarray(0,n));
      offset += n;
    }
    if (hash.digest("hex") !== expected || version(path) !== stamp(s)) changed();
  } finally { closeSync(fd); }
}
