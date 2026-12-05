import type { CookiesSetDetails } from "electron";

/** A cookie as Chrome's Storage.getCookies gives it. */
export interface ChromeCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  session: boolean;
  sameSite?: "Strict" | "Lax" | "None";
  partitionKey?: unknown;
}

/**
 * The cookies of the sites a sign-in went through: a cookie stays when its domain is one
 * of the visited hosts, a parent of one, or a subdomain of one. Partitioned cookies are
 * left behind (Electron can't set them) and counted.
 */
export function cookiesFor(cookies: ChromeCookie[], hosts: Iterable<string>): { keep: ChromeCookie[]; partitioned: number } {
  const visited = [...hosts];
  const keep: ChromeCookie[] = [];
  let partitioned = 0;
  for (const c of cookies) {
    const d = c.domain.replace(/^\./, "").toLowerCase();
    if (!visited.some((h) => h === d || h.endsWith("." + d) || d.endsWith("." + h))) continue;
    if (c.partitionKey) {
      partitioned++;
      continue;
    }
    keep.push(c);
  }
  return { keep, partitioned };
}

const SAME_SITE = { Strict: "strict", Lax: "lax", None: "no_restriction" } as const;

/** Chrome's cookie as Electron's session.cookies.set wants it. */
export function toElectronCookie(c: ChromeCookie): CookiesSetDetails {
  const host = c.domain.replace(/^\./, "");
  return {
    url: "https://" + host + c.path,
    name: c.name,
    value: c.value,
    // A host-only cookie (no leading dot, as every __Host- cookie) must stay host-only.
    ...(c.domain.startsWith(".") ? { domain: c.domain } : {}),
    path: c.path,
    secure: c.secure,
    httpOnly: c.httpOnly,
    sameSite: c.sameSite ? SAME_SITE[c.sameSite] : "unspecified",
    ...(c.session ? {} : { expirationDate: c.expires }),
  };
}

/** The lower-case host of a web page's address, or null for anything that isn't http(s). */
export function visitedHost(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}
