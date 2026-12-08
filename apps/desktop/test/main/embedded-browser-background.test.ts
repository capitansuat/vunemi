import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
const native = vi.hoisted(() => ({ views: [] as any[], session: new (class {})() }));
vi.mock("electron", () => ({
  app: {}, session: { fromPartition: () => native.session },
  WebContentsView: class {
    visible = true;
    destroyed = false;
    bounds: unknown;
    popup: any;
    url = "";
    loads: string[] = [];
    webContents: any;
    constructor() {
      const id = native.views.length + 1;
      this.webContents = Object.assign(new EventEmitter(), {
        id, session: native.session, ipc: new EventEmitter(), debugger: new EventEmitter(),
        isDestroyed: () => this.destroyed,
        close: () => { this.destroyed = true; this.webContents.emit("destroyed"); },
        getURL: () => this.url, getTitle: () => this.url, isLoading: () => false,
        navigationHistory: { canGoBack: () => false, canGoForward: () => false },
        loadURL: async (url: string) => { this.url = url; this.loads.push(url); },
        setWindowOpenHandler: (handler: any) => { this.popup = handler; },
      });
      native.views.push(this);
    }
    setVisible(value: boolean) { this.visible = value; }
    getVisible() { return this.visible; }
    setBounds(value: unknown) { this.bounds = value; }
    setBackgroundColor() {}
  },
}));
const { EmbeddedBrowser, EmbeddedBackend } = await import("../../src/main/embedded-browser.js");
function fixture() {
  const browser = new EmbeddedBrowser();
  const owner = browser as any;
  const attachedVisibility: boolean[] = [];
  owner.win = { isDestroyed: () => false, getContentBounds: () => ({width:800,height:600}), contentView: { addChildView: (view: any) => attachedVisibility.push(view.visible), removeChildView: () => {} } };
  owner.bounds = { x: 100, y: 100, width: 500, height: 400 };
  // Electron session policy is covered separately; retain real open/adopt/wire/layout/state here.
  owner.secureSession = () => {};
  owner.ses = native.session;
  const states: any[] = []; browser.onState(state => states.push(state));
  return { browser, backend: new EmbeddedBackend(browser), attachedVisibility, states };
}
beforeEach(() => { native.views.length = 0; });
describe("background native tabs", () => {
  it("opens research without switching, navigating or hiding the user's active page", async () => {
    const f = fixture(); const user = await f.backend.openTab("https://user.example/");
    const research = await f.backend.openTab("https://research.example/", { background: true });
    expect(f.browser.state.activeId).toBe(user); expect(research).not.toBe(user);
    expect(native.views[0].loads).toEqual(["https://user.example/"]); expect(native.views[0].visible).toBe(true);
    expect(native.views[1].loads).toEqual(["https://research.example/"]); expect(native.views[1].visible).toBe(false);
    expect(f.attachedVisibility).toEqual([true, false]);
    expect(f.states.at(-1).tabs).toHaveLength(2); expect(f.states.at(-1).activeId).toBe(user);
  });
  it("does not choose or show a background-only page when no tab is active", async () => {
    const f = fixture(); await f.backend.openTab("https://research.example/", { background: true });
    expect(f.browser.state.activeId).toBeNull(); expect(native.views[0].visible).toBe(false);
    expect(f.attachedVisibility).toEqual([false]); expect(f.states.at(-1).activeId).toBeNull();
  });
  it("preserves foreground defaults and explicit user-requested foreground opens", async () => {
    const f = fixture(); await f.backend.openTab("https://research.example/", { background: true });
    const user = await f.backend.openTab("https://user.example/");
    expect(f.browser.state.activeId).toBe(user); expect(native.views[1].visible).toBe(true);
    const requested = await f.backend.openTab("https://requested.example/", { background: false });
    expect(f.browser.state.activeId).toBe(requested); expect(native.views[2].visible).toBe(true);
  });
  it("keeps popups from a background opener hidden, then permits foreground sign-in after user takeover", async () => {
    const f = fixture(); const user = await f.backend.openTab("https://user.example/");
    const research = await f.backend.openTab("https://research.example/", { background: true });
    const opener = native.views[1];
    opener.popup({ url: "https://signin.example/" }).createWindow({ webPreferences: {} });
    expect(f.browser.state.activeId).toBe(user); expect(native.views[2].visible).toBe(false); expect(f.attachedVisibility[2]).toBe(false);
    await f.backend.activateTab(research);
    opener.popup({ url: "https://signin.example/next" }).createWindow({ webPreferences: {} });
    expect(f.browser.state.activeId).toBe(String(native.views[3].webContents.id)); expect(native.views[3].visible).toBe(true);
  });
  it.each(["close", "destroy"] as const)("does not reveal hidden research when the active user tab is removed by %s", async mode => {
    const f = fixture(); const user = await f.backend.openTab("https://user.example/");
    const research = await f.backend.openTab("https://research.example/", { background: true });
    if (mode === "close") await f.backend.closeTab(user);
    else native.views[0].webContents.close();
    expect(f.browser.state.activeId).toBeNull();
    expect(f.browser.state.tabs.map(tab => tab.id)).toEqual([research]);
    expect(native.views[1].visible).toBe(false);
    expect(f.states.at(-1).activeId).toBeNull();
  });
  it.each(["close", "destroy"] as const)("allows explicitly selected research as a foreground successor after %s", async mode => {
    const f = fixture(); const user = await f.backend.openTab("https://user.example/");
    const research = await f.backend.openTab("https://research.example/", { background: true });
    await f.backend.activateTab(research); await f.backend.activateTab(user);
    if (mode === "close") await f.backend.closeTab(user);
    else native.views[0].webContents.close();
    expect(f.browser.state.activeId).toBe(research); expect(native.views[1].visible).toBe(true);
  });
  it.each(["close", "destroy"] as const)("selects a foreground successor beyond an intervening background tab after %s", async mode => {
    const f = fixture(); const first = await f.backend.openTab("https://user.example/");
    await f.backend.openTab("https://research.example/", { background: true });
    const next = await f.backend.openTab("https://user.example/next");
    await f.backend.activateTab(first);
    if (mode === "close") await f.backend.closeTab(first);
    else native.views[0].webContents.close();
    expect(f.browser.state.activeId).toBe(next); expect(native.views[1].visible).toBe(false); expect(native.views[2].visible).toBe(true);
  });
  it.each(["close", "destroy"] as const)("preserves the user's selection when an inactive tab is removed by %s", async mode => {
    const f = fixture(); const user = await f.backend.openTab("https://user.example/");
    const research = await f.backend.openTab("https://research.example/", { background: true });
    if (mode === "close") await f.backend.closeTab(research);
    else native.views[1].webContents.close();
    expect(f.browser.state.activeId).toBe(user); expect(native.views[0].visible).toBe(true);
    expect(native.views[0].loads).toEqual(["https://user.example/"]);
  });

});

