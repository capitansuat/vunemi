/**
 * The agent's view of the browser: short tab numbers instead of 32-char
 * target ids, a "current tab", and — after every action — a verdict on what
 * actually happened, so the model notices a click that did nothing without
 * spending a step (or a screenshot) to check.
 */

import { boundedNavigation, ResearchTimeout } from "./research-navigation.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import {outcomeFingerprint,type ToolContext} from '@vunemi/agent-core';
import { BoundActions, type BoundOptions, type BoundAction } from "./bound-actions.js";
import { checkNavigation, safeHost } from "./url-policy.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { find, outline } from "@vunemi/perception";
import type { BrowserBackend, TabInfo } from "./backend.js";
import { detectChallenge } from "./challenge.js";
import { WHOLE_PAGE_MARK } from "./main-content.js";
import { elementKind, PageActionError, PageDriver, type ElementKind, type OwnerField, type PointerEvent } from "./page.js";
import type { TrustedSites } from "./url-policy.js";

export interface TabView {
  id: number;
  url: string;
  title: string;
  current: boolean;
}

interface Snapshot {
  url: string;
  refs: Set<number>;
  /** ref → its outline line, for approval previews. */
  lines: Map<number, string>;
  /** ref → what acting on it amounts to, read from the page when the outline was made. */
  kinds: Map<number, ElementKind>;
}

const DESCRIBE_BUDGET = 16_000; // ≈4K tokens
const VERDICT_LINES = 30;
type RecordOutcome=NonNullable<ToolContext['recordOutcomeEvidence']>;

/** The tab an action opened, if it opened one: the newest that was not there before. */
export function openedTab(before: readonly TabInfo[], after: readonly TabInfo[]): string | null {
  const known = new Set(before.map((t) => t.targetId));
  return after.filter((t) => !known.has(t.targetId)).at(-1)?.targetId ?? null;
}

export class BrowserController {
  private readonly bound: BoundActions;
  private backend: BrowserBackend | null = null;
  private starting: Promise<BrowserBackend> | null = null;
  private readonly shortIds = new Map<string, number>();
  private nextShort = 1;
  private userCurrent: string | null = null;
  private siteAccess: (url: string) => boolean = () => true;

  setSiteAccess(policy: (url: string) => boolean): void { this.siteAccess = policy; }

  private assertSiteAccess(url: string): void {
    if (!this.siteAccess(url)) throw new PageActionError("Agent access to this site is blocked by the user's site settings.");
  }
  private readonly settledRuns = new Set<string>();
  private readonly runTargets = new Map<string, { target: string | null; presented: boolean }>();
  private get current(): string | null {
    const runId = this.run.getStore();
    return runId ? this.runTargets.get(runId)?.target ?? null : this.userCurrent;
  }
  private set current(target: string | null) {
    const runId = this.run.getStore();
    if (runId) this.runTargets.set(runId, { target, presented: false });
    else this.userCurrent = target;
  }
  private readonly drivers = new Map<string, Promise<PageDriver>>();
  private readonly snapshots = new Map<string, Snapshot>();
  /** Bot check seen on the current page by the last goto/act, if any. */
  private seenChallenge: string | null = null;
  /** The field page_type last typed into, while nothing else has been done since. */
  private focused: { target: string; ref: number } | null = null;

  private pointerListener: ((target: string, p: PointerEvent) => Promise<void> | void) | null = null;

  /** The run a page tool is working for, while it runs (see asRun). */
  private readonly run = new AsyncLocalStorage<string>();
  /**
   * Tabs runs opened, and the runs still using each. Closed when the last of
   * them settles; a tab the user opened or picked is never in here.
   */
  private readonly runTabs = new Map<string, Set<string>>();

  /**
   * `trusted` is the user's list of private-network sites the browser may
   * open; see url-policy.
   */
  constructor(
    private readonly connect: () => Promise<BrowserBackend>,
    readonly trusted: () => TrustedSites = () => new Set(),
    options: BoundOptions = {},
  ) { this.bound=new BoundActions(options,tab=>this.strictAdapter(tab)); }

  async observeBound(runId:string,tab?:number){return this.bound.observe(runId,tab);}
  async coverBound(args:BoundAction,runId:string){return this.bound.cover(args,runId);}
  previewBound(args:BoundAction){return this.bound.preview(args);}
  async checkBound(args:BoundAction,runId:string){return this.bound.check(args,runId);}
  async actBound(args:BoundAction,ctx:{runId:string;signal:AbortSignal;assertToolActive?:()=>void}){return this.bound.act(args,ctx);}
  /**
   * The run is over (done, stopped or failed): the tabs it opened to read
   * close, unless the user picked one or another run still works in it.
   * What it read stays where it was kept (the conversation's findings).
   */
  async releaseRun(runId: string) {
    this.settledRuns.add(runId);
    await this.bound.releaseRun(runId);
    this.runTargets.delete(runId);
    const done: { target: string; owners: Set<string> }[] = [];
    for (const [target, owners] of this.runTabs) {
      owners.delete(runId);
      if (owners.size === 0) done.push({ target, owners });
    }
    const backend = this.backend;
    if (!done.length || !backend?.connected) return;
    const open = new Set((await backend.listTabs()).map(tab => tab.targetId));
    for (const { target, owners } of done) {
      // A user follow or a new owner while enumeration was pending wins.
      if (this.runTabs.get(target) !== owners || owners.size !== 0) continue;
      this.runTabs.delete(target);
      if (!open.has(target)) { this.forget(target); continue; }
      try { await backend.closeTab(target); } catch { /* Gone with its page. */ }
      this.forget(target);
      if (this.userCurrent === target) this.userCurrent = null;
    }
  }

