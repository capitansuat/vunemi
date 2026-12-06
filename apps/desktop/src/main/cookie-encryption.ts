import type { Cookie, CookiesSetDetails } from "electron";

/** The part of Electron's cookie store this needs; faked in tests. */
export interface CookieJar {
  get(filter: object): Promise<Cookie[]>;
  set(details: CookiesSetDetails): Promise<void>;
  flushStore(): Promise<void>;
}

/** A stored cookie as the details that write it again unchanged. */
export function cookieToDetails(c: Pick<Cookie, "name" | "value" | "domain" | "hostOnly" | "path" | "secure" | "httpOnly" | "session" | "expirationDate" | "sameSite">): CookiesSetDetails {
  const domain = c.domain ?? "";
  const host = domain.replace(/^\./, "");
  const path = c.path ?? "/";
  return {
    url: `${c.secure ? "https" : "http"}://${host}${path}`,
    name: c.name,
    value: c.value,
    // A host-only cookie must stay host-only (every __Host- cookie is one).
    ...(c.hostOnly ? {} : { domain }),
    path,
    secure: c.secure ?? false,
    httpOnly: c.httpOnly ?? false,
    sameSite: c.sameSite,
    ...(c.session || c.expirationDate === undefined ? {} : { expirationDate: c.expirationDate }),
  };
}

/**
 * Writes every cookie of a store again, so that, once the app encrypts cookies (the
 * EnableCookieEncryption fuse), the ones written before are encrypted on disk too.
 * Chromium only encrypts what it writes; a cookie written in plain text stays so until
 * it is set again. Values are never logged.
 */
export async function reencryptCookies(jar: CookieJar): Promise<{ rewritten: number; failed: number }> {
  let rewritten = 0;
  let failed = 0;
  for (const cookie of await jar.get({})) {
    try {
      await jar.set(cookieToDetails(cookie));
      rewritten++;
    } catch {
      failed++;
    }
  }
  await jar.flushStore();
  return { rewritten, failed };
}
