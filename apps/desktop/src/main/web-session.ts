/** What every session that opens web pages starts from: the browser pane's, and the watches' reader's. */

import { app, type OnBeforeRequestListenerDetails, type Session } from "electron";
import { lookup } from "node:dns/promises";
import { requestGuard, type TrustedSites } from "@vunemi/browser";

export interface WebSessionOptions {
  /** The user's list of private-network sites pages may open. */
  trusted: () => TrustedSites;
  /** Told of every page (not what a page asks for) that is refused, and why. */
  refused: (details: OnBeforeRequestListenerDetails, reason: string) => void;
  /** A reason of the caller's own to refuse a request, or null. */
  refuse?: (details: OnBeforeRequestListenerDetails) => string | null;
  /** Lets an address past the guard. For a live test's own loopback server; the app never passes it. */
  allow?: (url: string) => boolean;
}

/**
 * What sites are told this browser is: the Chromium it is, named Vunemi once,
 * without "Electron/…". Not plain Chrome: Google refuses sign-in outright to a
 * browser that says Chrome while its client hints say Chromium, and offers the
 * password step to one that names itself. Electron names the app as
 * "Vunemi/…", or "@vunemi/desktop-dev/…" in a development run.
 */
export function siteUserAgent(fallback: string, version: string): string {
  return withoutAppName(fallback).replace(/\sChrome\//, ` Vunemi/${version} Chrome/`);
}

/** The fallback without "Electron/…" and the app's own name in any form. */
export function withoutAppName(fallback: string): string {
  return fallback.replace(/\s(Electron|vunemi|@vunemi\/[\w.-]+)\/\S+/gi, "");
}

export function secureWebSession(ses: Session, opts: WebSessionOptions): void {
  // A page Chromium makes itself (a pop-up, a link to a new tab) starts with
  // the app's fallback, not the session's: both say the same. Only pages made
  // after this get it: call before the session's first page.
  app.userAgentFallback = siteUserAgent(app.userAgentFallback, app.getVersion());
  ses.setUserAgent(app.userAgentFallback);
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  // Every request, not only the address the agent opened: a page redirects,
  // opens a window, frames or fetches 127.0.0.1 or the user's router itself.
  // A page's own requests are judged by the page it is on, so a public page
  // can't reach into a trusted intranet site behind the user's back.
  const guard = requestGuard(async (host) => (await lookup(host, { all: true })).map((a) => a.address), undefined, opts.trusted);
  const judge = async (details: OnBeforeRequestListenerDetails, page: string | undefined): Promise<string | null> =>
    opts.refuse?.(details) ?? (opts.allow?.(details.url) ? null : guard(details.url, page));
  ses.webRequest.onBeforeRequest((details, callback) => {
    const page = details.resourceType === "mainFrame" ? undefined : details.webContents?.getURL() || details.referrer;
    judge(details, page).then(
      (refused) => {
        if (refused && details.resourceType === "mainFrame") opts.refused(details, refused);
        callback({ cancel: refused !== null });
      },
      () => callback({ cancel: true }),
    );
  });
}