  asRun<T>(runId: string, work: () => Promise<T>): Promise<T> {
    if (this.settledRuns.has(runId)) return Promise.reject(new PageActionError("This browser run has settled; open a page in a new run."));
    if (!this.runTargets.has(runId) && this.userCurrent) {
      this.runTargets.set(runId, { target: this.userCurrent, presented: true });
    }
    return this.run.run(runId, work);
  }
  /** Approval metadata must see the same run-local target as tool execution. */
  asRunMetadata<T>(runId: string, work: () => T): T {
    if (this.settledRuns.has(runId)) throw new PageActionError("This browser run has settled; open a page in a new run.");
    if (!this.runTargets.has(runId) && this.userCurrent) {
      this.runTargets.set(runId, { target: this.userCurrent, presented: true });
    }
    return this.run.run(runId, work);
  }

  async boundScreenshot(bindingId:string,runId:string,dir:string){
    const image=await this.bound.screenshot(bindingId,runId);mkdirSync(dir,{recursive:true});const extension=image.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?"png":"jpg";const path=join(dir,`bound-${randomUUID()}.${extension}`);writeFileSync(path,image,{mode:0o600});return path;
  }
  private async strictAdapter(tab?:number){
    if(this.seenChallenge)throw new PageActionError("A browser challenge requires user takeover; strict input is unavailable.");
    const backend=await this.ensure();const target=tab===undefined?this.current:await this.resolveTab(tab);
    if(!target)throw new PageActionError("Select an existing browser tab before observing a bound target.");
    const ownership=await backend.strictTarget?.(target);if(!ownership||ownership.protected!==false)throw new PageActionError("This browser target lacks host ownership attestation.");
    let liveDriver: PageDriver | undefined;
    const assertOwned=async()=>{
      if(this.backend!==backend||!backend.connected||this.current!==target||!(await backend.listTabs()).some(t=>t.targetId===target))throw new PageActionError("The bound browser target changed or closed.");
      const current=await backend.strictTarget?.(target);if(!current||current.ownerId!==ownership.ownerId||current.kind!==ownership.kind||current.hostPid!==ownership.hostPid||current.headless!==ownership.headless||current.backgroundInputEpoch!==ownership.backgroundInputEpoch||current.protected!==false)throw new PageActionError("The browser target ownership changed.");
      const reason=backend.blockReason?.(target);if(reason)throw new PageActionError(reason);
      if(liveDriver)this.assertSiteAccess((await liveDriver.location()).url);
      else { const tab=(await backend.listTabs()).find(tab=>tab.targetId===target);if(tab)this.assertSiteAccess(tab.url); }
    };
    await assertOwned();let pending=this.drivers.get(target);
    if(!pending){pending=backend.attach(target).then(s=>PageDriver.attach(s));this.drivers.set(target,pending);pending.catch(()=>this.drivers.delete(target));}
    const driver=await pending;liveDriver=driver;this.assertSiteAccess((await driver.location()).url);if(backend.capture)driver.strictCapture=()=>backend.capture!(target);if(backend.captureRegion)driver.strictRegionCapture=region=>backend.captureRegion!(target,region);const state=await driver.strictState();this.assertSiteAccess(state.url);const refusal=await checkNavigation(state.url,this.trusted());if(refusal)throw new PageActionError(refusal);
    if(detectChallenge(state.url,await driver.axNodes()))throw new PageActionError("A browser challenge requires user takeover.");
    return {targetId:target,ownerId:ownership.ownerId,kind:ownership.kind,hostPid:ownership.hostPid,headless:ownership.headless,backgroundInputEpoch:ownership.backgroundInputEpoch,driver,assertNavigationAllowed:async(url:string)=>{await assertOwned();this.assertSiteAccess(url);const refusal=checkNavigation(url,this.trusted());if(refusal)throw new PageActionError(refusal);},assertOwned:async()=>{await assertOwned();const now=await driver.strictState();this.assertSiteAccess(now.url);const refused=await checkNavigation(now.url,this.trusted());if(refused)throw new PageActionError(refused);if(detectChallenge(now.url,await driver.axNodes()))throw new PageActionError("A browser challenge requires user takeover.");}};
  }