describe('hidden-child strict input attestation', () => {
  it('issues stable positive target-specific epochs only for unselected hidden research', async () => {
    const f=fixture();const user=await f.backend.openTab('https://user.example/');
    const one=await f.backend.openTab('https://research.example/',{background:true});
    const two=await f.backend.openTab('https://other.example/',{background:true});
    expect((await f.backend.strictTarget(user)).backgroundInputEpoch).toBeUndefined();
    const a=await f.backend.strictTarget(one),b=await f.backend.strictTarget(two);
    expect(a).toMatchObject({kind:'owned-web-content',protected:false,hostPid:process.pid});
    expect(Number.isSafeInteger(a.backgroundInputEpoch)).toBe(true);expect(a.backgroundInputEpoch).toBeGreaterThan(0);
    expect(b.backgroundInputEpoch).not.toBe(a.backgroundInputEpoch);
    expect((await f.backend.strictTarget(one)).backgroundInputEpoch).toBe(a.backgroundInputEpoch);
    expect(f.browser.state.activeId).toBe(user);expect(native.views[1].visible).toBe(false);
    expect(a).not.toHaveProperty('headless');
  });
  it('never attests the selected child even when parked or layout-hidden', async () => {
    const f=fixture();const id=await f.backend.openTab('https://user.example/');
    f.browser.setBounds(null);expect((await f.backend.strictTarget(id)).backgroundInputEpoch).toBeUndefined();
    f.browser.beginLayout();expect((await f.backend.strictTarget(id)).backgroundInputEpoch).toBeUndefined();
  });
  it('refuses a research child whose native visibility is true',async()=>{
    const f=fixture();const id=await f.backend.openTab('https://research.example/',{background:true});
    native.views[0].visible=true;expect((await f.backend.strictTarget(id)).backgroundInputEpoch).toBeUndefined();
    native.views[0].visible=false;native.views[0].getVisible=undefined;
    expect((await f.backend.strictTarget(id)).backgroundInputEpoch).toBeUndefined();
  });
  it('revokes upon activation and never reuses the token after switching back',async()=>{
    const f=fixture();const user=await f.backend.openTab('https://user.example/');
    const id=await f.backend.openTab('https://research.example/',{background:true});
    const token=(await f.backend.strictTarget(id)).backgroundInputEpoch;expect(token).toBeGreaterThan(0);
    await f.backend.activateTab(id);expect((await f.backend.strictTarget(id)).backgroundInputEpoch).toBeUndefined();
    await f.backend.activateTab(user);expect((await f.backend.strictTarget(id)).backgroundInputEpoch).toBeUndefined();
  });
  it('revokes during a layout fence and mints a different epoch after its commit',async()=>{
    const f=fixture();const id=await f.backend.openTab('https://research.example/',{background:true});
    const before=(await f.backend.strictTarget(id)).backgroundInputEpoch;expect(before).toBeGreaterThan(0);
    const epoch=f.browser.beginLayout();expect((await f.backend.strictTarget(id)).backgroundInputEpoch).toBeUndefined();
    expect(f.browser.commitLayout(epoch,{x:0,y:0,width:400,height:300})).toBe(true);
    expect((await f.backend.strictTarget(id)).backgroundInputEpoch).toBeGreaterThan(before!);
  });
  it('revokes for cover and split drag, with fresh tokens after release',async()=>{
    const f=fixture();const id=await f.backend.openTab('https://research.example/',{background:true});
    const first=(await f.backend.strictTarget(id)).backgroundInputEpoch;expect(first).toBeGreaterThan(0);
    f.browser.setCovered(true);expect((await f.backend.strictTarget(id)).backgroundInputEpoch).toBeUndefined();
    f.browser.setCovered(false);const second=(await f.backend.strictTarget(id)).backgroundInputEpoch;expect(second).toBeGreaterThan(first!);
    f.browser.setSplitDragging(true);expect((await f.backend.strictTarget(id)).backgroundInputEpoch).toBeUndefined();
    f.browser.setSplitDragging(false);expect((await f.backend.strictTarget(id)).backgroundInputEpoch).toBeUndefined();
    const epoch=(f.browser as any).layoutEpoch;f.browser.commitLayout(epoch,null);
    expect((await f.backend.strictTarget(id)).backgroundInputEpoch).toBeGreaterThan(second!);
  });
  it('revokes on ownership promotion and target closure',async()=>{
    const f=fixture();const id=await f.backend.openTab('https://research.example/',{background:true});
    expect((await f.backend.strictTarget(id)).backgroundInputEpoch).toBeGreaterThan(0);
    f.backend.setUserOwned(id);expect((await f.backend.strictTarget(id)).backgroundInputEpoch).toBeUndefined();
    await f.backend.closeTab(id);await expect(f.backend.strictTarget(id)).rejects.toThrow();
  });
  it('does not attest an unselected user-owned tab or a forged control-plane target',async()=>{
    const f=fixture();const first=await f.backend.openTab('https://first.example/');await f.backend.openTab('https://second.example/');
    expect((await f.backend.strictTarget(first)).backgroundInputEpoch).toBeUndefined();
    await expect(f.backend.strictTarget('host-control-plane')).rejects.toThrow();
  });
});

it('revokes on release and debugger ownership loss without changing the user selection',async()=>{
  const f=fixture();const user=await f.backend.openTab('https://user.example/');
  const id=await f.backend.openTab('https://research.example/',{background:true});
  const first=(await f.backend.strictTarget(id)).backgroundInputEpoch;expect(first).toBeGreaterThan(0);
  f.browser.release();const second=(await f.backend.strictTarget(id)).backgroundInputEpoch;
  expect(second).toBeGreaterThan(first!);
  (f.browser as any).tabs.find((t:any)=>t.id===id).session={};
  native.views[1].webContents.debugger.emit('detach');
  expect((await f.backend.strictTarget(id)).backgroundInputEpoch).toBeGreaterThan(second!);
  expect(f.browser.state.activeId).toBe(user);expect(native.views[1].visible).toBe(false);
});
