import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
const native = vi.hoisted(() => ({ options: [] as any[], session: {}, popup: undefined as any }));
vi.mock("electron", () => ({
  app: {}, session: { fromPartition: () => native.session },
  WebContentsView: class {
    webContents = { loadURL: async () => {} };
    constructor(options: any) { native.options.push(options); }
  },
}));
const { EmbeddedBrowser } = await import("../../src/main/embedded-browser.js");
describe("native view construction", () => {
  it("creates a fresh view without a webContents property and preserves the persistent isolated profile", () => {
    native.options.length = 0;
    const owner = new EmbeddedBrowser() as any;
    owner.win = { isDestroyed: () => false };
    owner.secureSession = () => {};
    owner.adopt = () => ({ id: "1" });
    owner.open("https://example.com");
    expect(native.options[0]).not.toHaveProperty("webContents");
    expect(native.options[0].webPreferences).toMatchObject({ partition: "persist:vunemi-browser", sandbox: true, contextIsolation: true, nodeIntegration: false });
  });
  it.each([undefined, { id: 42 }])("omits an absent popup contents but retains real Chromium contents: %j", contents => {
    native.options.length = 0;
    const owner = new EmbeddedBrowser() as any;
    owner.win = { isDestroyed: () => false };
    owner.adopt = () => ({ id: "2" });
    owner.wireDetach = () => {};
    const wc = Object.assign(new EventEmitter(), {
      ipc: new EventEmitter(),
      setWindowOpenHandler: (handler: any) => { native.popup = handler; },
    });
    owner.wire({ id: "1", view: { webContents: wc } });
    const popup = native.popup({ url: "https://example.com" });
    popup.createWindow({ webContents: contents, webPreferences: { sandbox: true } });
    if (contents) expect(native.options[0].webContents).toBe(contents);
    else expect(native.options[0]).not.toHaveProperty("webContents");
  });
});
