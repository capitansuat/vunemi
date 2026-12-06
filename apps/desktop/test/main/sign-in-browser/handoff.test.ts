import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { ChromeCookie } from "../../../src/main/sign-in-browser/cookies.js";
import { SignInHandoff } from "../../../src/main/sign-in-browser/handoff.js";

const cookie = (domain: string, value: string, extra: Partial<ChromeCookie> = {}): ChromeCookie => ({
  name: "sid", value, domain, path: "/", expires: 1900000000, httpOnly: true, secure: true, session: false, sameSite: "Lax", ...extra,
});
const COOKIES = [
  cookie(".shop.example", "invented-shop-secret"),
  cookie(".idp.example", "invented-idp-secret"),
  cookie(".cdn.example", "invented-partitioned-secret", { partitionKey: { topLevelSite: "https://shop.example" } }),
];

/** A plain browser process: exits when quit, or when the test says the user quit it. */
function fakeChild() {
  return Object.assign(new EventEmitter(), { pid: 7, exitCode: null as number | null });
}

function setup(opts: { readFails?: boolean } = {}) {
  const children: ReturnType<typeof fakeChild>[] = [];
  const spawnPlain = vi.fn((_path: string, _args: string[]) => {
    const c = fakeChild();
    children.push(c);
    return c;
  });
  const quit = vi.fn(async (child: any) => {
    child.exitCode = 0;
    child.emit("exit");
  });
  const readCookies = vi.fn(async (_path: string, _profile: string) => {
    if (opts.readFails) throw new Error("no browser");
    return COOKIES;
  });
  const setCookie = vi.fn(async () => {});
  const reload = vi.fn();
  const lines: string[] = [];
  const carriedSites: string[][] = [];
  const handoff = new SignInHandoff({
    onCarried: (sites) => carriedSites.push(sites),
    find: () => ({ name: "Edge", path: "/fake/edge" }),
    spawnPlain,
    quit,
    readCookies,
    profileDir: "/p",
    setCookie,
    reload,
    log: (line) => lines.push(line),
  });
  return { handoff, children, spawnPlain, quit, readCookies, setCookie, reload, lines, carriedSites };
}

