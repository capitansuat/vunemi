/** Local-test diagnostics only. No input object or arbitrary string is retained. */
const kinds = ["app", "workspace", "pane", "toolbar", "sample", "mount", "clear", "os-resize", "unknown", "tab-close", "tab-destroyed", "host-closed"] as const;
type Kind = typeof kinds[number];
type Event = {
  phase: "begin" | "commit" | "lifecycle";
  reason: { kind: Kind; fields?: number[] };
  epoch: number;
  accepted?: boolean;
  sameBounds?: boolean;
  active?: boolean;
};
function sanitize(input: unknown): Event | null {
  try {
    if (!input || typeof input !== "object" || Array.isArray(input)) return null;
    const value = input as Record<string, unknown>;
    const phase = value.phase, epoch = value.epoch;
    if ((phase !== "begin" && phase !== "commit" && phase !== "lifecycle") || !Number.isSafeInteger(epoch)) return null;
    const reason = value.reason;
    const source = reason && typeof reason === "object" && !Array.isArray(reason) ? reason as Record<string, unknown> : {};
    const rawKind = source.kind;
    const kind: Kind = kinds.find(candidate => candidate === rawKind) ?? "unknown";
    const result: Event = { phase, reason: { kind }, epoch: epoch as number };
    const rawFields = source.fields;
    if (Array.isArray(rawFields)) {
      const fields: number[] = [];
      // Bound input work as well as retained output; never traverse arbitrary arrays.
      for (let i = 0; i < Math.min(rawFields.length, 64) && fields.length < 16; i++) {
        const field: unknown = rawFields[i];
        if (typeof field === "number" && Number.isInteger(field) && field >= 0 && field <= 31) fields.push(field);
      }
      result.reason.fields = fields;
    }
    for (const flag of ["accepted", "sameBounds", "active"] as const) {
      const state = value[flag];
      if (typeof state === "boolean") result[flag] = state;
    }
    return result;
  } catch {
    return null; // Untrusted getters/proxies cannot interfere with browser layout.
  }
}
const increment = (count: number): number => Math.min(Number.MAX_SAFE_INTEGER, count + 1);
export class NativeLayoutDiagnostics {
  private readonly events: Event[] = [];
  private readonly counters = {
    begin: 0, commit: 0, lifecycle: 0,
    reasons: { app: 0, workspace: 0, pane: 0, toolbar: 0, sample: 0, mount: 0, clear: 0, "os-resize": 0, unknown: 0, "tab-close": 0, "tab-destroyed": 0, "host-closed": 0 },
  };
  private pending: object | null = null;
  private dirty = false;
  private readonly now: () => number;
  private readonly schedule: (callback: () => void) => void;
  constructor(private readonly write: (snapshot: unknown) => void, options?: { now?: () => number; schedule?: (callback: () => void) => void }) {
    this.now = options?.now ?? Date.now;
    this.schedule = options?.schedule ?? (callback => { setTimeout(callback, 500).unref(); });
  }
  record(event: unknown): void {
    const clean = sanitize(event);
    if (!clean) return;
    if (this.events.length === 64) this.events.shift();
    this.events.push(clean);
    this.counters[clean.phase] = increment(this.counters[clean.phase]);
    this.counters.reasons[clean.reason.kind] = increment(this.counters.reasons[clean.reason.kind]);
    this.dirty = true;
    if (this.pending) return;
    const token = {};
    this.pending = token;
    try {
      this.schedule(() => { if (this.pending === token) this.flush(); });
    } catch {
      this.pending = null; // Manual flush or a subsequent record may retry scheduling.
    }
  }
  flush(): void {
    this.pending = null;
    if (!this.dirty) return;
    this.dirty = false;
    try {
      const time = this.now();
      const snapshot = {
        schemaVersion: 1,
        timestamp: typeof time === "number" && Number.isFinite(time) ? time : 0,
        counters: { ...this.counters, reasons: { ...this.counters.reasons } },
        events: this.events.map(event => ({ ...event, reason: { ...event.reason, ...(event.reason.fields ? { fields: [...event.reason.fields] } : {}) } })),
      };
      this.write(snapshot);
    } catch {
      // Diagnostics must never break layout, including clock or output failures.
    }
  }
}
