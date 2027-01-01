// Keep a digest of the latest accessibility observation, never the window text.
// Snapshot IDs change on every read even when the user-visible controls do not.
export class ScreenProgress {
  // A model can guess a ref even when two controls have the same label.
  // Retain only the conflicting snapshot/ref pairs, not their labels.
  private readonly ambiguous = new Set<string>();

  ambiguousPress(key: string) { return this.ambiguous.has(key); }

  private indexButtons(snapshotId: unknown, targets: unknown[]) {
    if (typeof snapshotId !== "string" || !snapshotId || snapshotId.length > 200) return;
    const first = new Map<string, string>();
    for (const value of targets) {
      if (!value || typeof value !== "object") continue;
      const t = value as Record<string, unknown>;
      if (!Number.isSafeInteger(t.ref) || typeof t.label !== "string" || t.enabled === false ||
          !Array.isArray(t.backgroundActions) || !t.backgroundActions.includes("press")) continue;
      const label = t.label.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();
      const key = JSON.stringify([snapshotId,t.ref]);
      const prior = first.get(label);
      if (prior && prior !== key) {
        this.ambiguous.add(prior);
        this.ambiguous.add(key);
      } else first.set(label, key);
    }
  }

  // Independent of the rotating view digest. A lost acknowledgement must
  // not turn a replay of the same AX press into a second physical input.
  private readonly presses = new Set<string>();

  pressKey(tool: string, args: Record<string,unknown>): string | undefined {
    if ((tool !== "desktop_background_click" && tool !== "desktop_click") || typeof args.snapshotId !== "string" ||
        !args.snapshotId || !Number.isSafeInteger(args.ref)) return;
    return JSON.stringify([args.snapshotId, args.ref]);
  }

  attempted(key: string) { return this.presses.has(key); }
  markAttempt(key: string) { this.presses.add(key); }

  private view = "";
  private action = "";
  private count = 0;

  async observe(tool:string, raw:string) {
    let state: unknown;
    if (tool === "desktop_background_describe") {
      try {
        const {snapshotId,windowId,windowTitle,bundleId,targets,text} = JSON.parse(raw);
        if (!Array.isArray(targets)) return this.reset();
        this.indexButtons(snapshotId,targets);
        state = [tool,bundleId,windowId,windowTitle,text,targets.map((t:Record<string,unknown>) =>
          [t.role,t.label,t.value,t.enabled,t.selected,t.backgroundActions])];
      } catch { this.reset(); return; }
    } else if (tool === "desktop_describe") {
      const [identity, ...lines]=raw.split("\n\nSince the last look:")[0]!.split("\n");
      if (/\(\d+ lines\):$/.test(lines[0]??"")) lines.shift();
      state = [tool,identity!.replace(/^snapshotId=[^;]+; /,""),lines.join("\n")];
    } else if (tool==="desktop_click" || tool==="desktop_key" || tool==="desktop_type") {
      const tree=raw.split("\nCurrent tree (use only these refs):\n")[1];
      if (!tree) return this.reset();
      state=["desktop_describe",raw.split("\n")[0]!.replace(/^snapshotId=[^;]+; /,""),tree];
    } else return;
    const digest = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(state)));
    const next = new Uint8Array(digest).join(",");
    if (next !== this.view) this.reset();
    this.view = next;
  }

  reset() { this.action = this.view = ""; this.count = 0; }

  // Called after policy, approval and registration checks. Only actual input
  // attempts count. A different control, window or visible result resets it.
  blocked(tool:string,args:Record<string,unknown>) {
    if (!this.view || !["desktop_click","desktop_background_click","desktop_key"].includes(tool)) return false;
    const key = JSON.stringify([tool,args.app,args.windowId,args.ref,args.label,args.key,args.combo,args.modifiers,args.double]);
    this.count = this.action === key ? this.count + 1 : 1;
    this.action = key;
    return this.count > 2;
  }
}
