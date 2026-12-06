import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** A site name as a cookie's domain gives it: letters, digits, dots and hyphens only. */
const SITE = /^[a-z0-9.-]+$/;

/**
 * The sites whose session was carried in from the sign-in browser: names only, never a
 * cookie. The agent asks the user before opening one of them (see createBrowserTools).
 */
export class SignedInSites {
  private set: Set<string>;

  constructor(private readonly file: string) {
    this.set = new Set(read(file));
  }

  sites(): ReadonlySet<string> {
    return this.set;
  }

  add(sites: Iterable<string>): void {
    for (const s of sites) {
      const site = s.trim().toLowerCase().replace(/^\./, "");
      if (site && SITE.test(site)) this.set.add(site);
    }
    this.save();
  }

  clear(): void {
    this.set = new Set();
    rmSync(this.file, { force: true });
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ sites: [...this.set].sort() }));
    renameSync(tmp, this.file);
  }
}

function read(file: string): string[] {
  try {
    const sites = (JSON.parse(readFileSync(file, "utf8")) as { sites?: unknown }).sites;
    return Array.isArray(sites) ? sites.filter((s): s is string => typeof s === "string" && SITE.test(s)) : [];
  } catch {
    return [];
  }
}
