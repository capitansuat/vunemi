import { accessSync, constants, statSync } from "node:fs";
import { delimiter, join, posix, win32 } from "node:path";

/** A Chrome-family browser that can sign in for the pane (it speaks the DevTools protocol). */
export interface SignInBrowser {
  name: string;
  path: string;
}

/** What the search may look at; faked in tests. */
export interface BrowserProbe {
  exists(path: string): boolean;
  /** Full path of a command on PATH, or null. */
  which(cmd: string): string | null;
  home: string;
  env: Record<string, string | undefined>;
}

const MAC_APPS: [name: string, bundle: string, binary: string][] = [
  ["Chrome", "Google Chrome.app", "Google Chrome"],
  ["Edge", "Microsoft Edge.app", "Microsoft Edge"],
  ["Chromium", "Chromium.app", "Chromium"],
  ["Brave", "Brave Browser.app", "Brave Browser"],
];

const WINDOWS_APPS: [name: string, root: string, rest: string][] = [
  ["Edge", "ProgramFiles(x86)", "Microsoft\\Edge\\Application\\msedge.exe"],
  ["Edge", "ProgramFiles", "Microsoft\\Edge\\Application\\msedge.exe"],
  ["Chrome", "ProgramFiles", "Google\\Chrome\\Application\\chrome.exe"],
  ["Chrome", "ProgramFiles(x86)", "Google\\Chrome\\Application\\chrome.exe"],
  ["Chrome", "LOCALAPPDATA", "Google\\Chrome\\Application\\chrome.exe"],
];

const LINUX_COMMANDS: [name: string, cmd: string][] = [
  ["Chrome", "google-chrome"],
  ["Chrome", "google-chrome-stable"],
  ["Edge", "microsoft-edge"],
  ["Chromium", "chromium"],
  ["Chromium", "chromium-browser"],
  ["Brave", "brave-browser"],
];

/** The first Chrome-family browser installed, in the spec's order, or null. */
export function findSignInBrowser(os: NodeJS.Platform, probe: BrowserProbe): SignInBrowser | null {
  if (os === "darwin") {
    for (const dir of ["/Applications", posix.join(probe.home, "Applications")]) {
      for (const [name, bundle, binary] of MAC_APPS) {
        const path = posix.join(dir, bundle, "Contents", "MacOS", binary);
        if (probe.exists(path)) return { name, path };
      }
    }
    return null;
  }
  if (os === "win32") {
    for (const [name, root, rest] of WINDOWS_APPS) {
      const base = probe.env[root];
      if (!base) continue;
      const path = win32.join(base, rest);
      if (probe.exists(path)) return { name, path };
    }
    return null;
  }
  for (const [name, cmd] of LINUX_COMMANDS) {
    const path = probe.which(cmd);
    // A snap browser can't use a profile folder outside its sandbox.
    if (path && !path.startsWith("/snap/")) return { name, path };
  }
  return null;
}

/** The first runnable file called `cmd` in the PATH's folders, or null. No shell is run. */
export function whichSync(cmd: string, path: string = process.env.PATH ?? ""): string | null {
  for (const dir of path.split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, cmd);
    try {
      if (!statSync(candidate).isFile()) continue;
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Not here.
    }
  }
  return null;
}
