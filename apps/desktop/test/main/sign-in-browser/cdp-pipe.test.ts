import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { launchBrowser, PipeCdp } from "../../../src/main/sign-in-browser/cdp-pipe.js";

const fixture = fileURLToPath(new URL("../fixtures/fake-cdp-browser.mjs", import.meta.url));
let open: ReturnType<typeof launchBrowser> | null = null;

function start() {
  open = launchBrowser(process.execPath, [fixture]);
  return open.cdp;
}

afterEach(() => {
  open?.cdp.close();
  open?.child.kill();
  open = null;
});

describe("Chrome DevTools over a pipe", () => {
  it("answers a command", async () => {
    await expect(start().send("Browser.getVersion")).resolves.toEqual({ product: "FakeChrome/1" });
  });

  it("rejects a failed command", async () => {
    await expect(start().send("Fail.me")).rejects.toThrow("it failed");
  });

  it("delivers events", async () => {
    const cdp = start();
    const seen = new Promise((resolve) => cdp.on("Target.targetInfoChanged", resolve));
    await cdp.send("Target.setDiscoverTargets", { discover: true });
    await expect(seen).resolves.toEqual({ targetInfo: { targetId: "t1", type: "page", url: "https://example.com/" } });
  });

  it("splits messages that arrive together and joins one that arrives in parts", async () => {
    const write = new PassThrough();
    const read = new PassThrough();
    const cdp = new PipeCdp(write, read);
    const first = cdp.send("A.one");
    const second = cdp.send("A.two");
    const third = cdp.send("A.three");
    read.write(JSON.stringify({ id: 1, result: { n: 1 } }) + "\0" + JSON.stringify({ id: 2, result: { n: 2 } }) + "\0");
    const frame = JSON.stringify({ id: 3, result: { n: "drei" } }) + "\0";
    read.write(frame.slice(0, 5));
    read.write(frame.slice(5, 12));
    read.write(frame.slice(12));
    await expect(Promise.all([first, second, third])).resolves.toEqual([{ n: 1 }, { n: 2 }, { n: "drei" }]);
    cdp.close();
  });

  it("rejects what is pending on close", async () => {
    const cdp = new PipeCdp(new PassThrough(), new PassThrough());
    const pending = cdp.send("Never.answered");
    cdp.close();
    await expect(pending).rejects.toThrow("closed");
  });
});
