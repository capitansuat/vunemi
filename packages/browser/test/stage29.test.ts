import { afterEach, expect, it, vi } from "vitest";
import { BrowserController } from "../src/controller.js";
import { ResearchTimeout } from "../src/research-navigation.js";
import type { BrowserBackend } from "../src/backend.js";

afterEach(() => {
  vi.useRealTimers();
});
function scenario(secondStalls = false) {
  vi.useFakeTimers();
  const tabs = new Set<string>();
  const backend = {
    connected: true,
    kind: "embedded",
    onDetach: () => () => {},
    listTabs: async () =>
      [...tabs].map((targetId) => ({
        targetId,
        url: "about:blank",
        title: "",
      })),
    openTab: async () => {
      const id = "tab" + tabs.size;
      tabs.add(id);
      return id;
    },
    closeTab: async (id: string) => {
      tabs.delete(id);
    },
  } as unknown as BrowserBackend;
  const browser = new BrowserController(async () => backend);
  const stalled = new Promise<void>(() => {});
  const navigate = vi.fn(() => stalled);
  if (!secondStalls)
    navigate.mockResolvedValue(undefined).mockImplementationOnce(() => stalled);
  const methods = browser as unknown as {
    page(target: string): Promise<unknown>;
    landing(): Promise<string>;
  };
  vi.spyOn(methods, "page").mockImplementation(async (target) => ({
    target,
    driver: { navigate, settle: async () => {} },
  }));
  vi.spyOn(methods, "landing").mockResolvedValue("fresh");
  const ctrl = new AbortController();
  const run = browser.asRun("r", () =>
    browser.goto("https://example.com/read", false, undefined, {
      signal: ctrl.signal,
    }),
  );
  return { run, browser, tabs, navigate, ctrl };
}
it("retries a stalled research request on a fresh tab and cleans up both", async () => {
  const { run, browser, tabs, navigate } = scenario();
  await vi.advanceTimersByTimeAsync(18001);
  expect(await run).toBe("fresh");
  expect(navigate).toHaveBeenCalledTimes(2);
  expect(tabs.size).toBe(2);
  await browser.releaseRun("r");
  expect(tabs.size).toBe(0);
});
it("does not retry after the user adopts the tab", async () => {
  const { run, browser, tabs, navigate } = scenario();
  const check = expect(run).rejects.toBeInstanceOf(ResearchTimeout);
  await vi.advanceTimersByTimeAsync(2);
  browser.follow("tab0");
  await vi.advanceTimersByTimeAsync(18000);
  await check;
  expect(navigate).toHaveBeenCalledOnce();
  await browser.releaseRun("r");
  expect(tabs.has("tab0")).toBe(true);
});
it("bounds the second navigation too", async () => {
  const { run, navigate } = scenario(true);
  const check = expect(run).rejects.toBeInstanceOf(ResearchTimeout);
  await vi.advanceTimersByTimeAsync(36001);
  await check;
  expect(navigate).toHaveBeenCalledTimes(2);
});
it("cancels without retry or lingering timer", async () => {
  const { run, navigate, ctrl } = scenario();
  await vi.advanceTimersByTimeAsync(1);
  ctrl.abort(new Error("cancelled"));
  await expect(run).rejects.toThrow("cancelled");
  expect(navigate).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
