import type { ModelsDecision, ModelsMemoryView, ResidentId } from "../../shared/ipc.js";
import type { MemoryReader } from "./memory.js";

/**
 * One place that decides about memory for Vunemi's local models: the
 * context a chat-model launch gets, and which idle servers go when macOS
 * runs short. Nothing busy is ever stopped: not a running task, not a
 * meeting being recorded. One decision at a time.
 */

/** A model server the manager may measure and stop. */
export interface Resident {
  id: ResidentId;
  /** True while it must not be stopped. */
  busy(): boolean;
  /** The running process, or null when nothing is loaded. */
  pid(): number | null;
  /** Bytes of the model file the process maps: its footprint leaves them out. */
  mapped(): number;
  /** When it last did work, as a time in milliseconds; null when it has not yet. */
  usedAt?(): number | null;
  unload(): Promise<void>;
}

export interface FitResult {
  context: number;
  tight: boolean;
  fallback?: number;
  memory?: { available: number; required: number; pressure: number | null };
}

export interface FitRequest {
  /** Only the primary chat can use the bounded macOS context policy. */
  chat?: boolean;
  growingFrom?: number;
  wanted: number;
  /** Bytes a launch with this context takes (memory.ts, need). */
  need: (context: number) => number;
  /** The resident this launch replaces: its memory comes back before the new one loads. */
  replacing?: ResidentId;
}

/** Unloaded first when room is needed; the chat model last. */
const ORDER: ResidentId[] = ["meaning", "voice", "chat"];
const HELPERS: ResidentId[] = ["meaning", "voice"];
/** The shortest context the chat model is opened with. */
export const FLOOR_CONTEXT = 8_192;
const WATCH_MS = 15_000;
/**
 * A warning leaves the chat model alone this long after its last task.
 * Between two messages of a conversation it is not running, yet unloading
 * it there made the next message load the model and read the whole
 * conversation again; measured live, a warning came seconds after a first
 * answer. Critical still takes it at once.
 */
export const IN_USE_MS = 5 * 60_000;

/** The wanted context, then halves of it, ending at the floor. */
export function candidates(wanted: number): number[] {
  if (wanted <= FLOOR_CONTEXT) return [wanted];
  const out = [wanted];
  for (let c = Math.floor(wanted / 2); c > FLOOR_CONTEXT; c = Math.floor(c / 2)) out.push(c);
  out.push(FLOOR_CONTEXT);
  return out;
}

/** A decision before it is stamped with its time. */
type Decision = { kind: "unloaded"; ids: ResidentId[] } | { kind: "lowered"; context: number; wanted: number };

