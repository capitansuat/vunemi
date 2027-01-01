import { quickCommand, quickSites, type BrowserAction, type QuickBrowser, type Site, type ToolDef } from "@vunemi/agent-core";
import { prepareChrome, type ScriptRunner } from "@vunemi/apps";
import { checkNavigation, type TrustedSites } from "@vunemi/browser";

type BrowserId = number | string;
type Pin = { window: BrowserId; tab: BrowserId; count: number; url: string };

// Chrome's scripting dictionary declares both IDs as text. Keep the original
// representation so subsequent JXA checks still use strict equality.
function validId(browser: QuickBrowser, id: unknown): id is BrowserId {
  if (typeof id === "number") return Number.isSafeInteger(id);
  return browser === "Google Chrome" && typeof id === "string" && /^[0-9]{1,20}$/.test(id);
}
type Target = { browser: QuickBrowser; session: string; expires: number; pin?: Pin };
const ttl = 120_000;

// The first navigation after an app launch gets a fresh window. Later commands
// cannot target a different window, tab, or URL even if the user switched during approval.
export const STEP = `
function run(argv) {
  var a = JSON.parse(argv[0]);
  var chrome = a.app === "Google Chrome";
  var app = Application(chrome ? "com.google.Chrome" : "com.apple.Safari");
  if (!app.running()) throw Error("Browser closed");
  function state(w) {
    if (chrome && w.mode() !== "normal") throw Error("Private window");
    var t = chrome ? w.activeTab() : w.currentTab();
    return {window:w.id(),tab:chrome?t.id():t.index(),count:w.tabs.length,url:String(t.url())};
  }
  if (!a.pin) {
    if (!a.url && a.action==="new") a.url="about:blank";
    if (!a.url) throw Error("Open a site first");
    if (chrome) {
      var created = app.Window({mode:"normal"}).make();
      if (created.mode() !== "normal") throw Error("Private window");
      created.activeTab.url = a.url;
    } else app.documents.push(app.Document({url:a.url}));
    app.activate();
  } else {
    var w = app.windows[0], s = state(w);
    if (s.window !== a.pin.window || s.tab !== a.pin.tab || s.url !== a.pin.url || s.count !== a.pin.count)
      throw Error("Browser target changed");
    if (a.action === "new" || a.url) {
      w.tabs.push(app.Tab({url:a.url || "about:blank"}));
      if (chrome) w.activeTabIndex = w.tabs.length;
      else w.currentTab = w.tabs[w.tabs.length-1];
      if (w.tabs.length !== s.count+1) throw Error("New tab not verified");
    } else if (a.action === "previous" || a.action === "next") {
      var at = chrome ? w.activeTabIndex() : w.currentTab.index();
      var index = at + (a.action === "next" ? 1 : -1);
      if (index < 1 || index > s.count) throw Error("No adjacent tab");
      if (chrome) w.activeTabIndex = index;
      else w.currentTab = w.tabs[index-1];
      if ((chrome ? w.activeTabIndex() : w.currentTab.index()) !== index) throw Error("Tab not verified");
    } else if (["up","down","zoom","reset"].indexOf(a.action)>=0) {
      if (!/^https?:/.test(s.url)) throw Error("Unsupported page");
      var script = a.action==="up" || a.action==="down"
        ? "(function(){var y=window.scrollY;window.scrollBy(0,"+(a.action==="up"?"-500":"500")+");return window.scrollY!==y})()"
        : "(function(){document.documentElement.style.zoom='"+(a.action==="zoom"?"125%":"100%")+"';return true})()";
      var changed = chrome ? w.activeTab.execute({javascript:script}) : app.doJavaScript(script,{in:w.currentTab()});
      if (!changed) throw Error("Page change not verified");
    } else throw Error("Unsupported command");
    app.activate();
  }
  return JSON.stringify(state(app.windows[0]));
}`;

export class QuickBrowserChain {
  private target?: Target;
  constructor(private session: () => string, private now = () => performance.now(),
    private internal?:()=>{key:string; perform:(action:BrowserAction)=>Promise<string>}|undefined) {}
  private stale = false;
  clear() { this.target = undefined; this.stale = false; }
  remember(browser: QuickBrowser, pin?: Pin) {
    this.stale = false;
    this.target = {browser, session:this.session(), expires:this.now()+ttl, pin};
  }
  current() {
    if (this.target && (this.session() !== this.target.session || this.now() >= this.target.expires)) { this.clear(); this.stale = true; }
    return this.target;
  }

