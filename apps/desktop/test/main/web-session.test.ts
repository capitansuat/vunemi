import { describe, expect, it, vi } from "vitest";

const UA = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) vunemi/0.5.1 Chrome/150.0.0.0 Electron/44.7.0 Safari/537.36";
vi.mock("electron", () => ({ app: { userAgentFallback: UA, getVersion: () => "0.6.6" }, session: {}, WebContentsView: class {} }));
vi.mock("node:dns/promises", () => ({ lookup: async (host: string) => [{ address: host === "inside.example" ? "10.0.0.5" : "203.0.113.7", family: 4 }] }));
const { secureWebSession } = await import("../../src/main/web-session.js");
const { EmbeddedBrowser } = await import("../../src/main/embedded-browser.js");

/** A session that keeps what it was given. */
function fake() {
  const set: Record<string, any> = {};
  const ses = {
    setUserAgent: (ua: string) => void (set.ua = ua),
    setPermissionRequestHandler: (h: unknown) => void (set.request = h),
    setPermissionCheckHandler: (h: unknown) => void (set.check = h),
    webRequest: { onBeforeRequest: (h: unknown) => void (set.before = h) },
    on: (event: string, h: unknown) => void (set[event] = h),
  };
  const ask = (details: object) => new Promise<boolean>((resolve) => set.before({ method: "GET", resourceType: "xhr", referrer: "https://shop.example/", ...details }, (r: { cancel: boolean }) => resolve(r.cancel)));
  return { ses: ses as never, set, ask };
}

describe("secureWebSession", () => {
  it("is the Chromium this is, named Vunemi, and grants nothing", async () => {
    const f = fake();
    secureWebSession(f.ses, { trusted: () => new Set(), refused: () => {} });
    expect(f.set.ua).toBe("Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Vunemi/0.6.6 Chrome/150.0.0.0 Safari/537.36");
    // and so do pages Chromium makes itself (pop-ups), which take the app's fallback
    const { app } = await import("electron");
    expect(app.userAgentFallback).toBe(f.set.ua);
    let granted: unknown;
    f.set.request({}, "media", (ok: boolean) => (granted = ok));
    expect(granted).toBe(false);
    expect(f.set.check()).toBe(false);
  });

  it("names the app once, as Vunemi, whatever form Electron gave it, and drops Electron", async () => {
    // Google refuses outright a browser that says plain Chrome while its client
    // hints say Chromium; one that names itself gets the password step.
    const { siteUserAgent } = await import("../../src/main/web-session.js");
    for (const name of ["vunemi/0.6.4", "Vunemi/0.6.4", "@vunemi/desktop/0.6.4", "@vunemi/desktop-dev/0.6.4", ""])
      expect(siteUserAgent(`Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) ${name} Chrome/152.0.0.0 Electron/44.7.0 Safari/537.36`.replace("  ", " "), "0.6.6"))
        .toBe("Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Vunemi/0.6.6 Chrome/152.0.0.0 Safari/537.36");
  });

  it("is the same when made twice, as the fallback is fed back in", async () => {
    const { siteUserAgent } = await import("../../src/main/web-session.js");
    const once = siteUserAgent(UA, "0.6.6");
    expect(siteUserAgent(once, "0.6.6")).toBe(once);
  });

  it("judges every request, and tells only of a page refused", async () => {
    const f = fake();
    const told: unknown[] = [];
    secureWebSession(f.ses, { trusted: () => new Set(), refused: (d, why) => told.push([d.url, why]) });
    expect(await f.ask({ url: "https://shop.example/a.js" })).toBe(false);
    expect(await f.ask({ url: "http://127.0.0.1:4711/" })).toBe(true);
    expect(await f.ask({ url: "https://inside.example/" })).toBe(true);
    expect(told).toEqual([]);
    expect(await f.ask({ url: "http://127.0.0.1:4711/", resourceType: "mainFrame" })).toBe(true);
    expect(told).toEqual([["http://127.0.0.1:4711/", expect.stringContaining("this computer's own address")]]);
  });

  it("judges a page's own requests by the page it is on", async () => {
    const f = fake();
    secureWebSession(f.ses, { trusted: () => new Set(["inside.example"]), refused: () => {} });
    const on = (url: string) => ({ webContents: { getURL: () => url } });
    expect(await f.ask({ url: "https://inside.example/", resourceType: "mainFrame", ...on("https://shop.example/") })).toBe(false);
    expect(await f.ask({ url: "https://inside.example/a", ...on("https://inside.example/") })).toBe(false);
    expect(await f.ask({ url: "https://inside.example/a", ...on("https://shop.example/") })).toBe(true);
    expect(await f.ask({ url: "https://inside.example/a", referrer: "" })).toBe(true);
  });

  it("the caller may refuse more; only `allow` lets an address past the guard, and not past that", async () => {
    const f = fake();
    const allow = (url: string) => new URL(url).port === "4711";
    secureWebSession(f.ses, { trusted: () => new Set(), refused: () => {}, refuse: (d) => (d.method === "GET" ? null : "reads only"), allow });
    expect(await f.ask({ url: "http://127.0.0.1:4711/" })).toBe(false);
    expect(await f.ask({ url: "http://127.0.0.1:4712/" })).toBe(true);
    expect(await f.ask({ url: "http://127.0.0.1:4711/", method: "POST" })).toBe(true);
    expect(await f.ask({ url: "https://shop.example/", method: "POST" })).toBe(true);
  });
});

describe("EmbeddedBrowser over it", () => {
  it("sets its session up once, keeps its downloads, and remembers a refused page", async () => {
    const f = fake();
    const browser = new EmbeddedBrowser();
    const inside = browser as unknown as { secureSession(s: unknown): void; tabs: unknown[]; state: unknown };
    const tab = { id: "7", view: { webContents: { isDestroyed: () => true } }, session: null, blocked: null as unknown };
    inside.tabs.push(tab);
    inside.secureSession(f.ses);
    const first = f.set.before;
    inside.secureSession(f.ses);
    expect(f.set.before).toBe(first);
    expect(f.set["will-download"]).toBeTypeOf("function");
    expect(f.set.ua).not.toMatch(/Electron|vunemi/);
    expect(await f.ask({ url: "http://192.168.0.1/", resourceType: "mainFrame", webContentsId: 7, method: "POST" })).toBe(true);
    expect(tab.blocked).toEqual({ host: "192.168.0.1", trustable: true, reason: expect.stringContaining("Trusted sites") });
    // It may post, as before: only the watches' reader refuses that.
    expect(await f.ask({ url: "https://shop.example/", resourceType: "mainFrame", webContentsId: 7, method: "POST" })).toBe(false);
  });
});
