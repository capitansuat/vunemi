import { beforeEach, describe, expect, it, vi } from "vitest";

const made: string[] = [];
let windows = false; // a window can be made, but no view in it
vi.mock("electron", () => ({
  app: { on: () => {}, userAgentFallback: "", getVersion: () => "0.0.0" },
  session: { fromPartition: () => ({
    setUserAgent: () => {}, setPermissionRequestHandler: () => {}, setPermissionCheckHandler: () => {}, setDevicePermissionHandler: () => {}, on: () => {},
    webRequest: { onBeforeRequest: () => {}, onBeforeSendHeaders: () => {}, onHeadersReceived: () => {} },
  }) },
  BrowserWindow: class {
    constructor() { made.push("window"); if (!windows) throw new Error("no window in a test"); }
    isDestroyed() { return false; }
    destroy() { made.push("destroyed"); }
  },
  WebContentsView: class { constructor() { throw new Error("no view in a test"); } },
}));
const { PageReader, pageData } = await import("../../../src/main/watches/reader.js");

const never = new AbortController().signal;
const reader = (more: Partial<ConstructorParameters<typeof PageReader>[0]> = {}) =>
  new PageReader({ blockedHosts: () => [], online: () => true, preload: "", ...more });

beforeEach(() => { made.length = 0; windows = false; });

describe("PageReader, before anything is opened", () => {
  it.each([
    "http://127.0.0.1:4711/", "http://localhost:4711/", "http://[::1]/", "http://192.168.0.1/", "http://nas.local/",
    "file:///etc/hosts", "about:blank", "javascript:alert(1)", "data:text/html,x", "https://user:pass@shop.example/", "shop.example",
  ])("refuses %s", async (url) => {
    expect(await reader().read(url, never)).toEqual({ unread: "refused" });
    expect(made).toEqual([]);
  });

  it("never follows the user's trusted intranet sites: a watch reads only the public web", async () => {
    // Sites the user trusts for the Browser are not the watches' to read (or to be redirected to).
    const r = reader({ trusted: () => new Set(["nas.local", "192.168.0.1"]) } as never);
    for (const url of ["http://nas.local/", "http://192.168.0.1/"]) expect(await r.read(url, never)).toEqual({ unread: "refused" });
    expect(made).toEqual([]);
  });

  it("refuses the user's blocked sites, their www and their subdomains, and no other", async () => {
    const r = reader({ blockedHosts: () => ["bank.example"] });
    for (const url of ["https://bank.example/", "https://www.bank.example/a", "https://my.bank.example/"]) expect(await r.read(url, never)).toEqual({ unread: "refused" });
    expect(made).toEqual([]);
    expect(await r.read("https://notbank.example/", never)).toEqual({ unread: "load" });
    expect(made).toEqual(["window"]);
  });

  it("offline opens nothing, and is no refusal", async () => {
    expect(await reader({ online: () => false }).read("http://127.0.0.1/", never)).toEqual({ unread: "offline" });
    expect(made).toEqual([]);
  });

  it("the network going down during the read is offline, not a failed load", async () => {
    let asked = 0;
    expect(await reader({ online: () => asked++ === 0 }).read("https://shop.example/", never)).toEqual({ unread: "offline" });
  });

  it("an aborted read opens nothing, and the next one still runs", async () => {
    const r = reader();
    expect(await r.read("https://shop.example/", AbortSignal.abort())).toEqual({ unread: "load" });
    expect(made).toEqual([]);
    await r.read("https://shop.example/", never);
    expect(made).toEqual(["window"]);
  });

  it("a signal already aborted is answered at once, whatever is being read", async () => {
    const r = reader({ online: () => { throw new Error("asked"); } });
    (r as unknown as { queue: Promise<void> }).queue = new Promise(() => {});
    expect(await r.read("https://shop.example/", AbortSignal.abort())).toEqual({ unread: "load" });
  });

  it("what fails on the way leaves no window and no stuck queue", async () => {
    windows = true;
    const r = reader();
    expect(await r.read("https://shop.example/", never)).toEqual({ unread: "load" });
    expect(made).toEqual(["window", "destroyed"]);
    expect(await reader({ blockedHosts: () => { throw new Error("no list"); } }).read("https://shop.example/", never)).toEqual({ unread: "load" });
    expect(await r.read("https://shop.example/", never)).toEqual({ unread: "load" });
    expect(made).toEqual(["window", "destroyed", "window", "destroyed"]);
  });
});

describe("pageData: what a page answered, held to size", () => {
  const answer = (more: object = {}) => JSON.stringify({ url: "x", title: "Lamp", whole: "text", ld: [], micro: [], meta: {}, links: [], hasPassword: false, tree: [{ t: "p", kids: [{ t: "text", text: "text" }] }], ...more });
  const at = "https://shop.example/p/lamp";

  it("is the page, at the address the window is at", () => {
    expect(pageData(answer(), at, 200)).toEqual({ url: at, title: "Lamp", status: 200, markdown: "text", whole: "text", ld: [], micro: [], meta: {}, links: [], hasPassword: false });
  });

  it("is cut where it is long, and nothing where it is endless or no page at all", () => {
    const p = pageData(answer({ title: "t".repeat(5000), whole: "w".repeat(300_000), tree: [{ t: "text", text: "m".repeat(300_000) }] }), at, 200)!;
    expect([p.title.length, p.whole.length, p.markdown.length]).toEqual([1_000, 200_000, 200_000]);
    expect(pageData(answer({ whole: "w".repeat(3_000_000) }), at, 200)).toBeNull();
    expect(pageData(answer(), `${at}?${"a".repeat(4_000)}`, 200)).toBeNull();
    for (const odd of [undefined, null, 5, "", "x", "null", "[]", answer({ title: 5 }), answer({ links: {} }), answer({ meta: null })]) expect(pageData(odd, at, 200)).toBeNull();
  });

  it("a tree nested beyond reason costs only the main content", () => {
    let tree: object = { t: "text", text: "x" };
    for (let i = 0; i < 100; i++) tree = { t: "p", kids: [tree] };
    expect(pageData(answer({ tree: [tree] }), at, 200)?.markdown).toBe("x");
    const deep = `${'{"t":"p","kids":['.repeat(50_000)}{"t":"text","text":"x"}${"]}".repeat(50_000)}`;
    expect(pageData(answer().replace(/"tree":.*$/, `"tree":[${deep}]}`), at, 200)).toMatchObject({ whole: "text", markdown: "" });
  });
});
