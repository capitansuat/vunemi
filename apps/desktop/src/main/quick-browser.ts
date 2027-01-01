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
  // Safari can expose a freshly created about:blank as a missing URL.
  // Never treat a missing address as a web page or infer success for navigation.
  function address(raw) {
    if (!chrome && (raw == null || raw === "")) return "about:blank";
    return String(raw);
  }
  function state(w) {
    if (chrome && w.mode() !== "normal") throw Error("Private window");
    var t = chrome ? w.activeTab() : w.currentTab();
    return {window:w.id(),tab:chrome?t.id():t.index(),count:w.tabs.length,url:address(t.url())};
  }
  // Safari supplies a position, not a stable tab id. A second matching
  // URL makes a reorder indistinguishable from the original selection.
  function unique(w, selected) {
    if (chrome || selected.count===1) return;
    var urls=w.tabs.url(), matches=0;
    if (urls.length!==selected.count) throw Error("Browser target changed");
    for (var i=0;i<urls.length;i++) if (address(urls[i])===selected.url) matches++;
    if (matches!==1) throw Error("Ambiguous Safari tab");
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
    unique(w,s);
    if (a.action === "new" || a.url) {
      w.tabs.push(app.Tab({url:a.url || "about:blank"}));
      if (w.tabs.length !== s.count+1) throw Error("New tab not verified");
      if (chrome) w.activeTabIndex = w.tabs.length;
      else {
        var added = w.tabs[s.count];
        if (added.index() !== s.count+1) throw Error("New tab not verified");
        w.currentTab = added;
      }
    } else if (a.action === "previous" || a.action === "next") {
      var at = chrome ? w.activeTabIndex() : w.currentTab.index();
      var index = at + (a.action === "next" ? 1 : -1);
      if (index < 1 || index > s.count) throw Error("No adjacent tab");
      var destination=w.tabs[index-1];
      var destId=chrome?destination.id():destination.index(), destUrl=address(destination.url());
      unique(w,{count:s.count,url:destUrl});
      if (chrome) w.activeTabIndex = index;
      else w.currentTab = w.tabs[index-1];
      if ((chrome ? w.activeTabIndex() : w.currentTab.index()) !== index) throw Error("Tab not verified");
    } else if (["up","down","zoom","reset"].indexOf(a.action)>=0) {
      if (!/^https?:/.test(s.url)) throw Error("Unsupported page");
      var page=chrome?w.activeTab():w.currentTab();
      var factor=a.action==="zoom"?"1.25":"1";
      var script = a.action==="up" || a.action==="down"
        ? "(function(){var y=window.scrollY;window.scrollBy({top:"+(a.action==="up"?"-500":"500")+",behavior:'instant'});return window.scrollY"+(a.action==="up"?"<":">")+"y})()"
        : "(function(){var root=document.documentElement;root.style.zoom='"+factor+"';return Math.abs(parseFloat(getComputedStyle(root).zoom)-"+factor+")<0.001})()";
      var changed = chrome ? page.execute({javascript:script}) : app.doJavaScript(script,{in:page});
      if (changed!==true) throw Error("Page change not verified");
    } else throw Error("Unsupported command");
    // A follow-up must not steal focus from the user.
  }
  var result=state(app.windows[0]);
  if (a.pin && result.window!==a.pin.window) throw Error("Browser target changed");
  if (a.action==="new" || a.url) {
    if (!chrome && a.pin && result.tab!==s.count+1) throw Error("New tab not verified");
    if (result.url!==(a.url || "about:blank") || (a.pin && (result.count!==s.count+1 || result.tab===s.tab)))
      throw Error("New tab not verified");
  } else if (result.count!==s.count || result.tab!==(destId===undefined?s.tab:destId) ||
             result.url!==(destUrl===undefined?s.url:destUrl)) throw Error("Browser target changed");
  return JSON.stringify(result);
}`;

export class QuickBrowserChain {
  private target?: Target;
  constructor(private session: () => string, private now = () => performance.now(),
    private internal?:()=>{key:string; perform:(action:BrowserAction)=>Promise<string>}|undefined) {}
  private stale = false;
  private executing = false;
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
        if (this.executing) throw Error("Browser command already running.");
        this.executing = true;
        try {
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
            const result=await pane.perform(action);
            ctx.signal.throwIfAborted();
            ctx.assertToolActive?.();
            if (request.session!==this.session()) throw Error("Browser target changed.");
            return result;
          }
          this.clear();
          this.stale = true;
          const pin=await run(STEP,{app:target.browser,pin:target.pin,action,url},{signal:ctx.signal}) as Pin;
          if (!pin || (target.pin && target.pin.window!==pin.window) ||
              this.session()!==target.session || ctx.signal.aborted) throw Error("Target not verified.");
          ctx.assertToolActive?.();
          const before=target.pin;
          if (url || action==="new") {
            if (pin.url!==(url ?? "about:blank") || (before && (pin.count!==before.count+1 || pin.tab===before.tab)))
              throw Error("New tab not verified.");
          } else if (!before || pin.count!==before.count ||
            (action==="previous" || action==="next" ? pin.tab===before.tab : pin.tab!==before.tab || pin.url!==before.url))
            throw Error("Browser target changed.");
          this.navigation(target.browser,pin);
          if(!this.current())throw Error("Tab not verified.");
          return "✓ "+target.browser+" · "+action;
        } finally { this.executing = false; }
      }
    };
  }
}
