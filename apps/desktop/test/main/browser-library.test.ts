import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BrowserLibrary, safeBrowserUrl } from "../../src/main/browser-library.js";
const faults = vi.hoisted(() => ({ rename: false, write: false }));
vi.mock("node:fs", async load => {
  const fs = await load<typeof import("node:fs")>();
  return { ...fs, renameSync: (...args: Parameters<typeof fs.renameSync>) => { if (faults.rename) throw Error("rename failure"); return fs.renameSync(...args); }, writeFileSync: (...args: Parameters<typeof fs.writeFileSync>) => { if (faults.write) throw Error("write failure"); return fs.writeFileSync(...args); } };
});
const dirs: string[] = [];
const file = () => { const dir = mkdtempSync(join(tmpdir(), "vunemi-library-test-")); dirs.push(dir); return join(dir, "library.json"); };
const visit = (n: number) => ({ url: `https://site.example/page/${n}`, title: `Page ${n}`, at: n });
beforeEach(() => { faults.rename = false; faults.write = false; });
afterEach(() => { faults.rename = false; faults.write = false; for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
describe("safe browser destinations", () => {
  it("normalizes ordinary http(s), strips fragments and preserves normal search", () => {
    expect(safeBrowserUrl(" HTTPS://Example.COM:443/a?q=ordinary#private ")).toBe("https://example.com/a?q=ordinary");
    expect(safeBrowserUrl("http://localhost:8080/page")).toBe("http://localhost:8080/page");
  });
  it.each([
    "file:///private/test", "javascript:alert(1)", "data:text/plain,test", "example.com", "https://user:password@example.com/", "https://user@example.com/", "https://@example.com/",
    "https://accounts.google.com/v3/signin/challenge/pk", "https://site.example/auth/callback", "https://site.example/OAuth2/authorize", "https://site.example/api/%63allback", "https://site.example/login.aspx",
    "https://site.example/?access_token=secret", "https://site.example/?code=secret", "https://site.example/?SAMLResponse=secret", "https://site.example/?client-secret=secret", "https://site.example/?sessionId=secret", "https://site.example/?nonce=secret", "https://site.example/?api_key=secret", "https://site.example/?auth_code=secret", "https://site.example/?AWSAccessKeyId=secret",
  ])("rejects credential/auth/token destination %s", url => { expect(safeBrowserUrl(url)).toBeNull(); });
});
describe("local browser library", () => {
  it("starts empty and tolerates malformed or incompatible persistence without overwriting it", () => {
    const path = file(); expect(new BrowserLibrary(path).view.history).toEqual([]);
    writeFileSync(path, "broken"); expect(new BrowserLibrary(path).view.session).toEqual({ tabs: [], activeUrl: null }); expect(readFileSync(path, "utf8")).toBe("broken");
    writeFileSync(path, JSON.stringify({ schemaVersion: 99, history: [visit(1)] })); expect(new BrowserLibrary(path).view.history).toEqual([]);
  });
  it("persists deduplicated visits, toggled bookmarks and closed destinations with private file mode", () => {
    const path = file(), changed = vi.fn(), library = new BrowserLibrary(path, changed);
    library.visit("https://example.com/a#one", "First"); library.visit("https://example.com/a#two", "Updated");
    library.toggleBookmark("https://example.com/a", "Favorite"); library.rememberClosed("https://example.com/a", "Closed");
    const loaded = new BrowserLibrary(path); expect(loaded.view.history).toHaveLength(1); expect(loaded.view.history[0]!.title).toBe("Updated");
    expect(loaded.view.bookmarks[0]!.title).toBe("Favorite"); expect(loaded.view.closedTabs).toHaveLength(1); expect(changed).toHaveBeenCalledTimes(4);
    if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o600);
    loaded.toggleBookmark("https://example.com/a#ignored", "Favorite"); expect(loaded.view.bookmarks).toEqual([]);
  });
  it("sanitizes loaded collections, deduplicates newest visits and bounds history/bookmarks/closed/session", () => {
    const path = file(), entries = Array.from({ length: 620 }, (_, i) => visit(i));
    writeFileSync(path, JSON.stringify({ schemaVersion: 1, history: [...entries, { ...visit(619), title: "Newest", at: 900 }, { url: "https://site.example/?token=secret", title: "Secret", at: 1000 }], bookmarks: entries, closedTabs: entries, session: { tabs: entries, activeUrl: entries[600]!.url } }));
    const view = new BrowserLibrary(path).view;
    expect(view.history).toHaveLength(500); expect(view.history[0]!.title).toBe("Newest"); expect(view.bookmarks).toHaveLength(100); expect(view.closedTabs).toHaveLength(20); expect(view.session.tabs).toHaveLength(20); expect(view.session.activeUrl).toBeNull();
    expect(JSON.stringify(view)).not.toContain("secret");
  });
  it("reloads a valid bounded library even when long ordinary destinations exceed two MiB", () => {
    const path = file(), entries = Array.from({ length: 300 }, (_, i) => ({ url: `https://site.example/${i}?q=${"a".repeat(7900)}`, title: "Long search", at: i }));
    writeFileSync(path, JSON.stringify({ schemaVersion: 1, history: entries }));
    expect(statSync(path).size).toBeGreaterThan(2 * 1024 * 1024);
    expect(new BrowserLibrary(path).view.history).toHaveLength(300);
  });
  it("requires actual enum strings rather than coercing objects into site rules", () => {
    const library = new BrowserLibrary(file());
    library.setSiteRule({ origin: "https://bad.example", agent: { toString: () => "allow", secret: "private" }, downloads: "block" } as any);
    expect(library.view.siteRules).toEqual([]);
  });
  it("filters only history/bookmarks and returns independent snapshots", () => {
    const library = new BrowserLibrary(file()); library.visit("https://example.com/one", "Travel"); library.visit("https://example.com/two", "Budget"); library.toggleBookmark("https://example.com/one", "Travel"); library.rememberClosed("https://example.com/two", "Budget");
    const all = library.view, result = library.query("TRAVEL"); expect(result.history).toHaveLength(1); expect(result.bookmarks).toHaveLength(1); expect(result.closedTabs).toEqual(all.closedTabs); expect(library.view.history).toHaveLength(2);
    result.history[0]!.title = "mutated"; result.closedTabs.splice(0); expect(library.view.history.some(v => v.title === "mutated")).toBe(false); expect(library.view.closedTabs).toHaveLength(1);
  });
  it("takes the requested closed URL or latest one, consuming it only once", () => {
    const library = new BrowserLibrary(file()); library.rememberClosed("https://example.com/one", "One"); library.rememberClosed("https://example.com/two", "Two");
    expect(library.takeClosed("https://example.com/one#ignored")?.title).toBe("One"); expect(library.takeClosed()?.title).toBe("Two"); expect(library.takeClosed()).toBeNull();
  });
  it("stores only caller-supplied safe user session, preserving order and valid active selection", () => {
    const library = new BrowserLibrary(file()); library.visit("https://research.example/", "Not a supplied session tab");
    library.saveSession({ tabs: [visit(2), visit(1), { url: "https://site.example/login", title: "Login", at: 3 }, visit(2)], activeUrl: visit(1).url });
    expect(library.view.session).toEqual({ tabs: [visit(2), visit(1)], activeUrl: visit(1).url });
    expect(library.view.session.tabs.some(v => v.url.includes("research"))).toBe(false);
    library.saveSession({ tabs: [visit(1)], activeUrl: "https://site.example/login" }); expect(library.view.session.activeUrl).toBeNull();
  });
  it("rejects unsafe writes across all destinations without notifications or persistence", () => {
    const path = file(), changed = vi.fn(), library = new BrowserLibrary(path, changed);
    library.visit("https://site.example/?token=secret", "Secret"); library.toggleBookmark("https://site.example/login", "Login"); library.rememberClosed("https://user:secret@site.example/", "Secret");
    expect(library.view.history).toEqual([]); expect(library.view.bookmarks).toEqual([]); expect(library.view.closedTabs).toEqual([]); expect(changed).not.toHaveBeenCalled(); expect(readdirSync(dirs.at(-1)!)).toEqual([]);
  });
  it("uses per-origin rules including auth pages, with allow defaults and safe enum validation", () => {
    const library = new BrowserLibrary(file());
    expect(library.siteRule("https://shop.example/login?code=private")).toEqual({ origin: "https://shop.example", agent: "allow", downloads: "allow" });
    library.setSiteRule({ origin: "https://shop.example/", agent: "block", downloads: "ask" });
    expect(library.siteRule("https://shop.example/login?code=private")).toEqual({ origin: "https://shop.example", agent: "block", downloads: "ask" });
    expect(library.siteRule("http://shop.example/").agent).toBe("allow");
    library.setSiteRule({ origin: "https://shop.example", agent: "allow", downloads: "block" }); expect(library.view.siteRules).toHaveLength(1);
    library.setSiteRule({ origin: "file:///private", agent: "block", downloads: "block" });
    library.setSiteRule({ origin: "https://bad.example", agent: "secret", downloads: "ask" } as any); expect(library.view.siteRules).toHaveLength(1);
    library.setSiteRule({ origin: "https://shop.example", agent: "allow", downloads: "allow" }); expect(library.view.siteRules).toEqual([]);
  });
  it("sanitizes malformed restored rules, workspaces, timestamps and session payloads", () => {
    const path = file();
    writeFileSync(path, JSON.stringify({ schemaVersion: 1,
      history: [visit(1), { ...visit(2), at: -1 }, { ...visit(3), at: "private" }],
      siteRules: [{ origin: "https://safe.example", agent: "block", downloads: "ask" }, { origin: "https://safe.example", agent: "allow", downloads: "block" }, { origin: "file:///private", agent: "block", downloads: "block" }, { origin: "https://bad.example", agent: "invalid", downloads: "ask" }],
      workspaces: [{ id: "valid-id", name: "Saved", ...{ tabs: [visit(1), { url: "https://site.example/auth/callback?code=secret", title: "Secret", at: 2 }], activeUrl: visit(1).url }, at: 1 }, { id: "bad/id", name: "Invalid", tabs: [], at: 1 }], session: { tabs: "private", activeUrl: visit(1).url } }));
    const view = new BrowserLibrary(path).view;
    expect(view.history).toEqual([visit(1)]); expect(view.siteRules).toEqual([{ origin: "https://safe.example", agent: "block", downloads: "ask" }]);
    expect(view.workspaces).toEqual([{ id: "valid-id", name: "Saved", tabs: [visit(1)], activeUrl: visit(1).url, at: 1 }]);
    expect(view.session).toEqual({ tabs: [], activeUrl: null }); expect(JSON.stringify(view)).not.toContain("secret");
  });
  it("bounds sessions on writes and does not retain an active URL excluded by the limit", () => {
    const library = new BrowserLibrary(file()), tabs = Array.from({ length: 25 }, (_, i) => visit(i));
    library.saveSession({ tabs, activeUrl: visit(24).url });
    expect(library.view.session.tabs).toEqual(tabs.slice(0, 20)); expect(library.view.session.activeUrl).toBeNull();
  });
  it("bounds new entries as well as reads and clears history/recently closed without removing bookmarks", () => {
    const library = new BrowserLibrary(file());
    for (let i = 0; i < 510; i++) library.visit(visit(i).url, visit(i).title);
    for (let i = 0; i < 105; i++) library.toggleBookmark(visit(i).url, visit(i).title);
    for (let i = 0; i < 25; i++) library.rememberClosed(visit(i).url, visit(i).title);
    expect(library.view.history).toHaveLength(500); expect(library.view.bookmarks).toHaveLength(100); expect(library.view.closedTabs).toHaveLength(20);
    library.clearHistory(); expect(library.view.history).toEqual([]); expect(library.view.closedTabs).toEqual([]); expect(library.view.bookmarks).toHaveLength(100);
  });
  it("bounds, sanitizes, persists and deletes workspaces without inferring research ownership", () => {
    const path = file(), library = new BrowserLibrary(path);
    for (let i = 0; i < 11; i++) library.saveWorkspace(`Workspace ${i}`, { tabs: [visit(i)], activeUrl: visit(i).url });
    const workspace = library.saveWorkspace("X".repeat(100), { tabs: Array.from({ length: 25 }, (_, i) => visit(i)), activeUrl: visit(24).url });
    expect(workspace.name).toHaveLength(60); expect(workspace.tabs).toHaveLength(20); expect(workspace.activeUrl).toBeNull(); expect(library.view.workspaces).toHaveLength(10);
    workspace.tabs[0]!.title = "mutated"; expect(library.view.workspaces[0]!.tabs[0]!.title).not.toBe("mutated");
    const loaded = new BrowserLibrary(path); expect(loaded.view.workspaces).toHaveLength(10); loaded.deleteWorkspace(workspace.id); expect(loaded.view.workspaces).toHaveLength(9);
  });
  it.each(["write", "rename"] as const)("preserves old bytes and live state on atomic %s failure", failure => {
    const path = file(), changed = vi.fn(), library = new BrowserLibrary(path, changed); library.visit("https://example.com/old", "Old");
    const before = readFileSync(path, "utf8"); faults[failure] = true;
    expect(() => library.visit("https://example.com/new", "New")).toThrow();
    expect(readFileSync(path, "utf8")).toBe(before); expect(library.view.history.map(v => v.title)).toEqual(["Old"]); expect(changed).toHaveBeenCalledTimes(1); expect(readdirSync(dirs.at(-1)!)).toEqual(["library.json"]);
  });
  it("atomically erases every browser-library collection and persists the empty snapshot", () => {
    const path = file(), changed = vi.fn(), library = new BrowserLibrary(path, changed);
    library.visit(visit(1).url, "History"); library.toggleBookmark(visit(1).url, "Bookmark"); library.rememberClosed(visit(1).url, "Closed");
    library.saveSession({ tabs: [visit(1)], activeUrl: visit(1).url });
    library.setSiteRule({ origin: "https://site.example", agent: "block", downloads: "block" });
    library.saveWorkspace("Saved", { tabs: [visit(1)], activeUrl: visit(1).url });
    changed.mockClear(); library.clearAll();
    const empty = { history: [], bookmarks: [], closedTabs: [], session: { tabs: [], activeUrl: null }, siteRules: [], workspaces: [] };
    expect(library.view).toEqual(empty); expect(new BrowserLibrary(path).view).toEqual(empty);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ schemaVersion: 1, ...empty });
    expect(changed).toHaveBeenCalledOnce();
  });
  it.each(["write", "rename"] as const)("does not partially erase the library if clearAll encounters a %s error", failure => {
    const path = file(), changed = vi.fn(), library = new BrowserLibrary(path, changed);
    library.visit(visit(1).url, "History"); library.toggleBookmark(visit(1).url, "Bookmark"); library.rememberClosed(visit(1).url, "Closed");
    library.saveSession({ tabs: [visit(1)], activeUrl: visit(1).url });
    library.setSiteRule({ origin: "https://site.example", agent: "block", downloads: "ask" });
    library.saveWorkspace("Saved", { tabs: [visit(1)], activeUrl: visit(1).url });
    const before = library.view, bytes = readFileSync(path, "utf8"); changed.mockClear(); faults[failure] = true;
    expect(() => library.clearAll()).toThrow(`${failure} failure`); expect(library.view).toEqual(before); expect(readFileSync(path, "utf8")).toBe(bytes); expect(changed).not.toHaveBeenCalled();
  });
  it("enforces stored download rules by origin for token-bearing URLs excluded from persistence", () => {
    const library = new BrowserLibrary(file());
    library.setSiteRule({ origin: "https://downloads.example", agent: "block", downloads: "block" });
    const raw = "https://downloads.example/archive.zip?X-Amz-Signature=private&access_token=private";
    expect(safeBrowserUrl(raw)).toBeNull();
    expect(library.siteRule(raw)).toEqual({ origin: "https://downloads.example", agent: "block", downloads: "block" });
    expect(library.siteRule("https://downloads.example:444/archive.zip?token=private").downloads).toBe("allow");
    expect(JSON.stringify(library.view)).not.toContain("private");
  });

  it.each([1, 2, 3])("rejects a callback/token redirect encoded %i layers deep", layers => {
    let inner = "https://id.example/callback?code=private";
    for (let i = 0; i < layers; i++) inner = encodeURIComponent(inner);
    expect(safeBrowserUrl(`https://site.example/continue?next=${inner}`)).toBeNull();
  });
  it("inspects nested redirect chains and nested auth paths even without token delimiters", () => {
    const inner = "https://id.example/callback?code=private";
    const middle = `https://middle.example/continue?returnTo=${encodeURIComponent(encodeURIComponent(inner))}`;
    expect(safeBrowserUrl(`https://site.example/continue?next=${encodeURIComponent(middle)}`)).toBeNull();
    expect(safeBrowserUrl(`https://site.example/continue?next=${encodeURIComponent(encodeURIComponent("https://id.example/callback"))}`)).toBeNull();
  });
  it("rejects unresolved decoding/depth budgets while preserving benign encoded search and redirects", () => {
    let encoded = "https://ordinary.example/article?q=coffee";
    for (let i = 0; i < 10; i++) encoded = encodeURIComponent(encoded);
    expect(safeBrowserUrl(`https://site.example/continue?next=${encoded}`)).toBeNull();
    let chain = "https://ordinary.example/article";
    for (let i = 0; i < 8; i++) chain = `https://ordinary.example/continue?next=${encodeURIComponent(chain)}`;
    expect(safeBrowserUrl(chain)).toBeNull();
    const search = `https://site.example/search?q=${encodeURIComponent("coffee & tea 50% off")}`;
    expect(safeBrowserUrl(search)).toBe(search);
    const ordinary = `https://site.example/continue?next=${encodeURIComponent(encodeURIComponent("https://ordinary.example/article?q=coffee%20and%20tea"))}`;
    expect(safeBrowserUrl(ordinary)).toBe(ordinary);
  });
  it("filters double-encoded token redirects on writes across every destination collection", () => {
    const path = file(), changed = vi.fn(), library = new BrowserLibrary(path, changed);
    const unsafe = `https://site.example/continue?next=${encodeURIComponent(encodeURIComponent("https://id.example/callback?code=private"))}`;
    library.visit(unsafe, "Callback"); library.toggleBookmark(unsafe, "Callback"); library.rememberClosed(unsafe, "Callback");
    expect(changed).not.toHaveBeenCalled(); expect(readdirSync(dirs.at(-1)!)).toEqual([]);
    const tabs = [{ url: unsafe, title: "Callback", at: 1 }];
    library.saveSession({ tabs, activeUrl: unsafe }); library.saveWorkspace("Saved", { tabs, activeUrl: unsafe });
    expect(library.view.history).toEqual([]); expect(library.view.bookmarks).toEqual([]); expect(library.view.closedTabs).toEqual([]);
    expect(library.view.session).toEqual({ tabs: [], activeUrl: null }); expect(library.view.workspaces[0]!.tabs).toEqual([]);
    expect(readFileSync(path, "utf8")).not.toContain("private");
  });
  it("filters an unsafe legacy double-encoded redirect on reload across every destination collection", () => {
    const path = file(), unsafe = `https://site.example/continue?next=${encodeURIComponent(encodeURIComponent("https://id.example/callback?code=private"))}`;
    const tabs = [{ url: unsafe, title: "Callback", at: 1 }], session = { tabs, activeUrl: unsafe };
    writeFileSync(path, JSON.stringify({ schemaVersion: 1, history: tabs, bookmarks: tabs, closedTabs: tabs, session, workspaces: [{ id: "saved-id", name: "Saved", ...session, at: 1 }] }));
    const view = new BrowserLibrary(path).view;
    expect(view.history).toEqual([]); expect(view.bookmarks).toEqual([]); expect(view.closedTabs).toEqual([]); expect(view.session).toEqual({ tabs: [], activeUrl: null });
    expect(view.workspaces[0]!.tabs).toEqual([]); expect(view.workspaces[0]!.activeUrl).toBeNull(); expect(JSON.stringify(view)).not.toContain("private");
  });
  it("rejects a new origin at 100 site rules while retaining updates/removal and existing bytes", () => {
    const path = file(), changed = vi.fn(), library = new BrowserLibrary(path, changed);
    for (let i = 0; i < 100; i++) library.setSiteRule({ origin: `https://site${i}.example`, agent: "block", downloads: "ask" });
    const bytes = readFileSync(path, "utf8"); changed.mockClear();
    library.setSiteRule({ origin: "https://new.example", agent: "block", downloads: "block" });
    expect(library.view.siteRules).toHaveLength(100); expect(library.siteRule("https://new.example").agent).toBe("allow"); expect(changed).not.toHaveBeenCalled(); expect(readFileSync(path, "utf8")).toBe(bytes);
    library.setSiteRule({ origin: "https://site0.example", agent: "allow", downloads: "block" });
    expect(library.view.siteRules).toHaveLength(100); expect(library.siteRule("https://site0.example").downloads).toBe("block");
    library.setSiteRule({ origin: "https://site0.example", agent: "allow", downloads: "allow" });
    library.setSiteRule({ origin: "https://new.example", agent: "block", downloads: "block" });
    expect(library.view.siteRules).toHaveLength(100); expect(new BrowserLibrary(path).siteRule("https://new.example").downloads).toBe("block");
  });
  it("bounds loaded site rules to the first 100 valid unique origins", () => {
    const path = file(), rules = Array.from({ length: 105 }, (_, i) => ({ origin: `https://site${i}.example`, agent: "block", downloads: "ask" }));
    writeFileSync(path, JSON.stringify({ schemaVersion: 1, siteRules: [{ origin: "file:///private", agent: "block", downloads: "block" }, rules[0], ...rules] }));
    const library = new BrowserLibrary(path); expect(library.view.siteRules).toHaveLength(100);
    expect(library.siteRule("https://site99.example").agent).toBe("block"); expect(library.siteRule("https://site100.example").agent).toBe("allow");
  });

  it("preserves benign encoded search/redirect destinations across writes and reload", () => {
    const path = file(), library = new BrowserLibrary(path);
    const ordinary = `https://site.example/continue?next=${encodeURIComponent(encodeURIComponent("https://ordinary.example/article?q=coffee%20and%20tea"))}`;
    const search = `https://site.example/search?q=${encodeURIComponent("coffee & tea 50% off")}`;
    library.visit(search, "Search"); library.toggleBookmark(ordinary, "Ordinary redirect");
    const loaded = new BrowserLibrary(path);
    expect(loaded.view.history[0]!.url).toBe(search); expect(loaded.view.bookmarks[0]!.url).toBe(ordinary);
  });
  it("inspects whitespace-wrapped encoded destinations and fails closed on representation budget exhaustion", () => {
    const wrapped = encodeURIComponent(encodeURIComponent(" https://id.example/callback "));
    expect(safeBrowserUrl(`https://site.example/continue?next=${wrapped}`)).toBeNull();
    const many = Array.from({ length: 129 }, (_, i) => `item${i}=ordinary`).join("&");
    expect(safeBrowserUrl(`https://site.example/search?${many}`)).toBeNull();
  });

});