  // Only a successful, explicitly named navigation may establish a browser target.
  navigation(browser:QuickBrowser, value:unknown) {
    this.clear();
    this.stale = true;
    const p=value as Partial<Pin>|null;
    if (p && validId(browser, p.window) && validId(browser, p.tab) &&
        typeof p.count === "number" && Number.isSafeInteger(p.count) && p.count > 0 &&
        typeof p.url === "string" && p.url.length > 0) {
      this.remember(browser, {window:p.window, tab:p.tab, count:p.count, url:p.url});
      return true;
    }
    return false;
  }
  tool(run: ScriptRunner, trusted?: () => TrustedSites): ToolDef {
    const pending = new Map<string,{session:string;target?:Target; internalKey?:string; action:string;until:number}>();
    return {
      name:"browser_step", description:"One explicit follow-up in the same browser window.",
      parameters:{type:"object",properties:{action:{type:"string"}},required:["action"]},
      actionClass:"write-local", alwaysAsk:true, takesForeground:true,
      check:(args,ctx)=>{
        const q=quickCommand(ctx?.userGoal ?? "");
        if (!ctx || !q || (q.kind!=="page" && q.kind!=="switch")) return "No matching browser command.";
        const action=q.kind==="switch"?q.app:q.action;
        if(action!==args.action)return "Command changed.";
        const target=q.kind==="page"?this.current():undefined;
        if (q.kind==="page" && this.stale) return "Browser target changed.";
        const internalKey=q.kind==="page" && !target?this.internal?.()?.key:undefined;
        if(q.kind==="page" && !target && !internalKey)return "No active browser target.";
        if (target && !target.pin && !Object.hasOwn(quickSites,action) && action!=="new") return "Open a site first.";
        const previous=pending.get(ctx.runId);
        if(previous)return previous.session===this.session() && previous.target===target &&
          previous.action===action && previous.internalKey===internalKey && previous.until>this.now()?null:"Browser target changed.";
        if (pending.size>24) pending.clear();
        pending.set(ctx.runId,{session:this.session(),target,internalKey,action,until:this.now()+ttl});
        return null;
      },
      preview:async args=>["Safari","Google Chrome"].includes(String(args.action))?String(args.action):
        (this.current()?.browser??"Vunemi")+" · "+String(args.action),
      run:async(args,ctx)=>{
        const id=ctx.runId??"";
        const request=pending.get(id);
        pending.delete(id);
        if (!request || request.session!==this.session() || args.action!==request.action ||
            request.until<=this.now() || ctx.signal.aborted)throw Error("Browser target changed.");
        ctx.assertToolActive?.();
        if(request.action==="Safari" || request.action==="Google Chrome"){
          const app=request.action;
          this.clear();
          if (app === "Google Chrome") {
            await prepareChrome(run, ctx);
            if (request.session !== this.session() || request.until <= this.now()) throw Error("Browser target changed.");
          }
          const ok=await run('function run(argv){var a=JSON.parse(argv[0]);var b=Application(a.bundle);b.activate();return JSON.stringify(b.frontmost());}',
            {app,bundle:app==="Safari"?"com.apple.Safari":"com.google.Chrome"},{signal:ctx.signal});
          if (!ok || ctx.signal.aborted || request.session!==this.session()) throw Error("Browser switch not verified.");
          this.remember(app);
          return "✓ "+app;
        }
        const action=request.action as BrowserAction;
        const url=Object.hasOwn(quickSites,action) ? quickSites[action as Site] : undefined;
        if (url && checkNavigation(url,trusted?.())) throw Error("Site blocked.");
        const target=request.target;
        if(target!==this.current())throw Error("Browser target changed.");
        if(!target){
          const pane=this.internal?.();
          if(!pane || pane.key!==request.internalKey)throw Error("Selected tab changed.");
          return pane.perform(action);
        }
        this.clear();
        this.stale = true;
        const pin=await run(STEP,{app:target.browser,pin:target.pin,action,url},{signal:ctx.signal}) as Pin;
        if (!pin || (target.pin && target.pin.window!==pin.window) ||
            this.session()!==target.session || ctx.signal.aborted) throw Error("Target not verified.");
        this.navigation(target.browser,pin);
        if(!this.current())throw Error("Tab not verified.");
        return "✓ "+target.browser+" · "+action;
      }
    };
  }
}