describe("signing in through Chrome", () => {
  it("opens a plain browser: Vunemi's profile, no debugging at all", async () => {
    const { handoff, spawnPlain } = setup();
    await handoff.start("t1", "https://shop.example/login");
    expect(spawnPlain).toHaveBeenCalledWith("/fake/edge", ["--user-data-dir=/p", "--no-first-run", "--no-default-browser-check", "https://shop.example/login"]);
    expect(spawnPlain.mock.calls[0]![1].join(" ")).not.toMatch(/remote-debugging|enable-automation/);
    expect(handoff.state).toEqual({ tabId: "t1", browser: "Edge" });
  });

  it("on Done quits the browser, then reads its cookies and carries them, not partitioned ones", async () => {
    const { handoff, children, quit, readCookies, setCookie, reload } = setup();
    await handoff.start("t1", "https://shop.example/login");
    await expect(handoff.done()).resolves.toEqual({ carried: 2 });
    expect(quit).toHaveBeenCalledWith(children[0]);
    expect(quit.mock.invocationCallOrder[0]!).toBeLessThan(readCookies.mock.invocationCallOrder[0]!);
    expect(readCookies).toHaveBeenCalledWith("/fake/edge", "/p");
    expect(setCookie.mock.calls.map(([c]: any) => c.domain)).toEqual([".shop.example", ".idp.example"]);
    expect(reload).toHaveBeenCalledWith("t1");
    expect(handoff.state).toBeNull();
  });

  it("carries when the user quits the browser themselves", async () => {
    const { handoff, children, quit, setCookie, reload } = setup();
    await handoff.start("t1", "https://shop.example/login");
    const ended = new Promise<void>((resolve) => handoff.onChange(() => handoff.state === null && resolve()));
    children[0]!.exitCode = 0;
    children[0]!.emit("exit");
    await ended;
    expect(quit).not.toHaveBeenCalled();
    expect(setCookie).toHaveBeenCalledTimes(2);
    expect(reload).toHaveBeenCalledWith("t1");
  });

  it("says so when the cookies can't be read", async () => {
    const { handoff, setCookie, lines } = setup({ readFails: true });
    await handoff.start("t1", "https://shop.example/login");
    await expect(handoff.done()).resolves.toEqual({ carried: 0 });
    expect(setCookie).not.toHaveBeenCalled();
    expect(lines.join("\n")).toContain("couldn't read the browser's cookies");
    expect(handoff.state).toBeNull();
  });

  it("one window at a time: a second press hands the page to the open browser", async () => {
    const { handoff, spawnPlain, children } = setup();
    await handoff.start("t1", "https://shop.example/login");
    await handoff.start("t2", "https://else.example/");
    expect(spawnPlain).toHaveBeenCalledTimes(2);
    expect(spawnPlain.mock.calls[1]![1]).toEqual(["--user-data-dir=/p", "https://else.example/"]);
    // That second process only hands the page over and leaves; it doesn't end the sign-in.
    children[1]!.exitCode = 0;
    children[1]!.emit("exit");
    expect(handoff.state).toEqual({ tabId: "t1", browser: "Edge" });
  });

  it("still carries when the tab is gone", async () => {
    const { handoff, reload } = setup();
    reload.mockImplementation(() => {
      throw new Error("no tab");
    });
    await handoff.start("t1", "https://shop.example/login");
    await expect(handoff.done()).resolves.toEqual({ carried: 2 });
  });

  it("Cancel quits and carries nothing", async () => {
    const { handoff, quit, readCookies, setCookie } = setup();
    await handoff.start("t1", "https://shop.example/login");
    await handoff.cancel();
    expect(quit).toHaveBeenCalled();
    expect(readCookies).not.toHaveBeenCalled();
    expect(setCookie).not.toHaveBeenCalled();
    expect(handoff.state).toBeNull();
  });

  it("never logs a cookie value", async () => {
    const { handoff, lines } = setup();
    await handoff.start("t1", "https://shop.example/login");
    await handoff.done();
    expect(lines.length).toBeGreaterThan(0);
    for (const c of COOKIES) expect(lines.join("\n")).not.toContain(c.value);
  });

  it("looks for the browser once, not every time the state is read", () => {
    const find = vi.fn(() => ({ name: "Edge", path: "/fake/edge" }));
    const handoff = new SignInHandoff({ find, spawnPlain: vi.fn(), quit: vi.fn(), readCookies: vi.fn(), profileDir: "/p", setCookie: vi.fn(), reload: vi.fn(), log: vi.fn() });
    void handoff.browser;
    void handoff.browser;
    expect(find).toHaveBeenCalledTimes(1);
  });

  it("looks again when the button is pressed and none was found", async () => {
    const find = vi.fn(() => null);
    const spawnPlain = vi.fn();
    const handoff = new SignInHandoff({ find, spawnPlain, quit: vi.fn(), readCookies: vi.fn(), profileDir: "/p", setCookie: vi.fn(), reload: vi.fn(), log: vi.fn() });
    void handoff.browser;
    await handoff.start("t1", "https://shop.example/");
    expect(find).toHaveBeenCalledTimes(2);
    expect(spawnPlain).not.toHaveBeenCalled();
    expect(handoff.state).toBeNull();
  });

  it("names the sites it carried a session for (no values), so the agent can ask before opening them", async () => {
    const { handoff, carriedSites } = setup();
    await handoff.start("t1", "https://shop.example/login");
    await handoff.done();
    expect(carriedSites).toEqual([["shop.example", "idp.example"]]);
    expect(JSON.stringify(carriedSites)).not.toMatch(/secret/);
  });

  it("names none when nothing came across", async () => {
    const { handoff, carriedSites } = setup({ readFails: true });
    await handoff.start("t1", "https://shop.example/login");
    await handoff.done();
    expect(carriedSites).toEqual([]);
  });
});
