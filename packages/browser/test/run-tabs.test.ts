/**
 * The tabs a run opens to read the web are closed when that run settles
 * (finished, stopped or failed). What it read is already kept elsewhere
 * (the conversation's findings); the pages themselves are not. Tabs the user
 * opened or picked stay, and so does a tab another run is still using.
 */
import { describe, expect, it } from "vitest";
import type { ToolContext } from "@vunemi/agent-core";
import type { BrowserBackend, TabInfo } from "../src/backend.js";
import { BrowserController } from "../src/controller.js";
import { createBrowserTools } from "../src/tools.js";

/** Opens and closes tabs; attaching fails, so a page tool stops right after opening its tab. */
function backend(tabs: TabInfo[]): BrowserBackend & { closed: string[] } {
  let next = 100;
  const closed: string[] = [];
  return {
    kind: "embedded",
    connected: true,
    closed,
    listTabs: async () => tabs.map((t) => ({ ...t })),
    openTab: async (url) => {
      const id = String(next++);
      tabs.push({ targetId: id, url, title: "" });
      return id;
    },
    closeTab: async (id) => {
      closed.push(id);
      const i = tabs.findIndex((t) => t.targetId === id);
      if (i >= 0) tabs.splice(i, 1);
    },
    activateTab: async () => undefined,
    attach: async () => { throw new Error("no page in this test"); },
    onDetach: () => () => undefined,
    close: async () => undefined,
  };
}

function ctx(runId: string): ToolContext {
  return { runId, signal: new AbortController().signal, handoff: async () => false, attach: () => undefined } as unknown as ToolContext;
}

async function goto(browser: BrowserController, runId: string, url: string, newTab = true): Promise<void> {
  const tool = createBrowserTools(browser).find((t) => t.name === "page_goto")!;
  await tool.run({ url, new_tab: newTab, purpose: "research" }, ctx(runId)).catch(() => undefined);
}

describe("tabs a run opened for research", () => {
  it("are closed when the run settles", async () => {
    const tabs: TabInfo[] = [];
    const b = backend(tabs);
    const browser = new BrowserController(async () => b);

    await goto(browser, "run-1", "https://example.com/a");
    await goto(browser, "run-1", "https://example.com/b");
    expect(tabs).toHaveLength(2);

    await browser.releaseRun("run-1");
    expect(tabs).toEqual([]);
    expect(await browser.tabs()).toEqual([]);
  });

  it("leave the user's own tabs open, and a tab the user picked", async () => {
    const tabs: TabInfo[] = [{ targetId: "7", url: "https://example.com/mine", title: "Mine" }];
    const b = backend(tabs);
    const browser = new BrowserController(async () => b);

    await goto(browser, "run-1", "https://example.com/a");
    await goto(browser, "run-1", "https://example.com/b");
    // The user brings the second research tab forward to keep reading it.
    browser.follow("101");

    await browser.releaseRun("run-1");
    expect(tabs.map((t) => t.targetId)).toEqual(["7", "101"]);
    expect(b.closed).toEqual(["100"]);
  });

  it("leave a tab another run is still using until that run settles too", async () => {
    const tabs: TabInfo[] = [];
    const b = backend(tabs);
    const browser = new BrowserController(async () => b);

    await goto(browser, "run-1", "https://example.com/a");
    // A second task explicitly selects this research tab to share it.
    await browser.asRun("run-2", () => browser.focus(1));
    await goto(browser, "run-2", "https://example.com/b", false);

    await browser.releaseRun("run-1");
    expect(tabs.map((t) => t.targetId)).toEqual(["100"]);
    await browser.releaseRun("run-2");
    expect(tabs).toEqual([]);
  });

  it("are not closed by another run settling", async () => {
    const tabs: TabInfo[] = [];
    const b = backend(tabs);
    const browser = new BrowserController(async () => b);

    await goto(browser, "run-1", "https://example.com/a");
    await browser.releaseRun("run-2");
    expect(tabs).toHaveLength(1);
  });

  it("settle quietly when the user already closed them", async () => {
    const tabs: TabInfo[] = [];
    const b = backend(tabs);
    const browser = new BrowserController(async () => b);

    await goto(browser, "run-1", "https://example.com/a");
    tabs.splice(0);
    await expect(browser.releaseRun("run-1")).resolves.toBeUndefined();
    expect(b.closed).toEqual([]);
  });
});
