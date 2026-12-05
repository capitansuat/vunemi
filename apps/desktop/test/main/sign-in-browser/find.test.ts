import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, expect, it } from "vitest";
import { findSignInBrowser, whichSync } from "../../../src/main/sign-in-browser/find.js";

const env = { ProgramFiles: "C:\\Program Files", "ProgramFiles(x86)": "C:\\Program Files (x86)", LOCALAPPDATA: "C:\\Users\\someone\\AppData\\Local" };
/** A computer with only these files, and these commands on PATH. */
const probe = (paths: string[], which: Record<string, string> = {}) => ({
  exists: (p: string) => paths.includes(p),
  which: (cmd: string) => which[cmd] ?? null,
  home: "/Users/someone",
  env,
});

describe("finding a browser to sign in with", () => {
  it("finds Chrome on a Mac before Edge", () => {
    const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
    expect(findSignInBrowser("darwin", probe([chrome, "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]))).toEqual({ name: "Chrome", path: chrome });
  });

  it("looks in the user's own Applications folder too", () => {
    const chromium = "/Users/someone/Applications/Chromium.app/Contents/MacOS/Chromium";
    expect(findSignInBrowser("darwin", probe([chromium]))).toEqual({ name: "Chromium", path: chromium });
  });

  it("prefers Edge on Windows", () => {
    const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
    expect(findSignInBrowser("win32", probe([edge, "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"]))).toEqual({ name: "Edge", path: edge });
  });

  it("finds Chrome in LocalAppData on Windows", () => {
    const chrome = "C:\\Users\\someone\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe";
    expect(findSignInBrowser("win32", probe([chrome]))).toEqual({ name: "Chrome", path: chrome });
  });

  it("finds Chromium on PATH on Linux, skipping a snap", () => {
    expect(findSignInBrowser("linux", probe([], { chromium: "/snap/bin/chromium", "chromium-browser": "/usr/bin/chromium-browser" }))).toEqual({ name: "Chromium", path: "/usr/bin/chromium-browser" });
  });

  it("is null when nothing is there", () => {
    for (const os of ["darwin", "win32", "linux"] as const) expect(findSignInBrowser(os, probe([]))).toBeNull();
  });
});

describe("a command on PATH", () => {
  it("is the first runnable file of that name, without a shell", () => {
    const empty = mkdtempSync(join(tmpdir(), "which-a-"));
    const bin = mkdtempSync(join(tmpdir(), "which-b-"));
    writeFileSync(join(bin, "fake-browser"), "#!/bin/sh\n");
    chmodSync(join(bin, "fake-browser"), 0o755);
    const path = [empty, bin].join(delimiter);
    expect(whichSync("fake-browser", path)).toBe(join(bin, "fake-browser"));
    expect(whichSync("not-there", path)).toBeNull();
    expect(whichSync("fake-browser", "")).toBeNull();
  });
});
