import { cpus, loadavg } from "node:os";
import { candidates, choose, confirmWinner, fingerprint, measure, TuningProfiles, type TuningProfile } from "./tuning.js";
import type { RuntimeSettings, TuningScore, TuningView } from "../../shared/ipc.js";
import { constants, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { copyFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { t } from "@vunemi/i18n";
import type { CatalogView, DownloadRequest, DownloadView, EngineView, InspectView, PopularView, SearchHitView } from "../../shared/ipc.js";
import { CATALOG, contextFor, displayName, memoryBudget, modelId, recommend, smaller, type CatalogEntry, type ModelSource, type ProjectorSource } from "./catalog.js";
import { download, DownloadError, freeBytesOf, partPath } from "./download.js";
import { Engine, type Endpoint, type LaunchSpec } from "./engine.js";
import { isGguf, modelShape, type ModelShape } from "./gguf.js";
import { ModelStore, projectorFile, type InstalledModel, type PendingDownload, type ToolTest } from "./models.js";
import { HF, inspectRepo, pickProjector, popularModels, searchModels, type HubOptions, type RepoFile } from "./search.js";
import type { FitRequest, FitResult } from "../models/manager.js";
import { linuxMemory, macMemory, need } from "../models/memory.js";

/**
 * Everything the rest of main needs from the built-in engine, in one place:
 * what to offer, the one download that may be running, the models on disk,
 * and the server that runs them.
 */

export interface EngineServiceOptions {
  dir: string;
  binary: string | null;
  totalMemory: number;
  isBusy: () => boolean;
  /** Vunemi's tool-calling test, run after a download. */
  testModel: (spec: string, endpoint: Endpoint) => Promise<boolean>;
  onChange: (view: EngineView) => void;
  hub?: HubOptions;
  allowUrl?: (url: URL) => boolean;
  freeBytes?: (dir: string) => Promise<number>;
  idleMs?: number;
  /** Test seam for the native completion benchmark. */
  benchmark?: typeof measure;
  /** Fits the context to the memory there is (models/manager.ts); without it the wanted length is used. */
  manager?: { fit(req: FitRequest): Promise<FitResult> };
}

const PREFIX = "vunemi:";
/** A first answer from a freshly loaded model can miss; the test is tried this many times. */
const TOOL_TEST_TRIES = 3;
/** The shortest context length the setting accepts. */
const MIN_CONTEXT = 4096;
/** Popularity changes slowly; Hugging Face is asked at most this often. */
const POPULAR_TTL_MS = 24 * 60 * 60_000;

/** Bumped when what the list holds or how it is ordered changes, so an old day's answer is not reused. */
const POPULAR_VERSION = 2;

interface PopularCache {
  version: number;
  at: number;
  budget: number;
  items: PopularView[];
}

/** What `prepare` opened the chat model with. */
export interface PreparedModel {
  memory?: FitResult["memory"];
  context: number;
  /** The length the model's setting asks for. */
  wanted: number;
  /** Not even the shortest context fitted; it opened anyway. */
  tight: boolean;
  /**
   * The launch had to take a shorter context, or not even the shortest fitted,
   * and this caller is the first to tell the user. True once per such launch.
   */
  announce: boolean;
}

/** Keep room for transient inference buffers alongside the estimated KV cache. */
export function keepWorkerWarm(available:number|null,pressure:number|null,bytes:number){
  return pressure===1 && available!==null && Number.isFinite(available) &&
    bytes>0 && bytes<=4*1024**3 && available>=Math.max(8*1024**3,bytes*2);
}

export function overlapFits(available:number|null, pressure:number|null, load:number, cores:number, extra:number,
  busy?:number):boolean {
  if (available===null || !Number.isFinite(available) || available<extra+1024**3 ||
      (pressure!==null && pressure!==1) || !Number.isFinite(load) || cores<1) return false;
  if (busy!==undefined && (!Number.isFinite(busy) || busy<0 || busy>=0.9)) return false;
  if (load<cores*1.25) return true;
  // One-minute load lags after a burst. Require both idle CPU and an
  // additional GiB of headroom before handling a moderate backlog.
  return load<cores*2 && busy!==undefined && busy<0.65 && available>=extra+2*1024**3;
}

function cpuSnapshot() {
  const list=cpus();
  let idle=0,total=0;
  for(const {times} of list){
    idle+=times.idle;
    total+=times.user+times.nice+times.sys+times.idle+times.irq;
  }
  return {idle,total,cores:list.length};
}

export class EngineService {
  private readonly store: ModelStore;
  private readonly engine: Engine;
  private readonly subagent: Engine;
  private active: { ctrl: AbortController; view: DownloadView } | null = null;
  private popularRun: Promise<PopularView[]> | null = null;
  /** Trained context lengths read from the files' headers, by path. */
  private readonly shapes = new Map<string, ModelShape>();
  /**
   * What the loaded model was launched for; it is reused while the wanted
   * length is unchanged. `told` is false while a lowered or tight launch is
   * still to be told to the conversation, whoever launched it.
   */
  private launched: { memory?: FitResult["memory"]; wanted: number; tight: boolean; told: boolean } | null = null;
  /** Loads and tests in flight; while any runs the model is busy and not unloaded. */
  private holds = 0;
  private readonly profiles: TuningProfiles;
  private tuning: { ctrl: AbortController; done: Promise<void> } | null = null;
  private tuningView: TuningView | undefined;


  constructor(private readonly opts: EngineServiceOptions) {
    mkdirSync(opts.dir, { recursive: true });
    this.store = new ModelStore(opts.dir);
    this.profiles = new TuningProfiles(join(opts.dir, "performance.json"));
    this.subagent = new Engine({
      binary: opts.binary,
      isBusy: () => this.holds > 0,
      pidFile: join(opts.dir, "subagent.pid"),
      onChange: () => {},
      idleMs: opts.idleMs ?? 120_000,
    });
    this.engine = new Engine({
      binary: opts.binary,
      isBusy: () => opts.isBusy() || this.busy(),
      pidFile: join(opts.dir, "engine.pid"),
      onChange: () => this.changed(),
      ...(opts.idleMs !== undefined && { idleMs: opts.idleMs }),
    });
  }

  view(): EngineView {
    const rec = recommend(this.opts.totalMemory);
    const choices = [rec];
    for (let next = smaller(rec.file); next; next = smaller(next.file)) choices.push(next);
    const pending = this.store.pending();
    return {
      ...(this.tuningView && { tuning: { ...this.tuningView } }),
      available: this.opts.binary !== null,
      totalMemory: this.opts.totalMemory,
      engine: this.engine.snapshot,
      recommended: catalogView(rec),
      choices: choices.map(catalogView),
      installed: this.store.list().map((m) => {
        const vision = this.store.projectorPathOf(m) ? "yes" : m.noProjector ? "no" : "add";
        const visionSize = (m.projector ?? catalogProjector(m))?.size;
        return {
          id: m.id, name: displayName(m.file, m.name), size: m.size, license: m.license,
          context: this.contextOf(m), maxContext: this.allowedContext(m), vision,
          weights: this.weightsOf(m),
          ...(this.shapeOf(this.store.pathOf(m)).kvBytesPerToken !== null && { kvBytesPerToken: this.shapeOf(this.store.pathOf(m)).kvBytesPerToken! }),
          ...(vision === "add" && visionSize !== undefined && { visionSize }),
          ...(m.toolTest && { toolTest: m.toolTest }),
          ...this.performanceView(m),
        };
      }),
      download: this.active?.view ?? (pending ? {
        id: modelId(pending.file), name: displayName(pending.file, pending.name), received: this.store.partialBytes(pending),
        total: pending.size, bytesPerSecond: 0, state: "paused",
      } : null),
    };
  }

  /** The specs the model picker offers. */
  specs(): string[] {
    return this.opts.binary ? this.store.list().map((m) => PREFIX + m.id) : [];
  }

  /** Reuse installation checks. Selecting a candidate must never load or download weights. */
  recoveryModels(): string[] {
    if (!this.opts.binary) return [];
    const budget = memoryBudget(this.opts.totalMemory);
    return this.store.list()
      .filter(m => m.toolTest === "ok" && m.size <= budget)
      .sort((a, b) => b.size - a.size || a.id.localeCompare(b.id))
      .map(m => PREFIX + m.id);
  }

  search(text: string): Promise<SearchHitView[]> {
    return searchModels(text, this.opts.hub);
  }

  /**
   * Popular models that fit this Mac, from a day-old answer when there is
   * one. The recommended model is left out: it is already on the card.
   */
  popular(): Promise<PopularView[]> {
    this.popularRun ??= this.loadPopular().finally(() => {
      this.popularRun = null;
    });
    return this.popularRun;
  }

  private async loadPopular(): Promise<PopularView[]> {
    const path = join(this.opts.dir, "popular.json");
    const budget = memoryBudget(this.opts.totalMemory);
    let cached: PopularCache | null = null;
    try {
      cached = JSON.parse(readFileSync(path, "utf8")) as PopularCache;
    } catch {
      cached = null;
    }
    const usable = cached && cached.version === POPULAR_VERSION && cached.budget === budget && Array.isArray(cached.items) ? cached : null;
    if (usable && Date.now() - usable.at < POPULAR_TTL_MS) return usable.items;
    try {
      const recommended = recommend(this.opts.totalMemory);
      const found = await popularModels(budget, { ...this.opts.hub, limit: 7 });
      const items = varied(found.filter((p) => p.repo !== recommended.repo), recommended.maker).slice(0, 6).map((p): PopularView => ({
        id: modelId(p.source.file), repo: p.repo, maker: p.maker, name: p.name, likes: p.likes, license: p.license, size: p.source.size,
      }));
      writeFileSync(path, JSON.stringify({ version: POPULAR_VERSION, at: Date.now(), budget, items } satisfies PopularCache));
      return items;
    } catch {
      return usable?.items ?? [];
    }
  }

  async inspect(repo: string): Promise<InspectView> {
    const result = await inspectRepo(repo, memoryBudget(this.opts.totalMemory), this.opts.hub);
    return result.ok
      ? { ok: true, repo, name: result.name, license: result.license, size: result.source.size }
      : result;
  }

  /** Resolves to the new model's spec, or null when the user cancelled. */
  async download(req: DownloadRequest): Promise<string | null> {
    this.assertNotTuning();
    if (!this.opts.binary) throw new Error(t("engine.error.absent"));
    if (this.active) throw new Error(t("engine.error.busy"));
    if ("vision" in req) return this.addVision(req.vision);
    const source = await this.resolve(req);
    this.assertNotTuning();
    const id = modelId(source.file);
    this.store.setPending(source);
    const ctrl = new AbortController();
    const total = source.size + (source.projector?.size ?? 0);
    this.active = {
      ctrl,
      view: { id, name: displayName(source.file, source.name), received: this.store.partialBytes(source), total, bytesPerSecond: 0, state: "downloading" },
    };
    this.changed();
    try {
      await download(source, this.opts.dir, this.fetching(ctrl.signal, 0));
    } catch (err) {
      return this.failed(err, true);
    }
    this.store.add(source);
    if (source.projector) {
      // The model is usable without it; a failed vision part is offered again in Settings.
      try {
        await download(projectorSource(source, source.projector), this.opts.dir, { ...this.fetching(ctrl.signal, source.size), saveAs: projectorFile(source.file) });
      } catch (err) {
        if (err instanceof DownloadError && err.code === "cancelled") {
          this.active = null;
          this.changed();
          return null;
        }
      }
    } else {
      this.store.update(id, { noProjector: true });
    }
    this.active.view = { ...this.active.view, state: "testing" };
    this.changed();
    const spec = PREFIX + id;
    this.store.update(id, { toolTest: await this.testTools(spec) });
    this.active = null;
    this.changed();
    return spec;
  }

  /**
   * Adds a GGUF file the user already has. It is copied beside the downloaded
   * models (on the same APFS volume a clone: instant, no extra space), so
   * moving or deleting the original later doesn't break the model, and
   * deleting the model here never touches the original.
   */
  async addLocal(path: string): Promise<string> {
    this.assertNotTuning();
    if (!this.opts.binary) throw new Error(t("engine.error.absent"));
    if (this.active) throw new Error(t("engine.error.busy"));
    const file = basename(path);
    if (!/^[^/\\.][^/\\]*\.gguf$/.test(file) || /mmproj/i.test(file) || !isGguf(path)) throw new Error(t("engine.local.notModel"));
    const size = statSync(path).size;
    const budget = memoryBudget(this.opts.totalMemory);
    if (size > budget) throw new Error(t("engine.local.tooLarge", { size: formatGB(size), budget: formatGB(budget) }));
    const id = modelId(file);
    if (this.store.list().some((m) => m.id === id)) throw new Error(t("engine.local.exists", { name: file }));
    const ctrl = new AbortController();
    this.active = { ctrl, view: { id, name: displayName(file, file.replace(/\.gguf$/i, "")), received: 0, total: size, bytesPerSecond: 0, state: "downloading" } };
    this.changed();
    const final = join(this.opts.dir, file);
    const part = partPath(this.opts.dir, file);
    try {
      mkdirSync(this.opts.dir, { recursive: true });
      try {
        await copyFile(path, part, constants.COPYFILE_FICLONE_FORCE);
      } catch {
        // Another volume, or a file system without clones: a real copy, if it fits.
        rmSync(part, { force: true });
        if ((await (this.opts.freeBytes ?? freeBytesOf)(this.opts.dir)) < size) throw new Error(t("engine.error.space", { size: formatGB(size) }));
        await copyFile(path, part);
      }
      renameSync(part, final);
    } catch (err) {
      rmSync(part, { force: true });
      this.active = null;
      this.changed();
      throw err;
    }
    this.store.add({ repo: "", commit: "", file, size, sha256: "", name: file.replace(/\.gguf$/i, ""), license: "local file" });
    this.store.update(id, { noProjector: true });
    this.active.view = { ...this.active.view, received: size, state: "testing" };
    this.changed();
    const spec = PREFIX + id;
    this.store.update(id, { toolTest: await this.testTools(spec) });
    this.active = null;
    this.changed();
    return spec;
  }

  /**
   * Whether the model calls a tool when asked; "unloadable" when the engine
   * never got it loaded, as with a model type it doesn't know yet.
   */
  private testTools(spec: string): Promise<ToolTest> {
    return this.hold(async () => {
      let loaded = false;
      for (let i = 0; i < TOOL_TEST_TRIES; i++) {
        try {
          await this.prepare(spec);
          loaded = true;
          const endpoint = this.endpoint(spec);
          if (endpoint && (await this.opts.testModel(spec, endpoint))) return "ok";
        } catch {
          // A timeout or a refused first answer: try again.
        }
      }
      return loaded ? "failed" : "unloadable";
    });
  }

  /** The answer of a test the user ran from Settings replaces the one from the download. */
  recordToolTest(spec: string, result: ToolTest): void {
    if (!spec.startsWith(PREFIX)) return;
    const id = spec.slice(PREFIX.length);
    if (!this.store.get(id)) return;
    this.store.update(id, { toolTest: result });
    this.changed();
  }

  /**
   * How much text the model keeps in view at once. The next task loads it
   * with the new length; when it is loaded and nothing runs, it reloads now.
   */
  async setContext(id: string, context: number): Promise<void> {
    this.assertNotTuning();
    const m = this.store.get(id);
    if (!m) throw new Error(t("engine.error.missing"));
    if (!Number.isInteger(context) || context < MIN_CONTEXT || context > this.allowedContext(m)) throw new Error(t("engine.error.context"));
    this.store.update(id, { context });
    this.changed();
    if (this.engine.snapshot.model === id && !this.opts.isBusy()) await this.prepare(PREFIX + id);
  }

  /**
   * Adds the vision part to a model downloaded without it. The repository is
   * read at the model's own commit, so the part matches the weights.
   */
  private async addVision(id: string): Promise<string | null> {
    const m = this.store.get(id);
    if (!m) throw new Error(t("engine.error.missing"));
    const projector = m.projector ?? catalogProjector(m) ?? (await this.projectorAt(m));
    this.assertNotTuning();
    if (!projector) {
      this.store.update(id, { noProjector: true });
      this.changed();
      throw new Error(t("engine.error.noVision"));
    }
    this.store.update(id, { projector });
    const ctrl = new AbortController();
    this.active = {
      ctrl,
      view: { id, name: displayName(m.file, m.name), received: 0, total: projector.size, bytesPerSecond: 0, state: "downloading", vision: true },
    };
    this.changed();
    try {
      await download(projectorSource(m, projector), this.opts.dir, { ...this.fetching(ctrl.signal, 0), saveAs: projectorFile(m.file) });
    } catch (err) {
      return this.failed(err, false);
    }
    this.active = null;
    this.changed();
    // Loaded and idle: load it again, now with its vision part.
    if (this.engine.snapshot.model === id && !this.opts.isBusy()) await this.prepare(PREFIX + id).catch(() => {});
    return PREFIX + id;
  }

  private async projectorAt(m: InstalledModel): Promise<ProjectorSource | null> {
    const hub = this.opts.hub ?? {};
    const res = await (hub.fetchFn ?? fetch)(`${hub.base ?? HF}/api/models/${m.repo}/revision/${m.commit}?blobs=true`, {
      signal: hub.signal ?? AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(t("engine.error.network"));
    const body = (await res.json()) as { siblings?: { rfilename?: unknown; size?: unknown; lfs?: { sha256?: unknown } }[] };
    const files = (body.siblings ?? []).flatMap((s): RepoFile[] =>
      typeof s.rfilename === "string" && typeof s.size === "number" && typeof s.lfs?.sha256 === "string" && /^[0-9a-f]{64}$/.test(s.lfs.sha256)
        ? [{ name: s.rfilename, size: s.size, sha256: s.lfs.sha256 }]
        : []);
    const picked = pickProjector(files);
    return picked && { file: picked.name, size: picked.size, sha256: picked.sha256 };
  }

  /** Download options, with progress counted from `offset` (what came before in this download). */
  private fetching(signal: AbortSignal, offset: number) {
    return {
      signal,
      onProgress: (p: { received: number; total: number; bytesPerSecond: number }) => {
        if (!this.active) return;
        this.active.view = { ...this.active.view, received: offset + p.received, bytesPerSecond: p.bytesPerSecond };
        this.changed();
      },
      ...(this.opts.hub?.fetchFn && { fetchFn: this.opts.hub.fetchFn }),
      ...(this.opts.hub?.base && { base: this.opts.hub.base }),
      ...(this.opts.allowUrl && { allowUrl: this.opts.allowUrl }),
      ...(this.opts.freeBytes && { freeBytes: this.opts.freeBytes }),
    };
  }

  /** Ends a download that went wrong: null when cancelled, a sentence otherwise. */
  private failed(err: unknown, model: boolean): null {
    this.active = null;
    this.changed();
    if (err instanceof DownloadError) {
      if (err.code === "cancelled") return null;
      if (err.code === "integrity" && model) this.store.setPending(null);
      throw new Error(t(`engine.error.${err.code}`, { size: formatGB(err.needed ?? 0) }));
    }
    throw err;
  }

  cancel(): void {
    this.active?.ctrl.abort();
  }

  async remove(id: string): Promise<void> {
    this.assertNotTuning();
    if (this.subagent.snapshot.model === id) await this.releaseSubagent();
    if (this.engine.snapshot.model === id) await this.engine.stop();
    this.assertNotTuning();
    this.store.remove(id);
    this.changed();
  }

  /**
   * Before a task: make sure the model it names is loaded. Other providers
   * need nothing. Only the conversation passes `announce`: a context lowered
   * by a warm-up or a check still reaches its next run.
   */
  async prepare(spec: string, opts: { announce?: boolean; compactGrid?:boolean } = {}): Promise<PreparedModel | null> {
    if (!spec.startsWith(PREFIX)) return null;
    while (this.tuning) await this.tuning.done;
    if(this.retainedWorker && !this.busy())await this.releaseSubagent();
    return this.hold(() => this.load(spec, opts.announce === true,opts.compactGrid===true));
  }

  // A dependent review cannot run until the draft has completed. Avoid
  // mapping another model for a short verdict beside a large resident.
  async allowReviewer(spec:string):Promise<boolean>{
    if(this.mapped()>=16*1024**3)return false;
    return this.canOverlap(spec);
  }

  async canOverlap(spec:string):Promise<boolean> {
    if(this.tuning || this.holds || this.engine.snapshot.state==="starting")return false;
    let extra=0;
    if(spec.startsWith(PREFIX)){
      const id=spec.slice(PREFIX.length);
      const m=this.store.get(id);
      if(!m || this.engine.endpoint(id))return false;
      if(!this.subagent.endpoint(id))
        extra=need(m.size,this.shapeOf(this.store.pathOf(m)).kvBytesPerToken,Math.min(16384,this.contextOf(m)));
    }
    const reader=process.platform==="darwin"?macMemory():linuxMemory();
    const before=cpuSnapshot();
    const [available,pressure]=await Promise.all([reader.available(),reader.pressure(),
      new Promise<void>(resolve=>setTimeout(resolve,100))]);
    const after=cpuSnapshot();
    if (this.tuning || this.holds || after.cores!==before.cores) return false;
    const delta=after.total-before.total;
    const busy=delta>0 ? 1-(after.idle-before.idle)/delta : undefined;
    // Reserve extra scratch space for a large parent during concurrent inference.
    const reserve=this.mapped()>=16*1024**3 ? 3*1024**3 : 0;
    return (process.platform!=="darwin" || pressure===1) && overlapFits(available,pressure,loadavg()[0]!,after.cores,extra+reserve,busy);
  }

  residentSpec() {
    const current=this.engine.loaded();
    return current ? PREFIX+current.id : undefined;
  }

  private lastColdStart?: {spec:string; ms:number};
  subagentLoadMs(spec:string|undefined) {
    if (!spec || this.lastColdStart?.spec!==spec || this.subagentResident()?.model===spec ||
        this.engine.endpoint(spec.slice(PREFIX.length))) return 0;
    return this.lastColdStart.ms;
  }

  subagentResident() {
    const current=this.subagent.loaded();
    const pid=this.subagent.pid();
    const m=current && this.store.get(current.id);
    return m && pid ? {pid,model:PREFIX+m.id,mapped:m.size} : null;
  }

  /** Only delegated inference launches this text-only server. Never replace the parent. */
  async prepareSubagent(spec: string, signal: AbortSignal): Promise<Endpoint | null> {
    signal.throwIfAborted();
    if (!spec.startsWith(PREFIX)) return null;
    this.assertNotTuning();
    const id = spec.slice(PREFIX.length);
    const m = this.store.get(id);
    if (!m) throw new Error(t("engine.error.missing"));
    const path = this.store.pathOf(m);
    // A previous chat can still be resident when the main provider is external.
    const resident = this.engine.endpoint(id);
    if (resident) return resident;
    if(this.retainedWorker){
      const reader=process.platform==="darwin"?macMemory():linuxMemory();
      const [available,pressure]=await Promise.all([reader.available(),reader.pressure()]).catch(()=>[null,null] as const);
      signal.throwIfAborted();
      if(this.subagent.loaded()?.id!==id || !keepWorkerWarm(available,pressure,m.size))await this.releaseSubagent();
      this.retainedWorker=false;
    }
    const wanted = Math.min(16_384, this.contextOf(m));
    const loaded = this.subagent.loaded();
    if (loaded?.id === id && loaded.path === path) return this.subagent.ensure(loaded, signal);
    const kv = this.shapeOf(path).kvBytesPerToken;
    const fit = await this.opts.manager?.fit({ wanted, need: context => need(m.size, kv, context) });
    signal.throwIfAborted();
    // A platform may have no live pressure telemetry. Bound the combined
    // allocation even then, without counting the parent's memory as free.
    const parent = this.engine.loaded();
    const parentModel = parent && this.store.get(parent.id);
    const reserved = parent && parentModel
      ? need(this.weightsOf(parentModel), this.shapeOf(parent.path).kvBytesPerToken, parent.context) : 0;
    let context = fit?.context ?? wanted;
    const fits = (length:number) => reserved + need(m.size, kv, length) <= this.opts.totalMemory;
    if (!fits(context)) context = Math.min(context, 8192);
    if (fit?.tight || !fits(context)) throw new Error(t("engine.failedHint"));
    const start=performance.now();
    const endpoint=await this.subagent.ensure({ id, path, context }, signal);
    this.lastColdStart={spec,ms:performance.now()-start};
    return endpoint;
  }

  private retainedWorker=false;

  async settleWorker(reusable=false):Promise<void>{
    const worker=this.subagentResident();
    if(reusable && worker && !this.busy() && !this.engine.loaded()){
      const reader=process.platform==="darwin"?macMemory():linuxMemory();
      const [available,pressure]=await Promise.all([reader.available(),reader.pressure()]).catch(()=>[null,null] as const);
      if(!this.busy() && !this.engine.loaded() && this.subagent.pid()===worker.pid &&
          keepWorkerWarm(available,pressure,worker.mapped)){
        this.retainedWorker=true;
        this.subagent.touch(15_000);
        return;
      }
    }
    await this.releaseSubagent();
  }

  async releaseSubagent(): Promise<void> {
    this.retainedWorker=false;
    if (this.subagent.snapshot.state !== "idle") await this.subagent.stop();
  }

  private async load(spec: string, announce: boolean,compactGrid=false): Promise<PreparedModel> {
    const id = spec.slice(PREFIX.length);
    const m = this.store.get(id);
    if (!m) throw new Error(t("engine.error.missing"));
    const projector = this.store.projectorPathOf(m);
    const path = this.store.pathOf(m);
    const wanted = this.contextOf(m);
    const loaded = this.engine.loaded();
    const weights = this.weightsOf(m);
    const kv = this.shapeOf(path).kvBytesPerToken;
    // Loaded, perhaps with a shorter context than wanted: a reload would throw its cache away.
    if (loaded && this.launched?.wanted === wanted && loaded.id === id && loaded.path === path && (loaded.projector ?? null) === (projector ?? null)) {
      // A context lowered because memory was short at launch stayed lowered for as long as the model
      // stayed loaded; on a 16 GB Mac that was 8K or 16K for the whole day. A task starting asks again,
      // when no one else is using the model, and opens it with the longer context memory now has room for.
      // Grid planning sends schema and question only. Preserve a usable warm context.
      if (!(compactGrid && loaded.context>=8192) && announce && loaded.context < wanted && this.opts.manager && this.holds === 1) {
        const fit = await this.opts.manager.fit({ chat: true, growingFrom: loaded.context, wanted, need: (context) => need(weights, kv, context), replacing: "chat" });
        if (fit.context > loaded.context) {
          this.launched = { memory: fit.memory, wanted, tight: fit.tight, told: fit.context >= wanted && !fit.tight };
          await this.engine.ensure({ ...loaded, context: fit.context, tuning: this.profile(m, fit.context)?.best.settings });
          return { context: fit.context, wanted, tight: fit.tight, ...(this.launched.memory && { memory: this.launched.memory }), announce: this.tell(announce) };
        }
      }
      await this.engine.ensure(loaded);
      return { context: loaded.context, wanted, tight: this.launched.tight, ...(this.launched.memory && { memory: this.launched.memory }), announce: this.tell(announce) };
    }
    let fit: FitResult = this.opts.manager
      ? await this.opts.manager.fit({ chat: true, wanted, need: (context) => need(weights, kv, context), ...(loaded && { replacing: "chat" as const }) })
      : { context: wanted, tight: false };
    const launch = (context: number) => this.engine.ensure({
      id, path, context, tuning: this.profile(m, context)?.best.settings, ...(projector && { projector }),
    });
    const initial = fit;
    try {
      await launch(fit.context);
      // Before the first token the floor server has no conversation cache.
      // Recheck once with its measured RSS, just as for a later task. Only
      // replace it when a larger context fits without any KV tolerance.
      const floor = initial;
      if (!loaded && announce && !compactGrid && this.holds === 1 && this.opts.manager &&
          floor.tight && floor.context < wanted && floor.memory?.pressure === 1 &&
          this.opts.totalMemory >= 64 * 1024 ** 3 && floor.memory.required <= this.opts.totalMemory * 0.6) {
        const pid = this.pid();
        const measured = await this.opts.manager.fit({
          chat: true, growingFrom: floor.context, replacing: "chat", wanted,
          need: context => need(weights, kv, context),
        });
        if (pid && pid === this.pid() && this.holds === 1 && measured.context > floor.context && measured.context <= wanted && !measured.tight && !measured.fallback) {
          fit = { ...measured, fallback: floor.context };
          await launch(measured.context);
        }
      }
    } catch (error) {
      // Only the bounded extension can retry. Never retry a cancellation or a corrupt model.
      const state = this.engine.snapshot;
      if (!fit.fallback || state.state !== "failed" || state.model !== id || state.cause !== "memory") throw error;
      fit = initial.tight ? initial : { context: fit.fallback, tight: false, memory: fit.memory };
      await launch(fit.context);
    }
    this.launched = { memory: fit.memory, wanted, tight: fit.tight, told: fit.context >= wanted && !fit.tight };
    return { context: fit.context, wanted, tight: fit.tight, ...(this.launched.memory && { memory: this.launched.memory }), announce: this.tell(announce) };
  }

  /** True for the first announcing caller after a lowered or tight launch. */
  private tell(announce: boolean): boolean {
    if (!announce || !this.launched || this.launched.told) return false;
    this.launched.told = true;
    return true;
  }

  /**
   * True while the model is being loaded or tested, by anyone: a run, the
   * check from Settings, the test after a download, or a warm-up. The model
   * manager does not unload it then; a run's own busyness is the session's.
   */
  busy(): boolean {
    return this.tuning !== null || this.holds > 0 || this.engine.snapshot.state === "starting";
  }

  /** Counts as busy while `work` runs, so the model is not unloaded under it. */
  async hold<T>(work: () => Promise<T>): Promise<T> {
    this.assertNotTuning();
    this.holds++;
    try {
      return await work();
    } finally {
      this.holds--;
    }
  }

  /** The chat model's server while one runs, for the model manager. */
  estimatedBytes(): number | null {
    const loaded = this.engine.loaded();
    const m = loaded && this.store.get(loaded.id);
    return loaded && m ? need(this.weightsOf(m), this.shapeOf(loaded.path).kvBytesPerToken, loaded.context) : null;
  }

  pid(): number | null {
    return this.engine.pid();
  }

  /** Bytes of the model file the loaded server maps; its footprint leaves them out. */
  mapped(): number {
    const loaded = this.engine.loaded();
    const m = loaded ? this.store.get(loaded.id) : undefined;
    return m ? m.size : 0;
  }

  /** Stops the chat model's server; the next task loads it again. */
  async unload(): Promise<void> {
    this.assertNotTuning();
    await Promise.all([this.engine.stop(), this.releaseSubagent()]);
  }

  endpoint(spec: string): Endpoint | null {
    return !this.tuning && spec.startsWith(PREFIX) ? this.engine.endpoint(spec.slice(PREFIX.length)) : null;
  }

  /** Load in the background, e.g. when the user picks the model; failures show in the view. */
  warm(spec: string): void {
    void this.prepare(spec).catch(() => {});
  }

  touch(): void {
    this.engine.touch();
  }

  /** When the chat model last started or ended a task, or was loaded. */
  usedAt(): number | null {
    return this.engine.usedAt();
  }

  async dispose(): Promise<void> {
    this.cancel();
    this.cancelTuning();
    await this.tuning?.done;
    await Promise.all([this.engine.stop(), this.releaseSubagent()]);
  }

  private assertNotTuning(): void {
    if (this.tuning) throw new Error(t("tuning.busy"));
  }

  private key(m: InstalledModel, context: number): string {
    const files = (m.parts?.length ? m.parts.map((p) => join(this.opts.dir, p.file)) : [this.store.pathOf(m)]);
    const projector = this.store.projectorPathOf(m);
    if (projector) files.push(projector);
    return fingerprint(files, this.opts.binary!, context, this.contextOf(m));
  }

  private profile(m: InstalledModel, context: number): TuningProfile | null {
    try { return this.opts.binary ? this.profiles.get(m.id, this.key(m, context)) : null; }
    catch { return null; }
  }

  private performanceView(m: InstalledModel) {
    const saved = this.profiles.saved(m.id);
    const p = saved?.wanted === this.contextOf(m) ? this.profile(m, saved.context) : null;
    return p ? { performance: { context: p.context, baseline: p.baseline, best: p.best, at: p.at } } : {};
  }

  /** Acquires synchronously before any awaits; model preparation waits for restoration. */
  tune(id: string): Promise<void> {
    if (!this.opts.binary) return Promise.reject(new Error(t("engine.error.absent")));
    if (this.tuning || this.opts.isBusy() || this.busy() || this.active) return Promise.reject(new Error(t("tuning.busy")));
    const m = this.store.get(id);
    if (!m) return Promise.reject(new Error(t("engine.error.missing")));
    const ctrl = new AbortController();
    const all = candidates(this.opts.totalMemory, cpus().length);
    this.tuningView = { id, state: "running", completed: 0, total: all.length };
    const done = Promise.resolve().then(() => this.runTuning(m, all, ctrl.signal)).finally(() => {
      this.tuning = null;
      this.changed();
    });
    this.tuning = { ctrl, done };
    this.changed();
    return done;
  }

  cancelTuning(): void { this.tuning?.ctrl.abort(); }

  private async runTuning(m: InstalledModel, all: RuntimeSettings[], signal: AbortSignal): Promise<void> {
    const previous = this.engine.loaded();
    const launched = this.launched;
    const view = this.tuningView!;
    try {
      signal.throwIfAborted();
      const wanted = this.contextOf(m);
      const fit = this.opts.manager
        ? await this.opts.manager.fit({ wanted, need: (context) => need(this.weightsOf(m), this.shapeOf(this.store.pathOf(m)).kvBytesPerToken, context), ...(previous && { replacing: "chat" as const }) })
        : { context: wanted, tight: false };
      if (fit.tight) throw new Error(t("tuning.memory"));
      signal.throwIfAborted();
      const key = this.key(m, fit.context);
      const projector = this.store.projectorPathOf(m);
      const spec: LaunchSpec = { id: m.id, path: this.store.pathOf(m), context: fit.context, ...(projector && { projector }) };
      const scores: TuningScore[] = [];
      // Compare the settings already used on this device first, when there is a profile.
      const settings = [this.profile(m, fit.context)?.best.settings ?? {}, ...all.slice(1)];
      for (let i = 0; i < settings.length; i++) {
        signal.throwIfAborted();
        try {
          const endpoint = await this.engine.ensure({ ...spec, tuning: settings[i] }, signal);
          const score = await (this.opts.benchmark ?? measure)(endpoint, signal);
          scores.push({ settings: settings[i]!, ...score });
          view.baseline = scores[0];
          view.best = choose(scores);
        } catch (err) {
          if (signal.aborted || i === 0) throw err;
          // A candidate that fails to load or measure is never eligible to win.
        }
        view.completed = i + 1;
        this.changed();
      }
      signal.throwIfAborted();
      let baseline = scores[0]!;
      let best = choose(scores);
      if (best !== baseline) {
        view.total += 4;
        this.changed();
        const confirmed = await confirmWinner(baseline, best, async (settings) => {
          signal.throwIfAborted();
          const endpoint = await this.engine.ensure({ ...spec, tuning: settings }, signal);
          return (this.opts.benchmark ?? measure)(endpoint, signal);
        }, () => { view.completed++; this.changed(); });
        baseline = confirmed.baseline;
        best = confirmed.best;
        view.baseline = baseline;
        view.best = best;
      }
      view.state = "restoring";
      this.changed();
      await this.engine.ensure({ ...spec, tuning: best.settings }, signal);
      if (previous && previous.id !== m.id) {
        await this.engine.ensure(previous, signal);
        this.launched = launched;
      } else {
        this.launched = { wanted, tight: fit.tight, told: fit.context >= wanted };
      }
      signal.throwIfAborted();
      if (this.key(m, fit.context) !== key) throw new Error(t("tuning.changed"));
      this.profiles.save(m.id, { context: fit.context, wanted, fingerprint: key, baseline, best, at: Date.now() });
      view.state = "done";
    } catch (err) {
      view.state = "restoring";
      this.changed();
      try {
        if (previous) await this.engine.ensure(previous);
        else await this.engine.stop();
        this.launched = launched;
        view.state = signal.aborted ? "cancelled" : "failed";
        if (!signal.aborted) view.error = err instanceof Error ? err.message : String(err);
      } catch (restoreError) {
        view.state = "failed";
        view.error = t("tuning.restoreFailed", { error: restoreError instanceof Error ? restoreError.message : String(restoreError) });
      }
    }
  }

  private async resolve(req: Exclude<DownloadRequest, { vision: string }>): Promise<PendingDownload> {
    if ("catalog" in req) {
      const entry = CATALOG.find((e) => modelId(e.file) === req.catalog);
      if (!entry) throw new Error(t("engine.error.missing"));
      const { name, license, repo, commit, file, size, sha256, projector } = entry;
      return { name, license, repo, commit, file, size, sha256, ...(projector && { projector }) };
    }
    if ("resume" in req) {
      const pending = this.store.pending();
      if (!pending) throw new Error(t("engine.error.missing"));
      return pending;
    }
    // A repository the user picked: read it again here rather than trust
    // anything the window sent back.
    const result = await inspectRepo(req.repo, memoryBudget(this.opts.totalMemory), this.opts.hub);
    if (!result.ok) throw new Error(t(`engine.search.reason.${result.reason}`));
    return { ...result.source, name: result.name, license: result.license };
  }

  private maxContext(m: InstalledModel): number | null {
    const path = this.store.pathOf(m);
    return this.shapeOf(path).context;
  }

  private shapeOf(path: string): ModelShape {
    if (!this.shapes.has(path)) this.shapes.set(path, modelShape(path));
    return this.shapes.get(path)!;
  }

  /** What loading takes before the context: the weights, plus the vision part when it's there. */
  private weightsOf(m: InstalledModel): number {
    const projector = this.store.projectorPathOf(m);
    let extra = 0;
    try {
      if (projector) extra = statSync(projector).size;
    } catch {
      // Counted as nothing: the estimate is a guide, not a gate.
    }
    return m.size + extra;
  }

  /** Longer than the model was trained for gives poor answers; when the file does not say, no more than the default. */
  private allowedContext(m: InstalledModel): number {
    return this.maxContext(m) ?? contextFor(this.opts.totalMemory);
  }

  private contextOf(m: InstalledModel): number {
    return Math.min(m.context ?? contextFor(this.opts.totalMemory), this.allowedContext(m));
  }

  private changed(): void {
    this.opts.onChange(this.view());
  }
}

/**
 * The first few rows are what most people look at: one per maker there, and
 * not the maker of the recommendation above them, so the choice is a real
 * one. The rest follow by likes.
 */
function varied<T extends { maker: string }>(items: T[], avoid: string): T[] {
  const first: T[] = [];
  const makers = new Set([avoid.toLowerCase()]);
  for (const item of items) {
    if (makers.has(item.maker.toLowerCase())) continue;
    makers.add(item.maker.toLowerCase());
    first.push(item);
  }
  return [...first, ...items.filter((item) => !first.includes(item))];
}

/** A catalogue model's vision part, known without asking the hub. */
function catalogProjector(m: ModelSource): ProjectorSource | undefined {
  return CATALOG.find((e) => e.repo === m.repo && e.commit === m.commit && e.file === m.file)?.projector;
}

/** The vision part as a download of its own: same repository, same commit. */
function projectorSource(model: ModelSource, p: ProjectorSource): ModelSource {
  return { repo: model.repo, commit: model.commit, file: p.file, size: p.size, sha256: p.sha256 };
}

function catalogView(e: CatalogEntry): CatalogView {
  return { id: modelId(e.file), name: displayName(e.file, e.name), size: e.size, license: e.license };
}

function formatGB(bytes: number): string {
  return `${(bytes / 1e9).toFixed(1)} GB`;
}
