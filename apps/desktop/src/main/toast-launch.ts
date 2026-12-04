/**
 * What a Windows toast opens when it is clicked later, from Action Center.
 *
 * Electron drops a Notification's `click` handler a few seconds after the
 * toast leaves the screen, so a toast clicked later did nothing. Instead a
 * Windows toast now carries a `vunemi://` URL (toast-xml.ts) and Windows
 * starts Vunemi with it; a running Vunemi hears it through `second-instance`.
 *
 * Any web page or program can open a `vunemi://` link, so the URL is read
 * strictly: `vunemi://watch/<id>` with an id as the store makes them, or
 * nothing but the window. It never starts, changes or says anything.
 */

/** The installer's id (package.json build.appId): its Start menu shortcut carries it. */
export const TOAST_APP_ID = "com.vunemi.app";
const SCHEME = "vunemi";
export const OPEN_URL = `${SCHEME}://open`;

/** A watch id as WatchStore makes them (randomUUID). */
const WATCH_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const WATCH_URL = /^vunemi:\/\/watch\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/;
const OPEN = /^vunemi:\/\/open\/?$/;

export type ToastLaunch = { kind: "watch"; id: string } | { kind: "open" };

/** A watch's toast opens its row; an id the store would never make opens only the window. */
export function watchLaunchUrl(id: string): string {
  return WATCH_ID.test(id) ? `${SCHEME}://watch/${id}` : OPEN_URL;
}

/** Whether a URL is one Vunemi itself puts in a toast. */
export function isOwnLaunchUrl(raw: string): boolean {
  return WATCH_URL.test(raw) || OPEN.test(raw);
}

/** Null for anything not of Vunemi's scheme; any other `vunemi:` URL only opens the window. */
export function parseLaunchUrl(raw: string): ToastLaunch | null {
  if (!raw.toLowerCase().startsWith(`${SCHEME}:`)) return null;
  const watch = WATCH_URL.exec(raw);
  if (watch) return { kind: "watch", id: watch[1]! };
  return { kind: "open" };
}

/** The URL Windows started Vunemi with, among Chromium's switches; null when none. */
export function launchFromArgv(argv: readonly string[]): ToastLaunch | null {
  for (const arg of argv.slice(1)) {
    const launch = parseLaunchUrl(arg);
    if (launch) return launch;
  }
  return null;
}

/** A watch's row only when it exists and Vunemi is unlocked; otherwise the window (or its lock screen). */
export function routeLaunch(launch: ToastLaunch, state: { locked: boolean; has: (id: string) => boolean }): { kind: "watch"; id: string } | { kind: "show" } {
  if (launch.kind === "watch" && !state.locked && state.has(launch.id)) return { kind: "watch", id: launch.id };
  return { kind: "show" };
}

interface ToastApp {
  setAppUserModelId(id: string): void;
  setAsDefaultProtocolClient(protocol: string, path?: string, args?: string[]): boolean;
}

/**
 * Windows only, and only a packaged app (installed or copied): toasts go out
 * under the installer's id, so Windows files them under "Vunemi", and the
 * scheme points at this copy. A development run keeps Electron's own id and
 * leaves the scheme to the installed app. Returns whether toasts carry a launch URL.
 */
export function registerToastLaunch(app: ToastApp, opts: { platform: string; packaged: boolean; execPath: string }): boolean {
  if (opts.platform !== "win32" || !opts.packaged) return false;
  app.setAppUserModelId(TOAST_APP_ID);
  // "--" before the URL: nothing a link carries is ever read as a Chromium switch.
  if (!app.setAsDefaultProtocolClient(SCHEME, opts.execPath, ["--"])) console.warn("[toast] could not register the vunemi: scheme");
  return true;
}

/**
 * A watch to open in a window that is still loading. The page may subscribe
 * after its load event, so it also asks once when it mounts; main keeps the
 * id until then. Taken once, and only while the watch still exists.
 */
export class PendingOpen {
  private id: string | null = null;

  keep(id: string): void {
    this.id = id;
  }

  take(has: (id: string) => boolean): string | null {
    const id = this.id;
    this.id = null;
    return id !== null && has(id) ? id : null;
  }
}
