import { type ChildProcess, spawn } from "node:child_process";
import { launchBrowser } from "./cdp-pipe.js";
import type { ChromeCookie } from "./cookies.js";
import type { BrowserProcess } from "./handoff.js";

/** How long the browser gets to quit (and save its cookies) before it is stopped. */
const QUIT_MS = 15_000;
/** How long reading the closed profile may take. */
const READ_MS = 20_000;

/** Starts the browser as the user would: no debugging, no automation flags. */
export function spawnPlain(path: string, args: string[]): ChildProcess {
  const child = spawn(path, args, { stdio: "ignore", detached: false });
  child.on("error", () => {});
  return child;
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
