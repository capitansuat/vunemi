// Keep a digest of the latest accessibility observation, never the window text.
// Snapshot IDs change on every read even when the user-visible controls do not.
export class ScreenProgress {
  private view = "";
  private action = "";
  private count = 0;

  async observe(tool:string, raw:string) {
    let state: unknown;
    if (tool === "desktop_background_describe") {
      try {
        const {windowId,windowTitle,bundleId,targets,text} = JSON.parse(raw);
        if (!Array.isArray(targets)) return this.reset();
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