  /** Lets a UI draw the agent's cursor; see PageDriver.pointer. */
  onPointer(listener: (target: string, p: PointerEvent) => Promise<void> | void): void {
    this.pointerListener = listener;
  }

  get kind(): BrowserBackend["kind"] | null {
    return this.backend?.kind ?? null;
  }

  // -- tabs ----------------------------------------------------------------

  async tabs(): Promise<TabView[]> {
    const b = await this.ensure();
    const list = await b.listTabs();
    for (const t of list) if (!this.shortIds.has(t.targetId)) this.shortIds.set(t.targetId, this.nextShort++);
    for (const id of [...this.shortIds.keys()]) {
      if (!list.some((t) => t.targetId === id)) this.forget(id);
    }
    if (this.current && !this.shortIds.has(this.current)) this.current = null;
    if (!this.run.getStore()) this.current ??= list[0]?.targetId ?? null;
    return list.map((t) => ({
      id: this.shortIds.get(t.targetId)!,
      url: t.url,
      title: t.title,
      current: t.targetId === this.current,
    }));
  }

  /**
   * The user brought a tab forward in Vunemi's browser: opened an offer from
   * a card, say, or picked a tab. The page tools work there next, rather
   * than in the tab the last task left behind, which made the agent open
   * the user's page a second time.
   */
  follow(targetId: string): void {
    // The user wants this page: it stays when the run that opened it ends.
    this.backend?.setUserOwned?.(targetId);
    this.runTabs.delete(targetId);
    if (!this.shortIds.has(targetId)) this.shortIds.set(targetId, this.nextShort++);
    this.userCurrent = targetId;
  }

  /** Present the exact successfully navigated destination, not the tab the user
   * may have selected while navigation was in flight. Ownership transfers only
   * after the final tool guards and native activation have succeeded. */
  async present(target: string, runId: string, assertAllowed: (url: string) => void): Promise<boolean> {
    if (this.run.getStore() !== runId) throw new PageActionError("A matching run owner is required to present a page.");
    const owners = this.runTabs.get(target);
    const backend = this.backend;
    const pending = this.drivers.get(target);
    if (!owners?.has(runId) || !backend?.connected || !pending) return false;
    const driver = await pending;
    const loc = await driver.location();
    const blocked = checkNavigation(loc.url, this.trusted()) ?? backend.blockReason?.(target);
    if (blocked) throw new PageActionError(blocked);
    this.assertSiteAccess(loc.url);
    assertAllowed(loc.url);
    if (detectChallenge(loc.url, await driver.axNodes())) return false;
    if (this.runTabs.get(target) !== owners || !owners.has(runId) || !(await backend.listTabs()).some(t => t.targetId === target)) return false;
    await backend.activateTab(target);
    const after = await driver.location();
    assertAllowed(after.url);
    if (after.url !== loc.url || this.backend !== backend || this.runTabs.get(target) !== owners || !owners.has(runId)) return false;
    this.assertSiteAccess(after.url);
    backend.setUserOwned?.(target);
    this.runTabs.delete(target);
    this.runTargets.set(runId, { target, presented: true });
    this.userCurrent = target;
    return true;
  }

  /** A challenge must be visible before asking the user to handle it. This
   * exposes the run's exact page without transferring cleanup ownership. */
  async revealForHandoff(assertAllowed: (url: string) => void): Promise<void> {
    const { driver, target } = await this.page();
    const backend = await this.ensure();
    const location = await driver.location();
    const blocked = checkNavigation(location.url, this.trusted()) ?? backend.blockReason?.(target);
    if (blocked) throw new PageActionError(blocked);
    assertAllowed(location.url);
    await backend.activateTab(target);
  }

  private take(targetId: string): void {
    if (!this.shortIds.has(targetId)) this.shortIds.set(targetId, this.nextShort++);
    this.current = targetId;
  }

  /** A tab opened for the run at work, if one is: it closes when the run settles. */
  private opened(target: string): void {
    const runId = this.run.getStore();
    if (runId) this.runTabs.set(target, new Set([runId]));
  }

  async focus(tab: number): Promise<TabView> {
    const target = await this.resolveTab(tab);
    await (await this.ensure()).activateTab(target);
    const runId = this.run.getStore();
    if (runId) this.runTabs.get(target)?.add(runId);
    this.current = target;
    if (runId && !this.runTabs.has(target)) this.runTargets.set(runId, { target, presented: true });
    return (await this.tabs()).find((t) => t.id === tab)!;
  }

  async closeTab(tab: number): Promise<void> {
    const target = await this.resolveTab(tab);
    await (await this.ensure()).closeTab(target);
    this.forget(target);
    if (this.current === target) this.current = null;
  }

  // -- navigation ----------------------------------------------------------

