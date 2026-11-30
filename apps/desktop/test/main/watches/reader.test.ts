import { beforeEach, describe, expect, it, vi } from "vitest";

const made: string[] = [];
vi.mock("electron", () => ({
  app: { on: () => {}, userAgentFallback: "" },
  session: { fromPartition: () => ({
    setUserAgent: () => {}, setPermissionRequestHandler: () => {}, setPermissionCheckHandler: () => {}, setDevicePermissionHandler: () => {}, on: () => {},
    webRequest: { onBeforeRequest: () => {}, onHeadersReceived: () => {} },
  }) },
  BrowserWindow: class { constructor() { made.push("window"); throw new Error("no window in a test"); } },
  WebContentsView: class {},
}));
const { PageReader } = await import("../../../src/main/watches/reader.js");

const never = new AbortController().signal;
const reader = (more: Partial<ConstructorParameters<typeof PageReader>[0]> = {}) =>
  new PageReader({ trusted: () => new Set(), blockedHosts: () => [], online: () => true, ...more });

beforeEach(() => void (made.length = 0));

describe("PageReader, before anything is opened", () => {
  it.each([
    "http://127.0.0.1:4711/", "http://localhost:4711/", "http://[::1]/", "http://192.168.0.1/", "http://nas.local/",
    "file:///etc/hosts", "about:blank", "javascript:alert(1)", "data:text/html,x", "https://user:pass@shop.example/", "shop.example",
  ])("refuses %s", async (url) => {
    expect(await reader().read(url, never)).toEqual({ unread: "refused" });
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
});
