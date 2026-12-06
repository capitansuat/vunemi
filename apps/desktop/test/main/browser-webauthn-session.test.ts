import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
const native = vi.hoisted(() => ({ show: vi.fn(), fromFrame: vi.fn() }));
vi.mock("electron", () => ({ app: {}, session: {}, WebContentsView: class {}, dialog: { showMessageBox: native.show }, webContents: { fromFrame: native.fromFrame } }));
vi.mock("../../src/main/web-session.js", () => ({ secureWebSession: vi.fn() }));
const { EmbeddedBrowser } = await import("../../src/main/embedded-browser.js");

function fixture() {
  const browser = new EmbeddedBrowser();
  const frame = { url: "https://shop.example/login", detached: false };
  const wc = Object.assign(new EventEmitter(), { mainFrame: frame, isDestroyed: () => false, getURL: () => frame.url });
  native.fromFrame.mockReturnValue(wc);
  const owner = browser as any;
  owner.win = { isDestroyed: () => false, isVisible: () => true, isFocused: () => true };
  owner.bounds = { x: 0, y: 0, width: 800, height: 600 };
  owner.active = "7";
  owner.tabs = [{ id: "7", view: { webContents: wc } }];
  const session = new EventEmitter();
  owner.secureSession(session);
  let answer!: (value: { response: number }) => void;
  native.show.mockImplementation(() => new Promise(r => { answer = r; }));
  const callback = vi.fn();
  const details = { frame, relyingPartyId: "shop.example", accounts: [{ credentialId: "synthetic-id", name: "demo@shop.example" }] };
  const start = (cb = callback) => session.emit("select-webauthn-account", {}, details, cb);
  return { owner, wc, start, callback, finish: (response = 1) => answer({ response }) };
}
beforeEach(() => vi.clearAllMocks());
describe("the actual embedded session account handler", () => {
  it("keeps a choice alive through an unrelated iframe navigation and modal focus change", async () => {
    const f = fixture(); f.start();
    expect(native.show).toHaveBeenCalledOnce();
    f.owner.win.isFocused = () => false;
    f.wc.emit("did-start-navigation", { isMainFrame: false, isSameDocument: false });
    expect(native.show.mock.calls[0]![1].signal.aborted).toBe(false);
    f.finish();
    await vi.waitFor(() => expect(f.callback).toHaveBeenCalledWith("synthetic-id"));
    expect(f.callback).toHaveBeenCalledOnce();
    expect(f.wc.listenerCount("did-start-navigation")).toBe(0);
  });
  it("cancels if the requesting main document reloads even at the same URL", async () => {
    const f = fixture(); f.start();
    f.wc.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
    expect(native.show.mock.calls[0]![1].signal.aborted).toBe(true);
    f.finish();
    await vi.waitFor(() => expect(f.callback).toHaveBeenCalledWith(undefined));
  });
  it("does not open two native account dialogs", async () => {
    const f = fixture(); f.start(); const other = vi.fn(); f.start(other);
    expect(other).toHaveBeenCalledOnce(); expect(other).toHaveBeenCalledWith();
    expect(native.show).toHaveBeenCalledOnce();
    f.finish(0);
    await vi.waitFor(() => expect(f.callback).toHaveBeenCalledWith(undefined));
  });
  it("rejects a hidden browser before showing account names", () => {
    const f = fixture(); f.owner.bounds = null; f.start();
    expect(native.show).not.toHaveBeenCalled(); expect(f.callback).toHaveBeenCalledWith();
  });
});