  async goto(url: string, newTab: boolean, capturedTarget?:(target:string)=>void, research?: Pick<ToolContext,"signal"|"assertToolActive">, retry = true): Promise<string> {
    this.assertSiteAccess(url);
    const refusal = checkNavigation(url, this.trusted());
    if (refusal) throw new PageActionError(refusal);
    this.focused = null;
    const b = await this.ensure();
    const runId = this.run.getStore();
    if (runId) {
      const open = new Set((await b.listTabs()).map(tab => tab.targetId));
      const own = !newTab ? [...this.runTabs].filter(([id, runs]) => open.has(id) && runs.has(runId)).map(([id]) => id) : [];
      const target = own.includes(this.current ?? '') ? this.current! : own.at(-1);
      if (target) this.current = target;
      else {
        const created = await b.openTab("about:blank", { background: true });
        this.opened(created);
        this.take(created);
      }
    } else if (newTab || (await this.tabs()).length === 0) {
      const target = await b.openTab("about:blank");
      this.opened(target);
      this.take(target);
    }
    const destination = this.current;
    const { driver, target } = await this.page(destination ?? undefined, true);
    capturedTarget?.(target);
    try {
      if (research && runId) {
        research.assertToolActive?.();
        await boundedNavigation(() => driver.navigate(url), research.signal);
      } else await driver.navigate(url);
    } catch (err) {
      if (err instanceof ResearchTimeout && research && runId && retry) {
        research.signal.throwIfAborted();
        research.assertToolActive?.();
        const owners = this.runTabs.get(target);
        if (!this.settledRuns.has(runId) && this.current === target &&
            owners?.size === 1 && owners.has(runId) &&
            (await b.listTabs()).some(t => t.targetId === target) &&
            this.runTabs.get(target) === owners && owners.size === 1 &&
            owners.has(runId) && this.current === target && !research.signal.aborted) {
          // Reapply site policy on one fresh tab. Normal run cleanup retains
          // any tab the user selected or another run adopted.
          return this.goto(url, true, capturedTarget, research, false);
        }
      }
      // The network guard refused it; say why rather than Chromium's error code.
      const why = err instanceof PageActionError && err.message.includes("ERR_BLOCKED_BY_CLIENT") ? b.blockReason?.(target) : null;
      throw why ? new PageActionError(why) : err;
    }
    await driver.settle();
    return this.landing(driver, target);
  }

  /** Navigation proof describes the exact destination; redirects/challenges remain observations. */
  async gotoWithOutcome(url:string,newTab:boolean,record:RecordOutcome,capturedTarget?:(target:string)=>void,research?:Pick<ToolContext,"signal"|"assertToolActive">):Promise<string>{
    let expectedTarget:string|undefined;
    const output=await this.goto(url,newTab,target=>{expectedTarget=target;capturedTarget?.(target);},research);
    if(!expectedTarget||this.seenChallenge)return output;
    try{
      const {driver,target}=await this.page();if(target!==expectedTarget)return output;
      const before=await driver.strictState(),location=await driver.location(),after=await driver.strictState();
      if(!this.outcomeIdentity(target,before,after)||new URL(url).href!==new URL(location.url).href||after.url!==location.url||typeof location.title!=='string')return output;
      const requestHash=await outcomeFingerprint({targetId:target,frameId:after.frameId,loaderId:after.loaderId,url:new URL(url).href,title:location.title});
      const observedHash=await outcomeFingerprint({targetId:target,frameId:after.frameId,loaderId:after.loaderId,url:new URL(location.url).href,title:location.title});
      if(!this.outcomeIdentity(target,after,await driver.strictState())||!await this.outcomeTargetExists(target))return output;
      record({version:1,domain:'browser',kind:'navigation',targetId:target,requestHash,observedHash,source:'controller-readback'});
    }catch{/* A delivered navigation without independent proof remains reviewable. */}
    return output;
  }

  /** Read a precise field after the action settles; never infer a submit/send outcome. */
  async actWithFieldOutcome(label:string,action:(driver:PageDriver)=>Promise<void>,expected:{ref:number;value:string;mode:'text'|'option'},record:RecordOutcome):Promise<string>{
    const initial=await this.page(),before=await initial.driver.strictState();
    const output=await this.act(label,action);
    if(this.seenChallenge)return output;
    try{
      const {driver,target}=await this.page();if(target!==initial.target||driver!==initial.driver)return output;
      const state=await driver.strictState();if(!this.outcomeIdentity(target,before,state))return output;
      if(await driver.ownerField(expected.ref))return output;
      const field=await driver.fieldOutcome(expected.ref),after=await driver.strictState();
      if(!field||!this.outcomeIdentity(target,state,after))return output;
      const actual=expected.mode==='option'&&field.label===expected.value?field.label:field.value;
      if(actual!==expected.value)return output;
      const identity={targetId:target,frameId:after.frameId,loaderId:after.loaderId,url:after.url,ref:expected.ref,mode:expected.mode};
      const requestHash=await outcomeFingerprint({...identity,value:expected.value}),observedHash=await outcomeFingerprint({...identity,value:actual});
      if(!this.outcomeIdentity(target,after,await driver.strictState())||!await this.outcomeTargetExists(target))return output;
      record({version:1,domain:'browser',kind:'field-value',targetId:target,requestHash,observedHash,source:'controller-readback'});
    }catch{/* No receipt is safer than treating a field/readback mismatch as proof. */}
    return output;
  }
  private outcomeIdentity(target:string,before:{frameId:string;loaderId:string;url:string},after:{frameId:string;loaderId:string;url:string}):boolean{
    return this.backend?.connected===true&&this.current===target&&!!before.frameId&&!!before.loaderId&&before.frameId===after.frameId&&before.loaderId===after.loaderId&&before.url===after.url;
  }
  private async outcomeTargetExists(target:string):Promise<boolean>{
    const backend=this.backend;
    return !!backend&&(await backend.listTabs()).some(tab=>tab.targetId===target)&&backend===this.backend&&backend.connected&&this.current===target;
  }

