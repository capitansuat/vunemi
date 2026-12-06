/**
 * Sites the user signed in to through Chrome (their session was carried into the pane):
 * the agent asks before it opens one, and reads nothing of one it reached another way.
 */
import { describe, expect, it, vi } from "vitest";
import type { BrowserController } from "../src/controller.js";
import { createBrowserTools } from "../src/tools.js";

function setup(startHost: string | null) {
  const state = { host: startHost };
  const browser = {
    kind: "embedded",
    host: () => state.host,
    liveHost: async () => state.host,
    trusted: () => new Set<string>(),
    kindFor: () => "link",
    lineFor: () => "[1] link Inbox",
    recheckKind: async () => null,
    challenge: null,
    goto: vi.fn(async (url: string) => {
      state.host = new URL(url).hostname;
      return `[tab 1] page — ${url}`;
    }),
    back: vi.fn(async () => {
      state.host = "duckduckgo.com";
      return "[tab 1] back";
    }),
    read: vi.fn(async () => "the page's text"),
    act: vi.fn(async () => {
      state.host = "mail.google.com";
      return "[tab 1] Inbox — https://mail.google.com/";
    }),
    tabs: vi.fn(async () => []),
    asRun: <T,>(_runId: string, work: () => Promise<T>) => work(),
  } as unknown as BrowserController;
  const list = createBrowserTools(browser, { signedIn: () => new Set(["google.com", "accounts.shop.example"]) });
  const tool = (name: string) => list.find((t) => t.name === name)!;
  const ctx = (runId: string) => ({ runId, handoff: async () => true, signal: new AbortController().signal }) as never;
  return { state, browser, tool, ctx };
}

describe("sites signed in through Chrome", () => {
  it("always asks before opening one, whatever the settings allow", () => {
    const { tool } = setup(null);
    const goto = tool("page_goto");
    expect(goto.classify?.({ url: "https://mail.google.com/mail/" })).toBe("outbound");
    expect(goto.alwaysAskWhen?.({ url: "https://mail.google.com/mail/" })).toBe(true);
    expect(goto.alwaysAskWhen?.({ url: "https://accounts.shop.example/me" })).toBe(true);
  });

  it("doesn't ask for other sites or lookalikes", () => {
    const { tool } = setup(null);
    const goto = tool("page_goto");
    for (const url of ["https://duckduckgo.com/?q=x", "https://google.com.evil.example/", "https://notgoogle.com/", "https://shop.example/"]) {
      expect(goto.classify?.({ url })).toBe("read");
      expect(goto.alwaysAskWhen?.({ url })).toBe(false);
    }
  });

  it("reads nothing of such a page the agent didn't open with the user's yes", async () => {
    const { tool, ctx, browser } = setup("mail.google.com");
    await expect(tool("page_read").run({}, ctx("r1"))).rejects.toThrow(/signed in.*page_goto/s);
    expect(browser.read).not.toHaveBeenCalled();
  });

  it("reads it in the task where the user said yes to opening it, and not in the next", async () => {
    const { tool, ctx } = setup(null);
    await tool("page_goto").run({ url: "https://mail.google.com/mail/" }, ctx("r1"));
    await expect(tool("page_read").run({}, ctx("r1"))).resolves.toBe("the page's text");
    await expect(tool("page_read").run({}, ctx("r2"))).rejects.toThrow(/signed in/);
  });

  it("withholds what a click shows when it lands on such a site", async () => {
    const { tool, ctx } = setup("duckduckgo.com");
    await expect(tool("page_click").run({ ref: 1 }, ctx("r1"))).rejects.toThrow(/signed in.*page_goto/s);
  });

  it("still lets the agent leave such a page", async () => {
    const { tool, ctx, state } = setup("mail.google.com");
    await expect(tool("page_back").run({}, ctx("r1"))).resolves.toContain("back");
    expect(state.host).toBe("duckduckgo.com");
    await expect(tool("tabs_list").run({}, ctx("r1"))).resolves.toBeDefined();
  });
});
