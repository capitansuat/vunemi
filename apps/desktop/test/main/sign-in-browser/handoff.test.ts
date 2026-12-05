import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { ChromeCookie } from "../../../src/main/sign-in-browser/cookies.js";
import { SignInHandoff } from "../../../src/main/sign-in-browser/handoff.js";

const cookie = (domain: string, value: string): ChromeCookie => ({
  name: "sid", value, domain, path: "/", expires: 1900000000, httpOnly: true, secure: true, session: false, sameSite: "Lax",
});
const COOKIES = [cookie(".shop.example", "invented-shop-secret"), cookie(".idp.example", "invented-idp-secret"), cookie(".other.example", "invented-other-secret")];

/** A browser whose DevTools answers are scripted, and whose events the test fires. */
function fakeBrowser() {
  const listeners = new Map<string, (p: any) => void>();
  const sent: string[] = [];
  let gone = false;
  const child = Object.assign(new EventEmitter(), { pid: 1, kill: vi.fn(() => true) });
  const cdp = {
    send: vi.fn(async (method: string, _params?: any): Promise<any> => {
      if (gone) throw new Error("closed");
      sent.push(method);
      if (method === "Storage.getCookies") return { cookies: COOKIES };
      if (method === "Target.setDiscoverTargets") {
        fire("Target.targetCreated", { targetInfo: { targetId: "p1", type: "page", url: "https://shop.example/login" } });
      }
      return {};
    }),
    on: vi.fn((event: string, l: (p: any) => void) => {
      listeners.set(event, l);
      return () => listeners.delete(event);
    }),
    close: vi.fn(),
  };
  const fire = (event: string, params: any) => listeners.get(event)?.(params);
  const quit = () => {
    gone = true;
    child.emit("exit");
  };
  return { child, cdp, sent, fire, quit };
}

function setup() {
  const browser = fakeBrowser();
  const launch = vi.fn(() => ({ child: browser.child, cdp: browser.cdp }));
  const setCookie = vi.fn(async () => {});
  const reload = vi.fn();
  const lines: string[] = [];
  const handoff = new SignInHandoff({
    find: () => ({ name: "Edge", path: "/fake/edge" }),
    launch,
    profileDir: "/p",
    setCookie,
    reload,
    log: (line) => lines.push(line),
  });
  return { handoff, browser, launch, setCookie, reload, lines };
}

async function signedIn() {
  const s = setup();
  await s.handoff.start("t1", "https://shop.example/login");
  s.browser.fire("Target.targetInfoChanged", { targetInfo: { targetId: "p1", type: "page", url: "https://accounts.idp.example/s" } });
  return s;
}

describe("signing in through Chrome", () => {
  it("opens the page with Vunemi's profile and no debugging port", async () => {
    const { handoff, launch } = setup();
    await handoff.start("t1", "https://shop.example/login");
    expect(launch).toHaveBeenCalledWith("/fake/edge", ["--user-data-dir=/p", "--remote-debugging-pipe", "--no-first-run", "--no-default-browser-check", "https://shop.example/login"]);
    expect(handoff.state).toEqual({ tabId: "t1", browser: "Edge" });
    expect(handoff.browser).toBe("Edge");
  });

  it("carries the visited sites' cookies on Done and reloads the tab", async () => {
    const { handoff, setCookie, reload, browser } = await signedIn();
    await expect(handoff.done()).resolves.toEqual({ carried: 2 });
    expect(setCookie.mock.calls.map(([c]: any) => c.domain)).toEqual([".shop.example", ".idp.example"]);
    expect(browser.sent).toContain("Browser.close");
    expect(reload).toHaveBeenCalledWith("t1");
    expect(handoff.state).toBeNull();
  });

  it("carries when the last page closes", async () => {
    const { handoff, setCookie, reload, browser } = await signedIn();
    const changed = new Promise<void>((resolve) => handoff.onChange(() => handoff.state === null && resolve()));
    browser.fire("Target.targetDestroyed", { targetId: "p1" });
    await changed;
    expect(setCookie).toHaveBeenCalledTimes(2);
    expect(reload).toHaveBeenCalledWith("t1");
  });

  it("carries nothing and says so when the browser quits first", async () => {
    const { handoff, setCookie, browser, lines } = await signedIn();
    browser.quit();
    await expect(handoff.done()).resolves.toEqual({ carried: 0 });
    expect(setCookie).not.toHaveBeenCalled();
    expect(lines.join("\n")).toContain("browser closed before cookies could be read");
    expect(handoff.state).toBeNull();
  });

  it("one window at a time", async () => {
    const { handoff, launch, browser } = await signedIn();
    await handoff.start("t2", "https://else.example/");
    expect(launch).toHaveBeenCalledTimes(1);
    expect(browser.cdp.send).toHaveBeenCalledWith("Target.activateTarget", { targetId: "p1" });
    expect(handoff.state).toEqual({ tabId: "t1", browser: "Edge" });
  });

  it("still carries when the tab is gone", async () => {
    const { handoff, reload } = await signedIn();
    reload.mockImplementation(() => {
      throw new Error("no tab");
    });
    await expect(handoff.done()).resolves.toEqual({ carried: 2 });
  });

  it("Cancel carries nothing", async () => {
    const { handoff, setCookie, browser } = await signedIn();
    await handoff.cancel();
    expect(setCookie).not.toHaveBeenCalled();
    expect(browser.sent).toContain("Browser.close");
    expect(browser.sent).not.toContain("Storage.getCookies");
    expect(handoff.state).toBeNull();
  });

  it("never logs a cookie value", async () => {
    const { handoff, lines } = await signedIn();
    await handoff.done();
    expect(lines.length).toBeGreaterThan(0);
    for (const c of COOKIES) expect(lines.join("\n")).not.toContain(c.value);
  });

  it("looks for the browser once, not every time the state is read", () => {
    const find = vi.fn(() => ({ name: "Edge", path: "/fake/edge" }));
    const handoff = new SignInHandoff({ find, launch: vi.fn(), profileDir: "/p", setCookie: vi.fn(), reload: vi.fn(), log: vi.fn() });
    void handoff.browser;
    void handoff.browser;
    expect(find).toHaveBeenCalledTimes(1);
  });

  it("looks again when the button is pressed and none was found", async () => {
    const find = vi.fn(() => null);
    const handoff = new SignInHandoff({ find, launch: vi.fn(), profileDir: "/p", setCookie: vi.fn(), reload: vi.fn(), log: vi.fn() });
    void handoff.browser;
    void handoff.browser;
    await handoff.start("t1", "https://shop.example/");
    expect(find).toHaveBeenCalledTimes(2);
  });

  it("has no browser and does nothing when none is installed", async () => {
    const launch = vi.fn();
    const handoff = new SignInHandoff({ find: () => null, launch, profileDir: "/p", setCookie: vi.fn(), reload: vi.fn(), log: vi.fn() });
    expect(handoff.browser).toBeNull();
    await handoff.start("t1", "https://shop.example/");
    expect(launch).not.toHaveBeenCalled();
    expect(handoff.state).toBeNull();
  });
});