  async back(): Promise<string> {
    this.focused = null;
    const { driver, target } = await this.page();
    if (!(await driver.back())) return "There is no previous page in this tab's history.";
    await driver.settle();
    return this.landing(driver, target);
  }

  // -- reading -------------------------------------------------------------

  async describe(opts: { ref?: number; interactiveOnly?: boolean } = {}): Promise<string> {
    const { driver, target } = await this.page();
    const [loc, nodes] = await Promise.all([driver.location(), driver.axNodes()]);
    const prev = this.snapshots.get(target);
    const o = outline(nodes, {
      ...(opts.ref !== undefined && { rootRef: opts.ref }),
      ...(prev && prev.url === loc.url && { previousRefs: prev.refs }),
      interactiveOnly: opts.interactiveOnly ?? false,
      maxChars: DESCRIBE_BUDGET,
    });
    if (opts.ref !== undefined && o.text === "") {
      throw new PageActionError(`No element [${opts.ref}] on this page. Call page_describe without a ref to see the page.`);
    }
    // The baseline for "what changed" is always the whole page, whatever
    // slice was shown — otherwise hidden-from-view elements would later
    // count as "appeared".
    if (opts.ref === undefined && !opts.interactiveOnly) {
      await this.rememberPage(driver, target, loc.url, o.text, o.refs);
    } else {
      const full = outline(nodes, { maxChars: DESCRIBE_BUDGET });
      await this.rememberPage(driver, target, loc.url, full.text, full.refs);
    }
    return `${header(await this.tabNumber(target), loc)}\n${o.text || "(the page has no readable content yet)"}`;
  }

  async find(query: string): Promise<string> {
    const { driver, target } = await this.page();
    const hits = find(await driver.axNodes(), query);
    for (const line of hits) this.rememberLine(target, line);
    await this.learnKinds(driver, target, hits.flatMap((l) => {
      const m = l.match(/^\[(\d+)\]/);
      return m ? [Number(m[1])] : [];
    }));
    return hits.length === 0 ? `Nothing on this page matches "${query}".` : hits.join("\n");
  }

  /**
   * The page's main content as Markdown, then — after WHOLE_PAGE_MARK — its
   * whole visible text, which the model is not shown but can search when
   * the content left something out.
   */
  async read(maxChars: number, expectedResearchUrl?:string): Promise<string> {
    const { driver, target } = await this.page();
    // Background research targets are distinct from the user's presented tab.
    const checkSource=async()=>{
      const runId=this.run.getStore();
      if(!runId || !this.runTabs.get(target)?.has(runId) || this.current!==target ||
         (await driver.location()).url!==expectedResearchUrl)
        throw new PageActionError("The research tab changed before verification.");
    };
    if(expectedResearchUrl)await checkSource();
    const r = await driver.readContent(maxChars);
    if(expectedResearchUrl){
      await checkSource();
      if(r.url!==expectedResearchUrl)throw new PageActionError("The research source changed.");
    }
    const more = r.truncated > 0 ? `\n[… ${r.truncated} more characters not read.]` : "";
    const content = r.markdown || r.whole || "(no visible text)";
    return `${header(await this.tabNumber(target), r)}\n${content}\n[Read: ${r.reader}]${WHOLE_PAGE_MARK}${r.whole}${more}`;
  }

  /** The current tab's address and title, read from the page; null when no tab is open. */
  async where(): Promise<{ url: string; title: string } | null> {
    if (!this.current) return null;
    try {
      const { driver } = await this.page();
      return await driver.location();
    } catch {
      return null;
    }
  }

