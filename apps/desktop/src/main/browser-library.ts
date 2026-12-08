import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import type { BrowserLibraryView, BrowserSession, BrowserSiteRule, BrowserVisit, BrowserWorkspace } from "../shared/browser-experience.js";

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, limit: number): string => typeof value === "string" ? [...value.replace(/[\p{Cc}\p{Cf}]/gu, "").trim()].slice(0, limit).join("") : "";
const time = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const MAX_DECODE_STEPS = 4;
const MAX_REDIRECT_DEPTH = 4;
const MAX_QUERY_REPRESENTATIONS = 128;
const MAX_SITE_RULES = 100;
const percentEscape = /%[a-f0-9]{2}/i;
function decoded(value: string): string {
  for (let i = 0; percentEscape.test(value); i++) {
    if (i === MAX_DECODE_STEPS) throw new Error("Browser URL decoding budget exceeded.");
    value = decodeURIComponent(value);
  }
  return value;
}
const authPath = /(?:^|[-_.])(?:sign[-_]?in|sign[-_]?out|log[-_]?in|log[-_]?out|oauth2?(?:callback)?|auth(?:entication|orization)?|authorize|callback|sso|saml|oidc|openid|webauthn|passkeys?)(?:$|[-_.])/i;
const sensitiveKey = (key: string): boolean => {
  const name = decoded(key).toLowerCase().replace(/[^a-z0-9]/g, "");
  return /token|secret|password|passwd|credential|assertion|signature|accesskey/.test(name) ||
    /^(?:code|authcode|state|auth|authorization|nonce|session|sessionid|sid|key|apikey|sig|ticket|samlresponse|samlrequest|relaystate|codeverifier|codechallenge|devicecode|usercode|loginhint)$/.test(name);
};
function httpUrl(raw: unknown): URL | null {
  if (typeof raw !== "string" || raw.length > 8192 || /[\u0000-\u001f\u007f]/.test(raw)) return null;
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i.test(raw.trim())) return null;
    const url = new URL(raw.trim());
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password ? url : null;
  } catch { return null; }
}
type InspectionBudget = { remaining: number };
function safeQuery(query: string, depth: number, budget: InspectionBudget): boolean {
  for (const [key, value] of new URLSearchParams(query)) {
    if (sensitiveKey(key) || !safeQueryValue(value, depth + 1, budget)) return false;
  }
  return true;
}
function safeDestination(url: URL, depth: number, budget: InspectionBudget): boolean {
  return !decoded(url.pathname).split(/[\/\\]/).some(segment => authPath.test(segment)) &&
    safeQuery(url.search, depth, budget);
}
function safeQueryValue(value: string, depth: number, budget: InspectionBudget): boolean {
  if (depth > MAX_REDIRECT_DEPTH) return false;
  for (let step = 0; ; step++) {
    if (budget.remaining-- <= 0) return false;
    if (/(?:^|\s)Bearer\s+/i.test(value) || /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/.test(value)) return false;
    const destination = value.trim();
    if (/^(?:[a-z][a-z0-9+.-]*:\/\/|https?:|\/)/i.test(destination)) {
      const nested = httpUrl(destination.startsWith("//") ? `https:${destination}` : destination.startsWith("/") ? `https://browser-library.invalid${destination}` : destination);
      if (!nested || !safeDestination(nested, depth, budget) || !safeQuery(nested.hash.slice(1), depth, budget)) return false;
    } else {
      const question = value.indexOf("?");
      // A plain search such as "coffee & tea 50% off" is not a query string.
      const query = question >= 0 ? value.slice(question + 1).split("#", 1)[0]! :
        value.includes("&") && /(?:^|&)[^=&\s]+=/.test(value) ? value : null;
      if (query !== null && !safeQuery(query, depth, budget)) return false;
    }
    if (!percentEscape.test(value)) return true;
    // Uninspected encoded/deeper content is never treated as safe on exhaustion.
    if (step === MAX_DECODE_STEPS) return false;
    value = decodeURIComponent(value);
  }
}
/** A safe destination to store, not permission to bypass navigation/network guards. */
export function safeBrowserUrl(raw: string): string | null {
  const url = httpUrl(raw);
  if (!url) return null;
  try {
    if (!safeDestination(url, 0, { remaining: MAX_QUERY_REPRESENTATIONS })) return null;
    url.hash = "";
    return url.href.length <= 8192 ? url.href : null;
  } catch { return null; }
}
function visits(raw: unknown, limit: number, recent = false): BrowserVisit[] {
  if (!Array.isArray(raw)) return [];
  const valid: BrowserVisit[] = [];
  for (const entry of raw) {
    if (!object(entry) || typeof entry.url !== "string" || !time(entry.at)) continue;
    const url = safeBrowserUrl(entry.url);
    if (url) valid.push({ url, title: text(entry.title, 300) || url, at: entry.at });
  }
  if (recent) valid.sort((a, b) => b.at - a.at);
  const seen = new Set<string>();
  return valid.filter(entry => { if (seen.has(entry.url)) return false; seen.add(entry.url); return true; }).slice(0, limit);
}
function session(raw: unknown): BrowserSession {
  const tabs = visits(object(raw) ? raw.tabs : null, 20);
  const activeUrl = object(raw) && typeof raw.activeUrl === "string" ? safeBrowserUrl(raw.activeUrl) : null;
  return { tabs, activeUrl: activeUrl && tabs.some(tab => tab.url === activeUrl) ? activeUrl : null };
}
function rule(raw: unknown): BrowserSiteRule | null {
  if (!object(raw) || (raw.agent !== "allow" && raw.agent !== "block") ||
      (raw.downloads !== "allow" && raw.downloads !== "ask" && raw.downloads !== "block")) return null;
  const url = httpUrl(raw.origin);
  if (!url || url.pathname !== "/" || url.search || url.hash) return null;
  return { origin: url.origin, agent: raw.agent as BrowserSiteRule["agent"], downloads: raw.downloads as BrowserSiteRule["downloads"] };
}
const empty = (): BrowserLibraryView => ({ history: [], bookmarks: [], closedTabs: [], session: { tabs: [], activeUrl: null }, siteRules: [], workspaces: [] });
function read(file: string): BrowserLibraryView {
  try {
    if (statSync(file).size > 16 * 1024 * 1024) return empty();
    const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!object(raw) || raw.schemaVersion !== 1) return empty();
    const siteRules: BrowserSiteRule[] = [];
    if (Array.isArray(raw.siteRules)) for (const entry of raw.siteRules) {
      const value = rule(entry);
      if (value && !siteRules.some(r => r.origin === value.origin)) siteRules.push(value);
      if (siteRules.length === MAX_SITE_RULES) break;
    }
    const workspaces: BrowserWorkspace[] = [];
    if (Array.isArray(raw.workspaces)) for (const entry of raw.workspaces) {
      if (!object(entry) || typeof entry.id !== "string" || !/^[a-zA-Z0-9-]{1,80}$/.test(entry.id) || !time(entry.at)) continue;
      const name = text(entry.name, 60);
      if (name && !workspaces.some(w => w.id === entry.id)) workspaces.push({ id: entry.id, name, ...session(entry), at: entry.at });
      if (workspaces.length === 10) break;
    }
    return { history: visits(raw.history, 500, true), bookmarks: visits(raw.bookmarks, 100, true), closedTabs: visits(raw.closedTabs, 20, true), session: session(raw.session), siteRules, workspaces };
  } catch { return empty(); }
}
/** Caller supplies user-owned destinations only; this utility never infers tab ownership. */
export class BrowserLibrary {
  private state: BrowserLibraryView;
  constructor(private readonly filePath: string, private readonly onChange?: () => void) { this.state = read(filePath); }
  get view(): BrowserLibraryView { return structuredClone(this.state); }
  query(q: string): BrowserLibraryView {
    const result = this.view, needle = typeof q === "string" ? q.trim().toLocaleLowerCase() : "";
    const matches = (v: BrowserVisit) => `${v.title} ${v.url}`.toLocaleLowerCase().includes(needle);
    result.history = result.history.filter(matches); result.bookmarks = result.bookmarks.filter(matches);
    return result;
  }
  private commit(next: BrowserLibraryView): void {
    mkdirSync(dirname(this.filePath), { recursive: true, mode: 0o700 });
    const temporary = `${this.filePath}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify({ schemaVersion: 1, ...next }), { encoding: "utf8", mode: 0o600, flag: "wx" });
      renameSync(temporary, this.filePath);
    } catch (error) {
      try { rmSync(temporary, { force: true }); } catch { /* Keep the original write error. */ }
      throw error;
    }
    this.state = next;
    try { this.onChange?.(); } catch { /* A listener cannot undo a completed atomic save. */ }
  }
  private entry(url: string, title: string): BrowserVisit | null {
    const safe = safeBrowserUrl(url);
    return safe ? { url: safe, title: text(title, 300) || safe, at: Date.now() } : null;
  }
  visit(url: string, title: string): void {
    const entry = this.entry(url, title); if (!entry) return;
    const next = this.view; next.history = [entry, ...next.history.filter(v => v.url !== entry.url)].slice(0, 500); this.commit(next);
  }
  toggleBookmark(url: string, title: string): void {
    const entry = this.entry(url, title); if (!entry) return;
    const next = this.view, exists = next.bookmarks.some(v => v.url === entry.url);
    next.bookmarks = exists ? next.bookmarks.filter(v => v.url !== entry.url) : [entry, ...next.bookmarks].slice(0, 100); this.commit(next);
  }
  rememberClosed(url: string, title: string): void {
    const entry = this.entry(url, title); if (!entry) return;
    const next = this.view; next.closedTabs = [entry, ...next.closedTabs.filter(v => v.url !== entry.url)].slice(0, 20); this.commit(next);
  }
  takeClosed(url?: string): BrowserVisit | null {
    const safe = url === undefined ? undefined : safeBrowserUrl(url); if (safe === null) return null;
    const next = this.view, index = safe === undefined ? 0 : next.closedTabs.findIndex(v => v.url === safe);
    if (index < 0 || !next.closedTabs[index]) return null;
    const [entry] = next.closedTabs.splice(index, 1); this.commit(next); return entry!;
  }
  saveSession(value: BrowserSession): void { const next = this.view; next.session = session(value); this.commit(next); }
  setSiteRule(value: BrowserSiteRule): void {
    const valid = rule(value); if (!valid) return;
    const existing = this.state.siteRules.some(r => r.origin === valid.origin);
    if (!existing && (valid.agent !== "allow" || valid.downloads !== "allow") && this.state.siteRules.length >= MAX_SITE_RULES) return;
    const next = this.view; next.siteRules = next.siteRules.filter(r => r.origin !== valid.origin);
    if (valid.agent !== "allow" || valid.downloads !== "allow") next.siteRules.unshift(valid);
    this.commit(next);
  }
  siteRule(url: string): BrowserSiteRule {
    // Policy matches the raw destination origin, even when tokens make it unsafe to store.
    const origin = httpUrl(url)?.origin ?? "";
    return { ...(this.state.siteRules.find(r => r.origin === origin) ?? { origin, agent: "allow", downloads: "allow" }) };
  }
  /** Existing erase-all integration: one atomic replacement for every browser collection. */
  clearAll(): void { this.commit(empty()); }
  clearHistory(): void { const next = this.view; next.history = []; next.closedTabs = []; this.commit(next); }
  saveWorkspace(name: string, value: BrowserSession): BrowserWorkspace {
    const label = text(name, 60); if (!label) throw new Error("Workspace name is required.");
    const workspace: BrowserWorkspace = { id: randomUUID(), name: label, ...session(value), at: Date.now() };
    const next = this.view; next.workspaces = [workspace, ...next.workspaces].slice(0, 10); this.commit(next); return structuredClone(workspace);
  }
  deleteWorkspace(id: string): void {
    const next = this.view; next.workspaces = next.workspaces.filter(w => w.id !== id);
    if (next.workspaces.length !== this.state.workspaces.length) this.commit(next);
  }
}