export class ModelManager {
  private readonly residents = new Map<ResidentId, Resident>();
  private last: ModelsDecision | null = null;
  /** The previous reading was a warning: a second one also takes the idle chat model. */
  private warned = false;
  private queue: Promise<unknown> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly opts: { reader: MemoryReader; totalMemory: number; now?: () => number }) {}

  register(r: Resident): void {
    this.residents.set(r.id, r);
  }

  /** The context the chat model can open with, after the room idle helpers give. */
  fit(req: FitRequest): Promise<FitResult> {
    return this.serial(async () => {
      const macChat = !!req.chat && !!this.opts.reader.rss;
      const pressure = macChat ? await this.opts.reader.pressure() : null;
      // Never restart a working server to grow its cache under pressure.
      if (req.growingFrom && macChat && pressure !== 1)
        return { context: req.growingFrom, tight: false };
      let free = await this.free(req.replacing);
      if (req.growingFrom && macChat && free === null)
        return { context: req.growingFrom, tight: false };
      if (free === null || req.need(req.wanted) <= free) return { context: req.wanted, tight: false };
      if ((await this.unloadIdle(HELPERS)).length > 0) free = (await this.free(req.replacing)) ?? free;
      const lengths = candidates(req.wanted);
      const fits = (bytes: number) => lengths.find(c => req.need(c) <= bytes);
      let context = fits(free);
      let level = pressure;
      const required = req.need(req.wanted);
      // vm_stat is an estimate. Only tolerate a small KV difference on a
      // large Mac. At the floor try at most one intermediate allocation,
      // retaining the original fitting size as the memory-error fallback.
      const limit = Math.min(1024 ** 3, required * 0.03);
      if (macChat && !req.replacing && pressure === 1 && this.opts.totalMemory >= 64 * 1024 ** 3 &&
          required <= this.opts.totalMemory * 0.6 && context && context < req.wanted &&
          (required - req.need(context) <= limit ||
           (context === FLOOR_CONTEXT && req.wanted >= 65536 && req.need(32768) - free <= limit))) {
        await new Promise(resolve => setTimeout(resolve, 150));
        const again = await this.free();
        level = await this.opts.reader.pressure();
        if (again !== null) {
          const stable = again >= free - 128 * 1024 ** 2;
          free = again;
          context = fits(free);
          if (level === 1 && stable && context === FLOOR_CONTEXT && req.wanted >= 65536 &&
              req.need(32768) > req.need(context) && req.need(32768) - req.need(context) <= limit) {
            this.decide({kind:"lowered", context:32768, wanted:req.wanted});
            return {context:32768, tight:false, fallback:context,
              memory:{available:free, required, pressure:level}};
          }
          if (level === 1 && stable && context && context >= 16384 && context < req.wanted &&
              required - req.need(context) <= limit) {
            return { context: req.wanted, tight: false, fallback: context,
              memory: { available: free, required, pressure: level } };
          }
        }
      }
      const tight = context === undefined;
      context ??= Math.min(req.wanted, FLOOR_CONTEXT);
      if (context < req.wanted && (!req.growingFrom || context > req.growingFrom))
        this.decide({ kind: "lowered", context, wanted: req.wanted });
      return { context, tight, ...(macChat && (tight || context < req.wanted) &&
        { memory: { available: free, required, pressure: level } }) };
    });
  }

  /** One reading of macOS's memory pressure. */
  tick(): Promise<void> {
    return this.serial(async () => {
      if (![...this.residents.values()].some((r) => r.pid() !== null)) {
        this.warned = false;
        return;
      }
      const level = await this.opts.reader.pressure();
      if (level === null) return;
      if (level >= 4) await this.unloadIdle(ORDER);
      else if (level >= 2) await this.unloadIdle(this.warned ? ORDER : HELPERS, true);
      this.warned = level >= 2;
    });
  }

  /** Reads the pressure every 15 seconds; a reading with no model loaded asks macOS nothing. */
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick().catch(() => {}), WATCH_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async view(): Promise<ModelsMemoryView> {
    const residents = await Promise.all(
      ORDER.map(async (id) => {
        const r = this.residents.get(id);
        const pid = r?.pid() ?? null;
        if (!r || pid === null) return { id, loaded: false, bytes: null };
        const own = await this.opts.reader.footprint(pid);
        return { id, loaded: true, bytes: own === null ? null : own + r.mapped() };
      }),
    );
    return { total: this.opts.totalMemory, available: await this.opts.reader.available(), residents, last: this.last };
  }

  private async free(replacing?: ResidentId): Promise<number | null> {
    const available = await this.opts.reader.available();
    if (available === null) return null;
    const r = replacing ? this.residents.get(replacing) : undefined;
    const pid = r?.pid() ?? null;
    if (!r || pid === null) return available;
    const rss = await this.opts.reader.rss?.(pid);
    if (this.opts.reader.rss && (rss == null || r.pid() !== pid)) return available;
    const estimate = ((await this.opts.reader.footprint(pid)) ?? 0) + r.mapped();
    return rss == null ? available + estimate : Math.min(this.opts.totalMemory, available + Math.min(rss, estimate));
  }

  /** `spareRecent` keeps a chat model that worked in the last few minutes. */
  private async unloadIdle(ids: ResidentId[], spareRecent = false): Promise<ResidentId[]> {
    const done: ResidentId[] = [];
    for (const id of ids) {
      const r = this.residents.get(id);
      if (!r || r.pid() === null || r.busy()) continue;
      const used = id === "chat" && spareRecent ? (r.usedAt?.() ?? null) : null;
      if (used !== null && (this.opts.now ?? Date.now)() - used < IN_USE_MS) continue;
      try {
        await r.unload();
        done.push(id);
      } catch (err) {
        console.error(`[vunemi] could not unload ${id}:`, err);
      }
    }
    if (done.length > 0) this.decide({ kind: "unloaded", ids: done });
    return done;
  }

  private decide(d: Decision): void {
    this.last = { ...d, at: (this.opts.now ?? Date.now)() };
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => {});
    return next;
  }
}
