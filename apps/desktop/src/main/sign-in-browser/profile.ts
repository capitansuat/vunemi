import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { launchBrowser } from "./cdp-pipe.js";
import type { ChromeCookie } from "./cookies.js";
import type { BrowserProcess } from "./handoff.js";

/** How long the browser gets to quit (and save its cookies) before it is stopped. */
const QUIT_MS = 15_000;
/** How long reading the closed profile may take. */
const READ_MS = 20_000;

/**
 * Starts the browser as the user would: no debugging, no automation flags. On a Mac through
 * macOS (open), not as Vunemi's child: a child counts Vunemi as the app answering for it, and
 * Chrome then loses what Vunemi isn't allowed (Bluetooth, the Touch ID and iCloud passkey choices).
 */
export async function spawnPlain(path: string, args: string[]): Promise<BrowserProcess> {
  if (process.platform === "darwin" && path.includes(".app/Contents/MacOS/")) return openOnMac(path, args);
  const child = spawn(path, args, { stdio: "ignore", detached: false });
  child.on("error", () => {});
  return child;
}

export interface MacLaunchDeps {
  run: (cmd: string, args: string[]) => void;
  /** `ps` lines: pid, then the command line. */
  list: () => string[];
  pollMs: number;
}

const macDeps: MacLaunchDeps = {
  run: (cmd, args) => spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref(),
  list: () => execFileSync("ps", ["-Ax", "-o", "pid=,command="], { encoding: "utf8" }).split("\n"),
  pollMs: 1000,
};

/** A browser started through macOS: not Vunemi's child, so it is found and watched by its process id. */
class MacBrowser extends EventEmitter implements BrowserProcess {
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  private timer: NodeJS.Timeout | undefined;

  constructor(
    readonly pid: number,
    private readonly isAlive: () => boolean,
    pollMs: number,
  ) {
    super();
    // Watched only once someone waits for it to exit (a page handed to a running browser isn't).
    this.on("newListener", (event) => {
      if (event !== "exit" || this.timer || this.exitCode !== null) return;
      this.timer = setInterval(() => {
        if (this.isAlive()) return;
        clearInterval(this.timer);
        this.exitCode = 0;
        this.emit("exit", 0, null);
      }, pollMs);
      this.timer.unref?.();
    });
  }

  kill(signal: NodeJS.Signals = "SIGTERM"): boolean {
    try {
      process.kill(this.pid, signal);
      return true;
    } catch {
      return false;
    }
  }
}

/** Opens the app bundle that `binary` belongs to through macOS and finds the browser it started. */
export async function openOnMac(binary: string, args: string[], deps: MacLaunchDeps = macDeps): Promise<MacBrowser> {
  const bundle = binary.slice(0, binary.indexOf(".app/") + 4);
  const profile = args.find((a) => a.startsWith("--user-data-dir="));
  deps.run("open", ["-na", bundle, "--args", ...args]);
  const find = (): number | null => {
    for (const line of deps.list()) {
      const m = /^\s*(\d+)\s+(.*)$/.exec(line);
      if (!m) continue;
      const command = m[2]!;
      if (!command.startsWith(binary + " ") || command.includes("--type=")) continue;
      // ps prints arguments without quoting: splitting on spaces breaks Application Support.
      // The profile argument must end before the next flag/URL, not a neighbouring profile suffix.
      if (profile) {
        const at = command.indexOf(` ${profile}`);
        if (at < 0) continue;
        const rest = command.slice(at + profile.length + 1);
        if (rest !== "" && !/^ (?:--|https?:\/\/)/.test(rest)) continue;
      }
      return Number(m[1]);
    }
    return null;
  };
  for (let waited = 0; waited < 15_000; waited += deps.pollMs) {
    const pid = find();
    if (pid) return new MacBrowser(pid, () => find() === pid, deps.pollMs);
    await new Promise((r) => setTimeout(r, deps.pollMs));
  }
  throw new Error("the browser didn't start");
}

function exited(child: Pick<ChildProcess, "exitCode" | "signalCode" | "once">, ms: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

/**
 * Asks the browser to quit as from its own menu, so it writes its cookies to disk:
 * SIGINT on Mac and Linux, a plain `taskkill` (a close request, not /F) on Windows.
 * Not SIGTERM: Chrome takes it as the session ending and skips writing its cookies.
 * Stopped by force only if it hasn't quit in time.
 */
export async function quitBrowser(child: BrowserProcess | ChildProcess, platform: NodeJS.Platform = process.platform): Promise<void> {
  const proc = child as ChildProcess;
  if (proc.exitCode !== null || proc.signalCode !== null || !proc.pid) return;
  if (platform === "win32") spawn("taskkill", ["/PID", String(proc.pid)], { stdio: "ignore" }).on("error", () => {});
  else proc.kill("SIGINT");
  if (await exited(proc, QUIT_MS)) return;
  if (platform === "win32") spawn("taskkill", ["/F", "/T", "/PID", String(proc.pid)], { stdio: "ignore" }).on("error", () => {});
  else proc.kill("SIGKILL");
  await exited(proc, 2000);
}

/**
 * Reopens the (closed) sign-in profile with no window, reads its cookies over a private
 * pipe and closes it again. The browser itself decrypts its cookie store.
 */
export async function readProfileCookies(path: string, profileDir: string): Promise<ChromeCookie[]> {
  const { child, cdp } = launchBrowser(path, [
    `--user-data-dir=${profileDir}`,
    "--remote-debugging-pipe",
    "--no-first-run",
    "--no-default-browser-check",
    "--no-startup-window",
    // Session cookies (how many sites keep a sign-in) come back only when the last session is restored;
    // with no startup window no tab of it opens.
    "--restore-last-session",
  ]);
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("the browser didn't answer in time")), READ_MS);
    });
    const { cookies } = await Promise.race([cdp.send<{ cookies: ChromeCookie[] }>("Storage.getCookies"), timeout]);
    return cookies;
  } finally {
    clearTimeout(timer);
    await cdp.send("Browser.close").catch(() => {});
    cdp.close();
    if (!(await exited(child, 5000))) child.kill("SIGKILL");
  }
}
