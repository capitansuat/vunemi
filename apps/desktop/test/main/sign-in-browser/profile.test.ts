import { spawn } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { openOnMac, quitBrowser, readProfileCookies } from "../../../src/main/sign-in-browser/profile.js";

const fixture = fileURLToPath(new URL("../fixtures/fake-cdp-browser.mjs", import.meta.url));

/** A "browser" that records its arguments and speaks DevTools on fds 3 and 4. */
function fakeBrowser(): { path: string; argsFile: string } {
  const dir = mkdtempSync(join(tmpdir(), "fake-browser-"));
  const argsFile = join(dir, "args.txt");
  const path = join(dir, "browser");
  writeFileSync(path, `#!/bin/sh\nprintf '%s\\n' "$@" > '${argsFile}'\nexec '${process.execPath}' '${fixture}'\n`);
  chmodSync(path, 0o755);
  return { path, argsFile };
}

describe.skipIf(process.platform === "win32")("the sign-in profile, after the browser quit", () => {
  it("is reopened out of sight over the pipe, its cookies read, and closed again", async () => {
    const { path, argsFile } = fakeBrowser();
    const cookies = await readProfileCookies(path, "/p");
    expect(cookies.map((c) => c.domain)).toEqual([".shop.example"]);
    const args = readFileSync(argsFile, "utf8").trim().split("\n");
    // --restore-last-session brings back session cookies (many sites' sign-ins); --no-startup-window keeps tabs closed.
    expect(args).toEqual(["--user-data-dir=/p", "--remote-debugging-pipe", "--no-first-run", "--no-default-browser-check", "--no-startup-window", "--restore-last-session"]);
  });

  it("asks the browser to quit as Ctrl+C would (a normal quit that saves cookies) and waits for it", async () => {
    // Chrome treats SIGTERM as the session ending and skips writing its cookies; SIGINT is a normal quit.
    const child = spawn(process.execPath, ["-e", "process.on('SIGINT', () => setTimeout(() => process.exit(0), 50)); process.on('SIGTERM', () => process.exit(3)); setInterval(() => {}, 1000)"]);
    await new Promise((r) => setTimeout(r, 200));
    await quitBrowser(child, "darwin");
    expect(child.exitCode).toBe(0);
  });

  it("is done at once when the browser already quit", async () => {
    const child = spawn(process.execPath, ["-e", "0"]);
    await new Promise((r) => child.once("exit", r));
    await expect(quitBrowser(child, "darwin")).resolves.toBeUndefined();
  });
});

describe("starting the browser on a Mac", () => {
  const binary = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const ps = (alive: boolean) => [
    `  101 ${binary} --user-data-dir=/Users/someone/own-profile`,
    ...(alive ? [`  202 ${binary} --user-data-dir=/p --no-first-run https://shop.example/`] : []),
    `  203 /Applications/Google Chrome.app/Contents/Frameworks/Helper --type=renderer --user-data-dir=/p`,
  ];

  it("goes through macOS (open), so the browser answers for itself, and finds its process", async () => {
    const runs: string[][] = [];
    const browser = await openOnMac(binary, ["--user-data-dir=/p", "--no-first-run", "https://shop.example/"], {
      run: (cmd, args) => void runs.push([cmd, ...args]),
      list: () => ps(true),
      pollMs: 5,
    });
    expect(runs).toEqual([["open", "-na", "/Applications/Google Chrome.app", "--args", "--user-data-dir=/p", "--no-first-run", "https://shop.example/"]]);
    expect(browser.pid).toBe(202);
  });

  it("finds the exact profile when its Application Support path contains spaces", async () => {
    vi.useFakeTimers();
    try {
      const profile = "--user-data-dir=/Users/test/Library/Application Support/Vunemi/sign-in-browser";
      const pending = openOnMac(binary, [profile, "--no-first-run", "https://shop.example/"], {
        run: () => {},
        list: () => [
          `101 ${binary} ${profile}-other --no-first-run`,
          `102 ${binary} ${profile} backup --no-first-run`,
          `202 ${binary} ${profile} --no-first-run https://shop.example/`,
        ],
        pollMs: 15_000,
      });
      const result = expect(pending).resolves.toMatchObject({ pid: 202 });
      await vi.advanceTimersByTimeAsync(15_000);
      await result;
    } finally {
      vi.useRealTimers();
    }
  });

  it("says it exited once its process is gone", async () => {
    let alive = true;
    const browser = await openOnMac(binary, ["--user-data-dir=/p"], { run: () => {}, list: () => ps(alive), pollMs: 5 });
    const exited = new Promise<void>((resolve) => browser.once("exit", () => resolve()));
    alive = false;
    await exited;
    expect(browser.exitCode).toBe(0);
  });
});