  /** Saves a picture of the current tab into `dir`; its path and where the tab was. */
  async screenshot(dir: string): Promise<{ path: string; url: string; title: string }>;
  async screenshot(dir: string, active: () => void): Promise<{ path: string; url: string; title: string } | { text: string }>;
  async screenshot(dir: string, active?: () => void) {
    const { driver, target } = await this.page();
    const loc = await driver.location();
    const backend = await this.ensure();
    let image: Buffer;
    try {
      image = await driver.screenshot(10_000, backend.capture ? () => backend.capture!(target) : undefined);
    } catch (error) {
      if (!active || !(error instanceof Error) || !/UnknownVizError|no frame/i.test(error.message)) throw error;
      const verify = async () => {
        active();
        if (this.current !== target || (await this.page()).driver !== driver ||
            detectChallenge(loc.url, await driver.axNodes()) || (await driver.location()).url !== loc.url ||
            this.current !== target) throw error;
        active();
      };
      await verify();
      const read = await driver.readContent(6000);
      await verify();
      if (read.url !== loc.url || !read.markdown.trim()) throw error;
      return { text: "Image unavailable. Same-page text only (page_read), no visual verification.\n" +
        header(await this.tabNumber(target), read) + "\n" + read.markdown.slice(0, 6000) };
    }
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `page-${Date.now()}.jpg`);
    writeFileSync(path, image, { mode: 0o600 });
    return { path, ...loc };
  }

  /** The outline line for a ref, as the model last saw it. For approval previews. */
  lineFor(ref: number): string | undefined {
    return this.current ? this.snapshots.get(this.current)?.lines.get(ref) : undefined;
  }

  /** Whether the element is a field only the user fills in (see PageDriver.ownerField); null when it is not, or is gone. */
  async ownerField(ref: number): Promise<OwnerField | null> {
    const { driver } = await this.page();
    return driver.ownerField(ref).catch(() => null);
  }

  // -- what a call on the page amounts to -----------------------------------

  /**
   * What acting on an element amounts to (see ElementKind), as read from the
   * page when the model last saw it there. Undefined for a ref that wasn't in
   * what it saw, or that couldn't be read: that counts as outbound.
   */
  kindFor(ref: number): ElementKind | undefined {
    return this.current ? this.snapshots.get(this.current)?.kinds.get(ref) : undefined;
  }

  /** The lower-case host of the current page as the model last saw it; null when there is none, or it isn't a web page. */
  host(): string | null {
    const url = this.current ? this.snapshots.get(this.current)?.url : undefined;
    return url === undefined ? null : safeHost(url);
  }

  /** The current page's host, asked of the page now. */
  async liveHost(): Promise<string | null> {
    const { driver } = await this.page();
    return safeHost((await driver.location()).url);
  }

  /** page_type typed into `ref`, so the focus is there; any other action forgets it. */
  noteFocus(ref: number | null): void {
    this.focused = ref === null || !this.current ? null : { target: this.current, ref };
  }

  /** The field just typed into, while the focus is known to be there. */
  focusedRef(): number | undefined {
    const f = this.focused;
    return f && f.target === this.current ? f.ref : undefined;
  }

  /** The kind of the field just typed into, while the focus is known to be there. */
  focusedKind(): ElementKind | undefined {
    const f = this.focused;
    return f && f.target === this.current ? this.kindFor(f.ref) : undefined;
  }

  /** The kind of whatever has the focus on the page now; undefined when that can't be told. */
  async focusedLiveKind(): Promise<ElementKind | undefined> {
    const { driver } = await this.page();
    const facts = await driver.focusedFacts().catch(() => null);
    return facts ? elementKind(facts) : undefined;
  }

  /**
   * Before a call that was judged by an element's kind: whether that still
   * holds on the page now. Null when it does (or nothing was judged by it);
   * otherwise why the call is refused. A link is also held to where page_goto
   * may go, since following it opens that page.
   */
  async recheckKind(ref: number): Promise<string | null> {
    const target = this.current;
    const snap = target ? this.snapshots.get(target) : undefined;
    const was = snap?.kinds.get(ref);
    if (!target || !snap || was === undefined) return null;
    const unsure = `Couldn't check element [${ref}] on the page. Nothing was done. Call page_describe and try again.`;
    try {
      const { driver, target: now } = await this.page();
      if (now !== target) return unsure;
      const loc = await driver.location();
      const before = safeHost(snap.url);
      const after = safeHost(loc.url);
      if (after !== before) {
        return `The page is now on ${after ?? loc.url.slice(0, 100)} (it was on ${before ?? "another page"} when it was read), so element [${ref}] may be something else. Nothing was done. Call page_describe for fresh refs.`;
      }
      const facts = (await driver.elementFacts([ref])).get(ref);
      // Gone: the action says so itself, and can do nothing.
      if (!facts) return null;
      const live = elementKind(facts);
      snap.kinds.set(ref, live);
      const looser = was === "link" || was === "search" ? live !== was : was !== "posts" && live === "posts";
      if (looser) return `Element [${ref}] has changed since the page was read. Nothing was done. Call page_describe to see it as it is now.`;
      if (live === "link" && facts.href) return checkNavigation(facts.href, this.trusted());
      return null;
    } catch {
      return unsure;
    }
  }

  /** Before Enter counts as a search: the focus is still in the search field typed into, and it is still one. */
  async recheckFocus(): Promise<string | null> {
    const f = this.focused;
    if (!f || f.target !== this.current) return null;
    const why = await this.recheckKind(f.ref);
    if (why) {
      this.focused = null;
      return why;
    }
    const { driver } = await this.page();
    if (this.kindFor(f.ref) === "search" && (await driver.hasFocus(f.ref))) return null;
    this.focused = null;
    return `The keyboard focus is no longer in the search field [${f.ref}] that was typed into, so Enter could do something else. Nothing was done. Use page_type with submit: true on the field instead.`;
  }

  // -- acting --------------------------------------------------------------

  /** The bot check the last navigation or action ran into, if any. */
  get challenge(): string | null {
    return this.seenChallenge;
  }

  /** Looks at the current page again, e.g. after the user dealt with a check. */
  async recheck(): Promise<string | null> {
    const { driver } = await this.page();
    await driver.settle();
    const [loc, nodes] = await Promise.all([driver.location(), driver.axNodes()]);
    this.seenChallenge = detectChallenge(loc.url, nodes);
    return this.seenChallenge;
  }

  /** Runs an action and reports what changed. */
  async act(label: string, action: (driver: PageDriver) => Promise<void>): Promise<string> {
    // Whatever the action does, Vunemi no longer knows where the focus is.
    this.focused = null;
    const { driver, target } = await this.page();
    const before = this.snapshots.get(target) ?? (await this.snapshot(driver, target));
    const beforeUrl = (await driver.location()).url;
    const backend = await this.ensure();
    const tabsBefore = await backend.listTabs();

    await action(driver);
    await driver.settle();

    // A link or a form can open its page in a new tab ("Continue to book"
    // does). The old tab then looks unchanged: the model pressed the button
    // again and again, a new tab each time. Go where the action led.
    const opened = openedTab(tabsBefore, await backend.listTabs());
    if (opened) {
      this.opened(opened);
      this.take(opened);
      const next = await this.page();
      await next.driver.settle();
      return `${label}\n→ This opened a new tab, which is now the current tab. ${await this.landing(next.driver, next.target)}`;
    }

    const loc = await driver.location();
    if (loc.url !== beforeUrl) return `${label}\n→ ${await this.landing(driver, target)}`;

    const nodes = await driver.axNodes();
    this.seenChallenge = detectChallenge(loc.url, nodes);
    const full = outline(nodes, { maxChars: DESCRIBE_BUDGET });
    const added = [...full.refs].filter((r) => !before.refs.has(r));
    const removed = [...before.refs].filter((r) => !full.refs.has(r));
    await this.rememberPage(driver, target, loc.url, full.text, full.refs);

    if (added.length === 0 && removed.length === 0) {
      return `${label}\n→ No visible change on the page. The action may have had no effect; try a different element, or check with page_describe.`;
    }
    const fresh = outline(nodes, { previousRefs: before.refs, interactiveOnly: true })
      .text.split("\n")
      .filter((l) => l.trimStart().startsWith("*["))
      .map((l) => l.trim());
    const shown = fresh.slice(0, VERDICT_LINES);
    return [
      label,
      `→ The page changed: ${added.length} element(s) appeared, ${removed.length} disappeared.`,
      ...(shown.length > 0 ? ["New interactive elements:", ...shown] : []),
      ...(fresh.length > shown.length ? [`… and ${fresh.length - shown.length} more. Use page_describe to see everything.`] : []),
    ].join("\n");
  }

  async dispose(): Promise<void> {
    await this.bound.dispose();
    this.seenChallenge = null;
    const b = this.backend;
    this.backend = null;
    this.drivers.clear();
    this.snapshots.clear();
    this.shortIds.clear();
    this.runTabs.clear();
    this.runTargets.clear();
    this.current = null;
    this.focused = null;
    await b?.close();
  }

  // -- internals -----------------------------------------------------------

  private async ensure(): Promise<BrowserBackend> {
    if (this.backend?.connected) return this.backend;
    if (this.backend) {
      // The browser went away (user quit it); start clean.
      this.backend = null;
      this.drivers.clear();
      this.snapshots.clear();
      this.shortIds.clear();
      this.runTabs.clear();
      this.runTargets.clear();
      this.current = null;
    }
    this.starting ??= this.connect().finally(() => {
      this.starting = null;
    });
    const b = await this.starting;
    if (this.backend !== b) {
      // A detached tab's driver has lost its enabled domains; re-attach next time.
      b.onDetach((target) => {
        if (this.backend !== b) return;
        this.drivers.delete(target);
      });
      this.backend = b;
    }
    return b;
  }

  private async page(expectedTarget?: string, navigationSetup = false): Promise<{ driver: PageDriver; target: string }> {
    const b = await this.ensure();
    const runId = this.run.getStore();
    const selected = expectedTarget ?? this.current;
    if (runId && (!selected || (!this.runTargets.get(runId)?.presented && !this.runTabs.get(selected)?.has(runId)))) {
      throw new PageActionError("This run's research tab was closed or handed to the user. Open a page with page_goto before continuing.");
    }
    // The tab this run was working in can close underneath it (the user
    // closed it, or the page went away). Its element numbers mean nothing in
    // another tab, so say so instead of acting anywhere else.
    if (this.current && !(await b.listTabs()).some((t) => t.targetId === this.current)) {
      const gone = this.shortIds.get(this.current);
      this.forget(this.current);
      this.current = null;
      throw new PageActionError(
        `The tab you were working in${gone ? ` (tab ${gone})` : ""} has been closed, so nothing was done. Call tabs_list, or open the page again.`,
      );
    }
    if (!this.current) await this.tabs();
    if (!this.current) {
      const target = await b.openTab("about:blank");
      this.opened(target);
      this.shortIds.set(target, this.nextShort++);
      this.current = target;
    }
    const target = expectedTarget ?? this.current;
    // Another run explicitly focusing a run-owned tab shares its lifetime.
    if (runId) this.runTabs.get(target)?.add(runId);
    let d = this.drivers.get(target);
    if (!d) {
      d = b.attach(target).then(async (s) => {
        const driver = await PageDriver.attach(s);
        driver.pointer = (p) => this.pointerListener?.(target, p);
        return driver;
      });
      this.drivers.set(target, d);
      d.catch(() => this.drivers.delete(target));
    }
    const driver = await d;
    // An explicit navigation may leave a blocked page without reading its content.
    if (!navigationSetup) this.assertSiteAccess((await driver.location()).url);
    return { driver, target };
  }

  private async landing(driver: PageDriver, target: string): Promise<string> {
    const loc = await driver.location();
    this.assertSiteAccess(loc.url);
    const nodes = await driver.axNodes();
    this.seenChallenge = detectChallenge(loc.url, nodes);
    const full = outline(nodes, { maxChars: DESCRIBE_BUDGET });
    await this.rememberPage(driver, target, loc.url, full.text, full.refs);
    const interactive = outline(nodes, { interactiveOnly: true, maxChars: 6_000 });
    return [
      `Now on: ${header(await this.tabNumber(target), loc)}`,
      "Interactive elements (use page_describe for the full page, page_read for its text):",
      interactive.text || "(none yet — the page may still be loading; try page_wait)",
    ].join("\n");
  }

  private async snapshot(driver: PageDriver, target: string): Promise<Snapshot> {
    const [loc, nodes] = await Promise.all([driver.location(), driver.axNodes()]);
    const o = outline(nodes, { maxChars: DESCRIBE_BUDGET });
    return this.rememberPage(driver, target, loc.url, o.text, o.refs);
  }

  /** Remembers the outline, and what kind of element each of its refs is (see PageDriver.elementKinds). */
  private async rememberPage(driver: PageDriver, target: string, url: string, text: string, refs: Set<number>): Promise<Snapshot> {
    const prev = this.snapshots.get(target);
    const snap = this.remember(target, url, text, refs);
    // The same page's elements keep their kind and only new ones are read; recheckKind reads again before a call relies on one.
    if (prev && prev.url === url) for (const [ref, kind] of prev.kinds) if (refs.has(ref)) snap.kinds.set(ref, kind);
    await this.learnKinds(driver, target, [...refs].filter((r) => !snap.kinds.has(r)));
    return snap;
  }

  /** An element whose kind can't be read stays unknown, which counts as outbound. */
  private async learnKinds(driver: PageDriver, target: string, refs: number[]): Promise<void> {
    if (refs.length === 0) return;
    const kinds = await driver.elementKinds(refs).catch(() => new Map<number, ElementKind>());
    const snap = this.snapshots.get(target);
    for (const [ref, kind] of kinds) snap?.kinds.set(ref, kind);
  }

  private remember(target: string, url: string, text: string, refs: Set<number>): Snapshot {
    const lines = new Map<number, string>();
    for (const l of text.split("\n")) {
      const m = l.trim().match(/^\*?\[(\d+)\] (.*)$/);
      if (m) lines.set(Number(m[1]), m[2]!);
    }
    const snap = { url, refs, lines, kinds: new Map<number, ElementKind>() };
    this.snapshots.set(target, snap);
    return snap;
  }

  private rememberLine(target: string, line: string): void {
    const m = line.match(/^\[(\d+)\] (.*)$/);
    if (m) this.snapshots.get(target)?.lines.set(Number(m[1]), m[2]!);
  }

  private async resolveTab(tab: number): Promise<string> {
    await this.tabs();
    for (const [target, id] of this.shortIds) if (id === tab) return target;
    throw new PageActionError(`There is no tab ${tab}. Call tabs_list to see open tabs.`);
  }

  private async tabNumber(target: string): Promise<number> {
    if (!this.shortIds.has(target)) await this.tabs();
    return this.shortIds.get(target) ?? 0;
  }

  private forget(target: string): void {
    if (this.focused?.target === target) this.focused = null;
    this.runTabs.delete(target);
    this.shortIds.delete(target);
    this.drivers.delete(target);
    this.snapshots.delete(target);
  }
}

function header(tab: number, loc: { url: string; title: string }): string {
  return `[tab ${tab}] ${loc.title || "(untitled)"} — ${loc.url}`;
}
