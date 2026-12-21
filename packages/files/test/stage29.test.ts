import { expect, it, vi } from "vitest";
import {
  chmodSync,
  mkdtempSync,
  writeFileSync,
  realpathSync,
  renameSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createFileTools, Roots } from "../src/index.js";
const hook = vi.hoisted(() => ({
  pending: undefined as (() => void) | undefined,
}));
vi.mock("node:fs", async (load) => {
  const fs = await load<typeof import("node:fs")>();
  return {
    ...fs,
    lstatSync: (file: string, options?: { bigint?: boolean }) => {
      if (options?.bigint && hook.pending) {
        const pending = hook.pending;
        hook.pending = undefined;
        pending();
      }
      return fs.lstatSync(file, options);
    },
  };
});
it
  .skipIf(process.platform === "win32")
  .each(["late", "replace", "stale", "permission"])(
  "verifies %s changes between descriptor and path checks",
  async (kind) => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "v29-")));
    try {
      const path = join(root, "a.csv"),
        data = "a,b\n1,2\n";
      writeFileSync(path, data, { mode: 0o600 });
      const read = createFileTools({
        roots: new Roots([root]),
        shadowDir: join(root, "shadow"),
      }).find((t) => t.name === "files_read")!;
      const result = read.run({ path, checks: { nonempty: true } } as never, {
        signal: new AbortController().signal,
        runId: "r",
        callId: "r.table1.call",
        handoff: async () => false,
        attach: () => {},
        offerUndo: () => {},
        tableRead: async (_, load) => {
          const bytes = await load();
          await new Promise((r) => setTimeout(r, 12));
          hook.pending = () => {
            if (kind === "replace") {
              const other = join(root, "other.csv");
              writeFileSync(other, data);
              renameSync(other, path);
              return;
            }
            chmodSync(path, 0o400);
            if (kind !== "permission") chmodSync(path, 0o600);
          };
          return kind === "stale" ? Buffer.from("a,b\n1,9\n") : bytes;
        },
      });
      if (kind === "late") await expect(result).resolves.toContain("1,2");
      else await expect(result).rejects.toThrow(/CSV changed during read/);
      expect(hook.pending).toBeUndefined();
    } finally {
      hook.pending = undefined;
      rmSync(root, { recursive: true, force: true });
    }
  },
);
