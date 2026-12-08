/**
 * Everything the agent does to a page, written once against a CDP session.
 *
 * Elements are addressed by `backendDOMNodeId` — the refs that the outline
 * prints — and clicks are real compositor-level mouse events at the
 * element's on-screen centre, so they behave like a person's click.
 *
 * `Runtime.enable` is deliberately never called: sites use its side effects
 * to detect automation, and `Runtime.evaluate` works without it.
 */

import { createHash } from "node:crypto";
import { outline, type AXNode } from "@vunemi/perception";
import type { BoundAction, PageState } from "./bound-actions.js";
import type { CdpSession } from "./cdp.js";
import { closedFrame } from "./frames.js";
import { CONTENT_SCRIPT, markdownOf, type ContentNode, type Reader } from "./main-content.js";

/** Thrown for failures the model should read and route around. */
export class PageActionError extends Error {
  override name = "PageActionError";
}

/** Where the agent is about to act, for drawing its cursor. Coordinates are viewport CSS px. */
export type PointerEvent =
  | { kind: "click"; x: number; y: number }
  | { kind: "type"; x: number; y: number; text: string }
  | { kind: "key"; key: string };

/** How deep frames inside frames are followed. */
const MAX_FRAME_DEPTH = 4;

// Where the password, card and one-time-code fields are drawn: in the
// document and in every frame of it that it can reach (same origin), since a
// sign-in form often lives in an iframe. Each is [left, top, width, height].
const SENSITIVE_RECTS = `(() => {
  const sensitive = 'input[type=password], [autocomplete^="cc-"], [autocomplete="one-time-code"], [autocomplete="current-password"], [autocomplete="new-password"]';
  const out = [];
  const visit = (doc, dx, dy, depth) => {
    for (const el of doc.querySelectorAll(sensitive)) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      out.push([dx + r.left, dy + r.top, r.width, r.height]);
    }
    if (depth >= ${MAX_FRAME_DEPTH}) return;
    for (const f of doc.querySelectorAll("iframe, frame")) {
      let inner = null;
      try { inner = f.contentDocument; } catch (e) {}
      if (!inner) continue;
      const r = f.getBoundingClientRect();
      const cs = getComputedStyle(f);
      visit(inner, dx + r.left + f.clientLeft + parseFloat(cs.paddingLeft), dy + r.top + f.clientTop + parseFloat(cs.paddingTop), depth + 1);
    }
  };
  visit(document, 0, 0, 0);
  return out;
})()`;

/**
 * Covers them with black boxes that nothing can click. The boxes go on the
 * top page, over where each field is drawn, so a frame's own scripts never
 * see them.
 */
const maskScript = (rects: number[][]): string => `(() => {
  for (const [x, y, w, h] of ${JSON.stringify(rects)}) {
    const box = document.createElement("div");
    box.setAttribute("data-vunemi-mask", "");
    box.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;background:#000;left:" + x + "px;top:" + y + "px;width:" + w + "px;height:" + h + "px";
    document.documentElement.appendChild(box);
  }
  return true;
})()`;
const UNMASK_SENSITIVE = `(() => { for (const el of document.querySelectorAll("[data-vunemi-mask]")) el.remove(); return true; })()`;

export class PageDriver {
  /**
   * Called just before each input, and awaited, so a UI can show the agent's
   * cursor arriving before the click lands. Optional; failures are ignored.
   */
  pointer: ((p: PointerEvent) => Promise<void> | void) | null = null;
  strictCapture?:()=>Promise<Buffer>;
  strictRegionCapture?:(region:{x:number;y:number;width:number;height:number})=>Promise<Buffer>;
  private mainFrameId: string | null = null;
  private loading = false;
  private readonly loadWaiters = new Set<() => void>();
  /** The frames from other sites on the page, by the id of their session. */
  private readonly outer = new Map<string, OuterFrame>();
  /** The refs given to elements in those frames: their own node ids restart in every process. */
  private readonly frameRefs = new Map<number, { frame: OuterFrame; node: number }>();
  private readonly frameRefIds = new Map<string, number>();
  private nextFrameRef = FRAME_REF_BASE;
  /** The page's own refs when it was last read: a ref into a frame is never one of them. */
  private pageRefs: ReadonlyMap<number, unknown> = new Map();
  /** Vunemi's own world in each frame, by session and frame id (see world). */
  private readonly worlds = new Map<CdpSession, Map<string, number>>();

  private constructor(private readonly s: CdpSession) {}

  static async attach(session: CdpSession): Promise<PageDriver> {
    const d = new PageDriver(session);
    session.on("Page.frameStartedLoading", (p) => {
      if ((p as { frameId: string }).frameId === d.mainFrameId) d.loading = true;
    });
    // A document's worlds go with it: the next read makes them again.
    session.on("Page.frameNavigated", (p) => d.worlds.get(session)?.delete((p as { frame: { id: string } }).frame.id));
    session.on("Page.loadEventFired", () => {
      d.loading = false;
      for (const w of d.loadWaiters) w();
      d.loadWaiters.clear();
    });
    await Promise.all([session.send("Page.enable"), session.send("Accessibility.enable")]);
    const { frameTree } = await session.send<{ frameTree: { frame: { id: string } } }>("Page.getFrameTree");
    d.mainFrameId = frameTree.frame.id;
    await d.watch(session, null);
    return d;
  }

  /**
   * Follows the frames from other sites under a session. Each runs in a
   * process of its own and gets a session of its own, and may hold more of
   * them. Where the host cannot hand out such sessions, nothing is followed.
   */
  private async watch(s: CdpSession, parent: OuterFrame | null): Promise<void> {
    if (!s.child) return;
    const attached = s.on("Target.attachedToTarget", (p) => {
      const { sessionId, targetInfo } = p as { sessionId: string; targetInfo: { targetId: string; type: string } };
      if (targetInfo.type !== "iframe") return;
      const frame: OuterFrame = { id: targetInfo.targetId, s: s.child!(sessionId), parent, off: [] };
      this.outer.set(sessionId, frame);
      void this.watch(frame.s, frame);
    });
    const detached = s.on("Target.detachedFromTarget", (p) => {
      const gone = this.outer.get((p as { sessionId: string }).sessionId);
      if (gone) this.forget(gone);
    });
    parent?.off.push(attached, detached);
    await s.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }).catch(() => undefined);
  }

  /** A frame that left the page, with the frames in it and the refs into them. */
  private forget(gone: OuterFrame): void {
    const within = (f: OuterFrame | null): boolean => f !== null && (f === gone || within(f.parent));
    for (const [id, frame] of this.outer) {
      if (!within(frame)) continue;
      this.outer.delete(id);
      for (const off of frame.off.splice(0)) off();
    }
    for (const [ref, at] of this.frameRefs) {
      if (!within(at.frame)) continue;
      this.frameRefs.delete(ref);
      this.frameRefIds.delete(`${at.frame.id}:${at.node}`);
    }
  }

  /** The ref of a node in a frame from another site: the same one every time it is seen. */
  private refFor(frame: OuterFrame, node: number): number {
    const key = `${frame.id}:${node}`;
    let ref = this.frameRefIds.get(key);
    if (ref === undefined) {
      while (this.pageRefs.has(this.nextFrameRef)) this.nextFrameRef++;
      ref = this.nextFrameRef++;
      this.frameRefIds.set(key, ref);
      this.frameRefs.set(ref, { frame, node });
    }
    return ref;
  }

  /** The session a ref's element lives in, and its node id there. */
  private at(ref: number): { s: CdpSession; node: number; frame: OuterFrame | null } {
    const inner = this.frameRefs.get(ref);
    return inner ? { s: inner.frame.s, node: inner.node, frame: inner.frame } : { s: this.s, node: ref, frame: null };
  }

  /** The <iframe> element a frame from another site is shown in, in the document around it. */
  private owner(frame: OuterFrame): Promise<number | null> {
    return (frame.parent?.s ?? this.s)
      .send<{ backendNodeId: number }>("DOM.getFrameOwner", { frameId: frame.id })
      .then((r) => r.backendNodeId, () => null);
  }

  /** Whether a frame is one the agent does not read (see frames.ts). One that cannot say where it is from is not read either. */
  private closed(frame: OuterFrame): Promise<boolean> {
    return frame.s
      .send<{ frameTree: { frame: { url: string } } }>("Page.getFrameTree")
      .then((r) => closedFrame(r.frameTree.frame.url) !== null, () => true);
  }

  /**
   * Where a frame from another site is drawn. A frame reports positions from
   * its own top left corner; the page's clicks need them from the page's. One
   * entry per frame on the way in, outermost first: the <iframe> element, the
   * session of the document it is in, and where its content starts on the page.
   */
  private async place(frame: OuterFrame): Promise<{ s: CdpSession; owner: number; x: number; y: number }[]> {
    const chain: OuterFrame[] = [];
    for (let f: OuterFrame | null = frame; f; f = f.parent) chain.unshift(f);
    const levels: { s: CdpSession; owner: number; x: number; y: number }[] = [];
    let x = 0;
    let y = 0;
    for (const f of chain) {
      const s = f.parent?.s ?? this.s;
      const owner = await this.owner(f);
      const content = owner === null ? null : await s
        .send<{ model: { content: number[] } }>("DOM.getBoxModel", { backendNodeId: owner })
        .then((r) => r.model.content, () => null);
      if (owner === null || !content || area(content) <= 1) throw new PageActionError("That frame is not shown on the page now. Call page_describe to get fresh refs.");
      x += Math.min(content[0]!, content[2]!, content[4]!, content[6]!);
      y += Math.min(content[1]!, content[3]!, content[5]!, content[7]!);
      levels.push({ s, owner, x, y });
    }
    return levels;
  }

  // -- reading -------------------------------------------------------------

  async location(): Promise<{ url: string; title: string }> {
    return this.evaluate<{ url: string; title: string }>("({ url: location.href, title: document.title })");
  }

  /** Main-document, exact backend ref readback. Values are transient and never persisted in receipts. */
  async fieldOutcome(ref:number):Promise<{value:string;label?:string}|null>{
    if(this.at(ref).frame||await this.ownerField(ref))return null;
    return this.callOn(ref,`function(){
      if(!this.isConnected||this.ownerDocument!==document||this.ownerDocument.defaultView!==top)return null;
      if(this.tagName==='SELECT'){if(this.multiple||this.selectedOptions.length!==1)return null;return {value:this.value,label:this.selectedOptions[0].label};}
      if(this.tagName==='TEXTAREA')return {value:this.value};
      if(this.tagName==='INPUT'&&!['password','hidden','file','checkbox','radio','submit','button','image','reset'].includes(this.type))return {value:this.value};
      return null;
    }`);
  }

  /**
   * The page's accessibility tree, with the tree of each frame in it hung
   * under its <iframe>. Chromium hands out one frame's tree at a time, and
   * many sites keep what matters in a frame: PeopleSoft draws its menu and
   * every classic page in one. A frame the page doesn't show has no place in
   * the tree and is left out.
   *
   * A frame from another site (a consent banner, an embedded form, a payment
   * widget) runs in a process of its own. Its tree comes through its own
   * session, and its elements get refs of the driver's making, since node
   * ids are only unique within a process.
   */
  async axNodes(): Promise<AXNode[]> {
    const budget = { frames: MAX_FRAMES };
    const page = await this.tree(this.s, budget);
    this.pageRefs = page.byRef;
    // A page that has made enough nodes to reach a ref given to a frame's element takes it back.
    for (const ref of page.byRef.keys()) {
      const taken = this.frameRefs.get(ref);
      if (!taken) continue;
      this.frameRefs.delete(ref);
      this.frameRefIds.delete(`${taken.frame.id}:${taken.node}`);
    }
    const seen = new Set<number>();
    const hang = async (parent: OuterFrame | null, into: Map<number, AXNode>, depth: number): Promise<void> => {
      if (depth > MAX_FRAME_DEPTH) return;
      for (const frame of [...this.outer.values()]) {
        if (frame.parent !== parent) continue;
        if (budget.frames-- <= 0) return;
        // One with no box on the page (a tracker's, mostly) is left out, as one the page hides is.
        const owner = await this.place(frame).then((levels) => levels.at(-1)!.owner, () => null);
        const host = owner === null ? undefined : into.get(owner);
        if (!host || (await this.closed(frame))) continue;
        const sub = await this.tree(frame.s, budget).catch(() => null);
        if (!sub?.nodes.length) continue;
        const id = (x: string) => `${frame.id}/${x}`;
        const own = new Set(sub.nodes.map((n) => n.nodeId));
        const root = sub.nodes.find((n) => n.parentId === undefined || !own.has(n.parentId));
        if (!root) continue;
        const copies = new Map<number, AXNode>();
        for (const n of sub.nodes) {
          const copy: AXNode = { ...n, nodeId: id(n.nodeId) };
          if (n.childIds) copy.childIds = n.childIds.map(id);
          if (n === root) copy.parentId = host.nodeId;
          else if (n.parentId !== undefined) copy.parentId = id(n.parentId);
          if (n.backendDOMNodeId !== undefined) {
            copy.backendDOMNodeId = this.refFor(frame, n.backendDOMNodeId);
            seen.add(copy.backendDOMNodeId);
            copies.set(n.backendDOMNodeId, copy);
          }
          page.nodes.push(copy);
        }
        host.childIds = [...(host.childIds ?? []), id(root.nodeId)];
        await hang(frame, copies, depth + 1);
      }
    };
    await hang(null, page.byRef, 1);
    // A frame that redraws itself for hours leaves refs to nodes long gone.
    if (this.frameRefs.size > MAX_FRAME_REFS) {
      for (const [ref, at] of this.frameRefs) {
        if (seen.has(ref)) continue;
        this.frameRefs.delete(ref);
        this.frameRefIds.delete(`${at.frame.id}:${at.node}`);
      }
    }
    return page.nodes;
  }

  /** One process's tree: a document and the frames of its own site in it, each hung under its <iframe>. */
  private async tree(s: CdpSession, budget: { frames: number }): Promise<{ nodes: AXNode[]; byRef: Map<number, AXNode> }> {
    const { nodes } = await s.send<{ nodes: AXNode[] }>("Accessibility.getFullAXTree");
    const { frameTree } = await s.send<{ frameTree: FrameTree }>("Page.getFrameTree");
    const byRef = new Map<number, AXNode>();
    for (const n of nodes) if (n.backendDOMNodeId !== undefined) byRef.set(n.backendDOMNodeId, n);
    const visit = async (tree: FrameTree, depth: number): Promise<void> => {
      if (depth > MAX_FRAME_DEPTH) return;
      for (const child of tree.childFrames ?? []) {
        if (budget.frames-- <= 0) return;
        const frameId = child.frame.id;
        const host = await s
          .send<{ backendNodeId: number }>("DOM.getFrameOwner", { frameId })
          .then((r) => byRef.get(r.backendNodeId), () => undefined);
        if (!host) continue;
        const sub = await s
          .send<{ nodes: AXNode[] }>("Accessibility.getFullAXTree", { frameId })
          .then((r) => r.nodes, () => null);
        if (!sub?.length) continue;
        // Node ids restart in every frame; refs (backend node ids) don't.
        const id = (x: string) => `${frameId}:${x}`;
        const own = new Set(sub.map((n) => n.nodeId));
        const root = sub.find((n) => n.parentId === undefined || !own.has(n.parentId));
        if (!root) continue;
        for (const n of sub) {
          const copy: AXNode = { ...n, nodeId: id(n.nodeId) };
          if (n.childIds) copy.childIds = n.childIds.map(id);
          if (n === root) copy.parentId = host.nodeId;
          else if (n.parentId !== undefined) copy.parentId = id(n.parentId);
          nodes.push(copy);
          if (copy.backendDOMNodeId !== undefined) byRef.set(copy.backendDOMNodeId, copy);
        }
        host.childIds = [...(host.childIds ?? []), id(root.nodeId)];
        await visit(child, depth + 1);
      }
    };
    await visit(frameTree, 1);
    return { nodes, byRef };
  }

  /** Visible text of the page and of the frames it shows (hidden elements excluded by innerText). */
  async readText(maxChars: number): Promise<{ url: string; title: string; text: string; truncated: number }> {
    const r = await this.evaluate<{ url: string; title: string; text: string }>(
      `({ url: location.href, title: document.title, text: (${FRAMES_TEXT})(document, 0) })`,
    );
    return { ...r, ...cut(`${r.text}${await this.outerFramesText()}`, maxChars) };
  }

  /**
   * The page's main content as Markdown (main-content.ts), and its whole
   * visible text as readText gives it, in one evaluate of the page.
   */
  async readContent(maxChars: number): Promise<{ url: string; title: string; reader: Reader; markdown: string; whole: string; truncated: number }> {
    const r = await this.evaluate<{ url: string; title: string; reader: Reader; tree: ContentNode[]; whole: string }>(
      `(() => { const c = (${CONTENT_SCRIPT})(document); return { url: location.href, title: document.title, reader: c.reader, tree: c.tree, whole: (${FRAMES_TEXT})(document, 0) }; })()`,
    );
    const whole = cut(`${r.whole}${await this.outerFramesText()}`, maxChars);
    return { url: r.url, title: r.title, reader: r.reader, markdown: markdownOf(r.tree), whole: whole.text, truncated: whole.truncated };
  }

  /** After the page's own text, that of each frame from another site it shows. */
  private async outerFramesText(): Promise<string> {
    let out = "";
    let left = MAX_FRAMES;
    for (const frame of [...this.outer.values()]) {
      if (left-- <= 0) break;
      try {
        if (await this.closed(frame)) continue;
        await this.place(frame);
        const inner = (await evaluateIn<string>(frame.s, `(${FRAMES_TEXT})(document, 0)`)).trim();
        if (inner) out += `\n\n${inner}`;
      } catch {
        // Not shown, or gone while it was being read.
      }
    }
    return out;
  }

  /**
   * A JPEG of what the tab shows, and nothing beyond it. Fields that hold a
   * password, card, or one-time code are covered in black first and
   * uncovered right after, so the picture never carries them.
   */
  async screenshot(timeoutMs = 10_000, capture?: () => Promise<Buffer>): Promise<Buffer> {
    const rects = await this.evaluate<number[][]>(SENSITIVE_RECTS).then((r) => (Array.isArray(r) ? r : []));
    // Every frame from another site too, the ones the agent does not read included.
    for (const frame of [...this.outer.values()]) {
      try {
        const origin = (await this.place(frame)).at(-1)!;
        const inner = await evaluateIn<number[][]>(frame.s, SENSITIVE_RECTS);
        for (const [x, y, w, h] of Array.isArray(inner) ? inner : []) rects.push([origin.x + x!, origin.y + y!, w!, h!]);
      } catch {
        // Not shown: nothing of it is in the picture.
      }
    }
    await this.evaluate(maskScript(rects));
    try {
      const shot = capture
        ? capture()
        : this.s.send<{ data: string }>("Page.captureScreenshot", { format: "jpeg", quality: 70, captureBeyondViewport: false })
          .then((r) => Buffer.from(r.data, "base64"));
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new PageActionError("The page didn't produce a picture in time.")), timeoutMs);
      });
      try {
        return await Promise.race([shot, late]);
      } finally {
        clearTimeout(timer);
      }
    } finally {
      await this.evaluate(UNMASK_SENSITIVE).catch(() => undefined);
    }
  }

  // -- navigation ----------------------------------------------------------

  async navigate(url: string): Promise<void> {
    this.loading = true;
    const r = await this.s.send<{ errorText?: string }>("Page.navigate", { url });
    if (r.errorText) {
      this.loading = false;
      throw new PageActionError(`Could not load ${url}: ${r.errorText}`);
    }
    await this.waitForLoad(15_000);
  }

  async back(): Promise<boolean> {
    const h = await this.s.send<{ currentIndex: number; entries: { id: number }[] }>("Page.getNavigationHistory");
    const prev = h.entries[h.currentIndex - 1];
    if (!prev) return false;
    this.loading = true;
    await this.s.send("Page.navigateToHistoryEntry", { entryId: prev.id });
    await this.waitForLoad(15_000);
    return true;
  }

  /** Resolves true if the page finished loading, false on timeout. */
  waitForLoad(timeoutMs: number): Promise<boolean> {
    if (!this.loading) return Promise.resolve(true);
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(t);
        resolve(true);
      };
      const t = setTimeout(() => {
        this.loadWaiters.delete(done);
        resolve(false);
      }, timeoutMs);
      this.loadWaiters.add(done);
    });
  }

  /** After an action: give navigation or re-rendering a moment to land. */
  async settle(): Promise<void> {
    await sleep(150);
    if (this.loading) await this.waitForLoad(8_000);
    await sleep(250);
  }

  // -- acting --------------------------------------------------------------

  async click(ref: number): Promise<void> {
    const { x, y } = await this.centre(ref);
    await this.uncovered(ref, x, y);
    await this.point({ kind: "click", x, y });
    await this.s.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await this.s.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await this.s.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  }

  /**
   * Whether a field is one only the user fills in, and which kind: a
   * password, a payment card, a one-time code, the rest of a sign-in form,
   * or personal details (see OWNER_FIELD). Null for any other element.
   */
  async ownerField(ref: number): Promise<OwnerField | null> {
    return this.callOn<OwnerField | null>(ref, OWNER_FIELD).catch((e: unknown) => {
      // A ref that is gone is the action's own error to give; nothing else hides a refusal.
      if (e instanceof PageActionError) throw e;
      return null;
    });
  }

  /**
   * What the page says about each element, read in one pass per document
   * process (see ELEMENT_FACTS), for how much acting on it needs asking (see
   * elementKind). An element that is gone, or can't be read, has no entry.
   * A link with a click listener of its own may do anything when clicked, so
   * that is asked of the browser too, for the links only.
   */
  async elementFacts(refs: readonly number[]): Promise<Map<number, ElementFacts>> {
    const out = new Map<number, ElementFacts>();
    // A group of its own, so a pass that overlaps another doesn't release that one's objects.
    const group = `${KIND_GROUP}-${++kindPasses}`;
    const bySession = new Map<CdpSession, { ref: number; node: number }[]>();
    for (const ref of refs.slice(0, MAX_KIND_REFS)) {
      const at = this.at(ref);
      const list = bySession.get(at.s) ?? [];
      list.push({ ref, node: at.node });
      bySession.set(at.s, list);
    }
    await Promise.all([...bySession].map(async ([s, list]) => {
      // Read in Vunemi's own world, where the page's scripts can't change what the DOM says.
      const objects = await this.resolveAll(s, list, group);
      const found = objects.filter((o): o is { ref: number; id: string } => o !== null);
      try {
        if (found.length === 0) return;
        const facts = await factsOf(s, found.map((o) => o.id)).catch(async () => {
          // Elements of different frames can't share a call; each is asked on its own then.
          const one = await Promise.all(found.map((o) => factsOf(s, [o.id]).then((f) => f[0] ?? null, () => null)));
          return one;
        });
        await Promise.all(found.map(async (o, i) => {
          const f = facts[i];
          if (!f || typeof f !== "object") return;
          if (elementKind(f) === "link") {
            // The page's listeners live in its own world, and the browser lists them there; a script can't hide them from that call.
            const node = list.find((item) => item.ref === o.ref)!.node;
            const listened = await s
              .send<{ object: { objectId?: string } }>("DOM.resolveNode", { backendNodeId: node, objectGroup: group })
              .then((r) => s.send<{ listeners: { type: string }[] }>("DOMDebugger.getEventListeners", { objectId: r.object.objectId }))
              .then((r) => r.listeners.some((l) => CLICK_EVENTS.has(l.type)), () => true);
            if (listened) f.clickHandler = true;
          }
          out.set(o.ref, f);
        }));
      } finally {
        await s.send("Runtime.releaseObjectGroup", { objectGroup: group }).catch(() => undefined);
      }
    }));
    return out;
  }

  /**
   * A world of Vunemi's own in a frame of `s`: the page's scripts run in
   * another one, so what they change of the prototypes (getAttribute, a
   * form's elements, the focus) isn't seen here; the DOM itself is shared.
   */
  private async world(s: CdpSession, frameId: string): Promise<number> {
    let known = this.worlds.get(s);
    if (!known) this.worlds.set(s, (known = new Map()));
    const had = known.get(frameId);
    if (had !== undefined) return had;
    const { executionContextId } = await s.send<{ executionContextId: number }>("Page.createIsolatedWorld", { frameId, worldName: WORLD });
    known.set(frameId, executionContextId);
    return executionContextId;
  }

  /** The frames of one process, its own document first. */
  private async framesIn(s: CdpSession): Promise<string[]> {
    const { frameTree } = await s.send<{ frameTree: FrameTree }>("Page.getFrameTree");
    const out: string[] = [];
    const walk = (tree: FrameTree): void => {
      if (out.length >= MAX_FRAMES) return;
      out.push(tree.frame.id);
      for (const child of tree.childFrames ?? []) walk(child);
    };
    walk(frameTree);
    return out;
  }

  /**
   * Each node as Vunemi's world sees it, tried in the frames of its process
   * in turn; null for one found in none. When some aren't found, the worlds
   * are made again once, in case a document they were made in has gone.
   */
  private async resolveAll(s: CdpSession, list: readonly { ref: number; node: number }[], group: string): Promise<({ ref: number; id: string } | null)[]> {
    const frames = await this.framesIn(s).catch(() => [] as string[]);
    const resolve = async ({ ref, node }: { ref: number; node: number }): Promise<{ ref: number; id: string } | null> => {
      for (const frame of frames) {
        const id = await this.world(s, frame)
          .then((ctx) => s.send<{ object: { objectId?: string } }>("DOM.resolveNode", { backendNodeId: node, executionContextId: ctx, objectGroup: group }))
          .then((r) => r.object.objectId ?? null, () => null);
        if (id) return { ref, id };
      }
      return null;
    };
    const first = await Promise.all(list.map(resolve));
    if (first.every((o) => o !== null)) return first;
    this.worlds.delete(s);
    return Promise.all(list.map((item, i) => first[i] ?? resolve(item)));
  }

  /** Runs `fn` on an element in Vunemi's world; throws when it can't be found there. */
  private async callIsolated<T>(ref: number, fn: string): Promise<T> {
    const at = this.at(ref);
    const group = `${KIND_GROUP}-${++kindPasses}`;
    try {
      const [found] = await this.resolveAll(at.s, [{ ref, node: at.node }], group);
      if (!found) throw new PageActionError(`Element [${ref}] is no longer on the page.`);
      const r = await at.s.send<{ result: { value?: unknown }; exceptionDetails?: { text: string } }>("Runtime.callFunctionOn", { objectId: found.id, functionDeclaration: fn, returnByValue: true });
      if (r.exceptionDetails) throw new PageActionError(`Page script failed: ${r.exceptionDetails.text}`);
      return r.result.value as T;
    } finally {
      await at.s.send("Runtime.releaseObjectGroup", { objectGroup: group }).catch(() => undefined);
    }
  }

  /** An expression in Vunemi's world of the page's own document. */
  private async evaluateIsolated<T>(expression: string): Promise<T> {
    const run = async (): Promise<T> => {
      const contextId = await this.world(this.s, this.mainFrameId ?? (await this.framesIn(this.s))[0]!);
      const r = await this.s.send<{ result: { value?: unknown }; exceptionDetails?: { text: string } }>("Runtime.evaluate", { expression, contextId, returnByValue: true });
      if (r.exceptionDetails) throw new PageActionError(`Page script failed: ${r.exceptionDetails.text}`);
      return r.result.value as T;
    };
    // A world made in a document that has since gone is made again once.
    return run().catch(() => {
      this.worlds.delete(this.s);
      return run();
    });
  }

  /** The kind of each element (see elementKind); one evaluate over them per document process. */
  async elementKinds(refs: readonly number[]): Promise<Map<number, ElementKind>> {
    const facts = await this.elementFacts(refs);
    return new Map([...facts].map(([ref, f]) => [ref, elementKind(f)]));
  }

  /**
   * What the page says about the element that has the keyboard focus, in
   * the page or a frame of its own site in it. Null when the focus is in a
   * frame from another site, which this can't see into.
   */
  async focusedFacts(): Promise<ElementFacts | null> {
    const f = await this.evaluateIsolated<ElementFacts | null>(`(() => {
      let el = document.activeElement;
      while (el && /^(?:IFRAME|FRAME)$/.test(el.tagName)) {
        let inner = null;
        try { inner = el.contentDocument; } catch (e) {}
        if (!inner) return null;
        el = inner.activeElement;
      }
      return (${ELEMENT_FACTS})(el);
    })()`);
    return f && typeof f === "object" ? f : null;
  }

  /** Whether the element has the keyboard focus in its own document. */
  async hasFocus(ref: number): Promise<boolean> {
    return this.callIsolated<boolean>(ref, "function() { return this === this.ownerDocument.activeElement; }").then((v) => v === true, () => false);
  }

  async type(ref: number, text: string, opts: { submit?: boolean; clear?: boolean } = {}): Promise<void> {
    const info = await this.describe(ref);
    // The tools refuse these before any card is shown; this is the same rule for every other caller.
    const owner = info.inputType === "password" ? "password" : await this.ownerField(ref);
    if (owner) throw new PageActionError(OWNER_REFUSAL[owner]);
    if (info.inputType === "hidden") throw new PageActionError(`Element [${ref}] is a hidden input and cannot be typed into.`);

    // A field with no box of its own (some editors keep one off-screen) is
    // still typed into; one with a box must be the one the user can see.
    const at = await this.centre(ref).catch(() => null);
    if (at) {
      await this.uncovered(ref, at.x, at.y);
      await this.point({ kind: "type", ...at, text });
    }
    try {
      const at = this.at(ref);
      await at.s.send("DOM.focus", { backendNodeId: at.node });
    } catch {
      await this.click(ref);
    }
    if (opts.clear !== false) {
      await this.callOn(
        ref,
        "function() { if (typeof this.select === 'function') { this.select(); } else if (this.isContentEditable) { const r = document.createRange(); r.selectNodeContents(this); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } }",
      );
    }
    await this.keyIn(text);
    if (opts.submit) await this.press("Enter");
  }

  /**
   * Key by key, as a person types: keydown, the character, keyup. Many
   * sites only react to key events — a menu search that filters on keyup,
   * an autocomplete on keydown — and inserted text fires neither. Long or
   * multi-line text is inserted whole: pressing Enter for a newline could
   * submit a form, and a message body needs no keystrokes.
   */
  private async keyIn(text: string): Promise<void> {
    if (text.length > MAX_KEYED || /[\r\n]/.test(text)) {
      await this.s.send("Input.insertText", { text });
      return;
    }
    for (const ch of text) {
      if (ch.length > 1) {
        await this.s.send("Input.insertText", { text: ch }); // outside the BMP, e.g. an emoji
        continue;
      }
      const code = /[a-z0-9 ]/i.test(ch) ? ch.toUpperCase().charCodeAt(0) : 0;
      const base = { key: ch, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
      await this.s.send("Input.dispatchKeyEvent", { type: "keyDown", ...base, text: ch, unmodifiedText: ch });
      await this.s.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    }
  }

  async press(key: string): Promise<void> {
    const k = KEYS[key];
    if (!k) throw new PageActionError(`Unsupported key "${key}". Supported: ${Object.keys(KEYS).join(", ")}.`);
    await this.point({ kind: "key", key });
    const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode, nativeVirtualKeyCode: k.keyCode };
    await this.s.send("Input.dispatchKeyEvent", { type: k.text ? "keyDown" : "rawKeyDown", ...base, ...(k.text && { text: k.text }) });
    await this.s.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  }

  async select(ref: number, option: string): Promise<string> {
    // A title, a day of birth, a country of issue: a dropdown can ask for the user's details too.
    const owner = await this.ownerField(ref);
    if (owner) throw new PageActionError(OWNER_REFUSAL[owner]);
    const r = await this.callOn<{ ok: boolean; chosen?: string; options?: string[] }>(
      ref,
      `function(wanted) {
        if (this.tagName !== 'SELECT') return { ok: false };
        const norm = (s) => s.trim().toLowerCase();
        const opts = [...this.options];
        const o = opts.find((o) => norm(o.label) === norm(wanted) || norm(o.value) === norm(wanted))
          || opts.find((o) => norm(o.label).includes(norm(wanted)));
        if (!o) return { ok: false, options: opts.slice(0, 30).map((o) => o.label) };
        this.value = o.value;
        this.dispatchEvent(new Event('input', { bubbles: true }));
        this.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true, chosen: o.label };
      }`,
      [option],
    );
    if (r.ok) return r.chosen!;
    if (r.options) throw new PageActionError(`No option matching "${option}". Options: ${r.options.join(" | ")}`);
    throw new PageActionError(`Element [${ref}] is not a dropdown (<select>). Click it instead to open custom menus.`);
  }

  /** Scrolls the page by most of a screen; returns how far down the page is. */
  async scroll(direction: "up" | "down"): Promise<number> {
    return this.evaluate<number>(
      `(() => { window.scrollBy(0, ${direction === "down" ? 1 : -1} * innerHeight * 0.8);
        const max = document.documentElement.scrollHeight - innerHeight;
        return max > 0 ? Math.round((scrollY / max) * 100) : 100; })()`,
    );
  }

  async scrollTo(ref: number): Promise<void> {
    const at = this.at(ref);
    // The frames it is in come into view first, outermost first: where the inner ones are drawn depends on it.
    if (at.frame) {
      for (const level of await this.place(at.frame)) await level.s.send("DOM.scrollIntoViewIfNeeded", { backendNodeId: level.owner }).catch(() => undefined);
    }
    await this.run(ref, () => at.s.send("DOM.scrollIntoViewIfNeeded", { backendNodeId: at.node }));
  }

  // -- helpers -------------------------------------------------------------

  private async point(p: PointerEvent): Promise<void> {
    try {
      await this.pointer?.(p);
    } catch {
      // Cosmetic; never let the cursor break an action.
    }
  }

  /**
   * Refuses an element something else is drawn over at its centre: the user
   * can't reach it there, and acting on it anyway goes somewhere they can't
   * see — text typed into a search box hidden behind a menu, for instance.
   * A label drawn over its own field counts as the field.
   */
  private async uncovered(ref: number, x: number, y: number): Promise<void> {
    // x and y are on the top page. In a frame from another site, each
    // <iframe> on the way in has to be what is drawn there in its own
    // document, and the element in its; each is asked in its own coordinates.
    const at = this.at(ref);
    let hit = true;
    let ox = 0;
    let oy = 0;
    for (const level of at.frame ? await this.place(at.frame) : []) {
      hit &&= await callOnNode<boolean>(level.s, level.owner, DRAWN_AT, [x - ox, y - oy]).catch(() => false);
      ox = level.x;
      oy = level.y;
    }
    hit &&= await this.run(ref, () => callOnNode<boolean>(at.s, at.node, DRAWN_AT, [x - ox, y - oy]));
    if (!hit) {
      throw new PageActionError(
        `Element [${ref}] is covered by something else (often a cookie banner, popup, menu or overlay). If what covers it has a field or button of its own for this, use that one; otherwise deal with it first, then try again.`,
      );
    }
  }

  private async centre(ref: number): Promise<{ x: number; y: number }> {
    await this.scrollTo(ref);
    const at = this.at(ref);
    const { quads } = await this.run(ref, () =>
      at.s.send<{ quads: number[][] }>("DOM.getContentQuads", { backendNodeId: at.node }),
    );
    const quad = quads.find((q) => area(q) > 1);
    if (!quad) throw new PageActionError(`Element [${ref}] is not visible on the page, so it can't be clicked.`);
    const origin = at.frame ? (await this.place(at.frame)).at(-1)! : { x: 0, y: 0 };
    return {
      x: origin.x + (quad[0]! + quad[2]! + quad[4]! + quad[6]!) / 4,
      y: origin.y + (quad[1]! + quad[3]! + quad[5]! + quad[7]!) / 4,
    };
  }

  private async describe(ref: number): Promise<{ nodeName: string; inputType: string | null }> {
    const { node } = await this.run(ref, () =>
      this.at(ref).s.send<{ node: { nodeName: string; attributes?: string[] } }>("DOM.describeNode", { backendNodeId: this.at(ref).node }),
    );
    const attrs = node.attributes ?? [];
    const i = attrs.findIndex((a, n) => n % 2 === 0 && a.toLowerCase() === "type");
    const inputType = node.nodeName === "INPUT" ? (i >= 0 ? (attrs[i + 1] ?? "text").toLowerCase() : "text") : null;
    return { nodeName: node.nodeName, inputType };
  }

  private async callOn<T = unknown>(ref: number, fn: string, args: unknown[] = []): Promise<T> {
    const at = this.at(ref);
    return this.run(ref, () => callOnNode<T>(at.s, at.node, fn, args));
  }

  private evaluate<T>(expression: string): Promise<T> {
    return evaluateIn<T>(this.s, expression);
  }

  async strictState():Promise<PageState> {
    const {frameTree}=await this.s.send<{frameTree:{frame:{id:string;loaderId?:string;url:string}}}>("Page.getFrameTree");
    const geometry=await this.evaluate<{width:number;height:number;scale:number;scrollX:number;scrollY:number}>("({width:innerWidth,height:innerHeight,scale:devicePixelRatio,scrollX,scrollY})");
    return {frameId:frameTree.frame.id,loaderId:frameTree.frame.loaderId??'',url:frameTree.frame.url,...geometry};
  }

  async strictReadback(ref?:number):Promise<{text:string;scrollX:number;scrollY:number;target?:unknown;title?:string;refs?:number[];labels?:Array<{ref:number;role:string;name:string}>}> {
    const nodes=await this.axNodes();const state=await this.strictState();
    const canvasLines:string[]=[],canvasRefs:number[]=[];
    for(const node of nodes.filter(node=>!node.ignored&&['Canvas','image','graphics-document'].includes(String(node.role?.value))).slice(0,32)){
      const id=node.backendDOMNodeId;if(id===undefined||this.at(id).frame)continue;
      if((await this.describe(id)).nodeName==='CANVAS'&&await this.callOn<boolean>(id,"function(){return this.ownerDocument.defaultView===this.ownerDocument.defaultView.top;}")){canvasRefs.push(id);canvasLines.push(`[${id}] Canvas ${JSON.stringify(String(node.name?.value??'').slice(0,256))} (bound screenshot required)`);}
    }
    const observed=outline(nodes,{maxChars:16000});
    const target=ref===undefined?undefined:await this.callOn(ref,"function(){return {tag:this.tagName,role:this.getAttribute('role')||'',scrollTop:this.scrollTop,scrollLeft:this.scrollLeft};}");
    const refs=[...observed.refs,...canvasRefs],eligible=new Set(refs);
    const labels=nodes.filter(node=>!node.ignored&&node.backendDOMNodeId!==undefined&&eligible.has(node.backendDOMNodeId)).map(node=>({ref:node.backendDOMNodeId!,role:String(node.role?.value??'').slice(0,64),name:String(node.name?.value??'').slice(0,200)}));
    return {refs,labels,title:(await this.location()).title.slice(0,500),text:[observed.text,...canvasLines].join('\n'),scrollX:state.scrollX,scrollY:state.scrollY,...(target?{target}:{})};
  }

  /** A hidden link is followed semantically, without pointer hit-testing or page script. */
  async strictPrepareFollow(args:BoundAction):Promise<unknown>{
    if(args.action!=='click'||[args.x,args.y,args.toX,args.toY,args.toRef].some(v=>v!==undefined))return;
    if(this.at(args.ref).frame)throw new PageActionError("Strict link navigation requires a main-frame target.");
    if(await this.ownerField(args.ref))throw new PageActionError("This field belongs to the user; no strict input is permitted.");
    const facts=(await this.elementFacts([args.ref])).get(args.ref);
    if(elementKind(facts)!=='link')return;
    const info=await this.callOn<{mainFrame:boolean;enabled:boolean;target:string;label:string}>(args.ref,
      "function(){return {mainFrame:this.ownerDocument.defaultView===this.ownerDocument.defaultView.top,enabled:!this.disabled&&this.getAttribute('aria-disabled')!=='true',target:(this.getAttribute('target')||this.ownerDocument.querySelector('base[target]')?.getAttribute('target')||'').toLowerCase(),label:(this.getAttribute('aria-label')||this.textContent||this.getAttribute('title')||'').slice(0,200)};}");
    if(!info.mainFrame||!info.enabled)throw new PageActionError("The strict link is disabled or outside the main frame.");
    if(info.target&&info.target!=='_self')return;
    return {ref:args.ref,facts,label:info.label};
  }

  async strictFollow(url:string,guard:()=>Promise<void>):Promise<void>{
    await guard();
    // The guard authorizes the exact checked href; this session is the bound target.
    await this.navigate(url);
    await this.settle();
  }

  /** No implicit scroll/focus: all coordinates stay in the observed viewport. */
  async strictPrepare(args:BoundAction):Promise<unknown> {
    const at=this.at(args.ref);
    if(at.frame)throw new PageActionError("Strict gestures currently require a main-frame target; embedded frame gestures are unsupported.");
    if(await this.ownerField(args.ref))throw new PageActionError("This field belongs to the user; no strict input is permitted.");
    const info=await this.callOn<{tag:string;role:string;box:number[];scroll:number[];enabled:boolean;label:string;mainFrame:boolean}>(args.ref,
      "function(){const r=this.getBoundingClientRect();return {mainFrame:this.ownerDocument.defaultView===this.ownerDocument.defaultView.top,tag:this.tagName,role:this.getAttribute('role')||'',box:[r.left,r.top,r.width,r.height],scroll:[this.scrollLeft,this.scrollTop,this.scrollWidth,this.scrollHeight,this.clientWidth,this.clientHeight],label:(this.getAttribute('aria-label')||(this.labels&&this.labels[0]&&this.labels[0].innerText)||(['BUTTON','A'].includes(this.tagName)||String(this.getAttribute('role')).startsWith('menuitem')?this.innerText:'')||this.getAttribute('title')||this.tagName).slice(0,200),enabled:!this.disabled&&this.getAttribute('aria-disabled')!=='true'};}");
    if(!info.mainFrame)throw new PageActionError("Strict gestures require a main-frame target; observe the parent page or use a user handoff.");
    const [left,top,width,height]=info.box as [number,number,number,number];
    const state=await this.strictState();
    if(!info.enabled||width<=1||height<=1||left<0||top<0||left+width>state.width||top+height>state.height)throw new PageActionError("The strict target is disabled or not fully visible; observe again.");
    const domDrag=args.action==='drag'&&args.toRef!==undefined;
    if(domDrag&&[args.x,args.y,args.toX,args.toY].some(value=>value!==undefined))throw new PageActionError("DOM drag uses refs, not canvas coordinates.");
    const visual=args.x!==undefined||args.y!==undefined||args.action==='drag'&&!domDrag;
    if(info.tag==='CANVAS'&&!visual)throw new PageActionError("Canvas input requires observed screenshot coordinates.");
    if(visual&&info.tag!=='CANVAS')throw new PageActionError("Screenshot coordinates require an observed canvas element.");
    if(args.action==='menu'&&!['menuitem','menuitemcheckbox','menuitemradio'].includes(info.role))throw new PageActionError("A semantic menu action requires an observed menu item.");
    const x=visual?args.x!:left+width/2,y=visual?args.y!:top+height/2;
    const inside=(px:number,py:number)=>Number.isFinite(px)&&Number.isFinite(py)&&px>left&&px<left+width&&py>top&&py<top+height;
    if(!inside(x,y))throw new PageActionError("Coordinates are outside the observed canvas.");
    if(args.action==='drag'&&(!domDrag&&!inside(args.toX!,args.toY!)||!Number.isSafeInteger(args.steps??8)||(args.steps??8)<2||(args.steps??8)>24))throw new PageActionError("Drag must remain inside the canvas with 2–24 steps.");
    if(args.action==='scroll'&&(!Number.isFinite(args.delta)||Math.abs(args.delta!)<1||Math.abs(args.delta!)>600||info.scroll[3]!<=info.scroll[5]!))throw new PageActionError("Scroll requires a real scrollable container and a bounded delta of at most 600 pixels.");
    await this.uncovered(args.ref,x,y);
    const destination=domDrag?await this.strictPrepare({bindingId:args.bindingId,action:'click',ref:args.toRef!}):undefined;
    // Include semantic facts in the approved fingerprint and every dispatch guard.
    const facts=(await this.elementFacts([args.ref])).get(args.ref);
    return {ref:args.ref,x,y,...(destination?{destination}:{}),facts,box:info.box,tag:info.tag,role:info.role,label:info.label,scroll:args.action==='scroll'?info.scroll:undefined};
  }

  async strictPerform(args:BoundAction,raw:unknown,guard:()=>Promise<void>):Promise<void> {
    const plan=raw as {x:number;y:number;destination?:{x:number;y:number}};
    await guard();
    if(args.action==='scroll'){
      await this.callOn(args.ref,"function(delta){this.scrollTop+=delta;return this.scrollTop;}",[args.delta]);await this.settle();return;
    }
    let pressed=false,last={x:plan.x,y:plan.y};
    try {
      await this.s.send("Input.dispatchMouseEvent",{type:"mouseMoved",...last});await guard();
      pressed=true;await this.s.send("Input.dispatchMouseEvent",{type:"mousePressed",...last,button:"left",buttons:1,clickCount:1});
      if(args.action==='drag')for(let i=1;i<=(args.steps??8);i++){
        await guard();const n=i/(args.steps??8),end=plan.destination??{x:args.toX!,y:args.toY!};last={x:plan.x+(end.x-plan.x)*n,y:plan.y+(end.y-plan.y)*n};
        await this.s.send("Input.dispatchMouseEvent",{type:"mouseMoved",...last,button:"left",buttons:1});
      }
      await guard();
    } finally {
      if(pressed)await this.s.send("Input.dispatchMouseEvent",{type:"mouseReleased",...last,button:"left",buttons:0,clickCount:1});
    }
    await this.settle();
  }

  async strictVisualState(selectedRef?:number):Promise<Record<string,string>> {
    const nodes=await this.axNodes(),result:Record<string,string>={};
    const candidates=selectedRef===undefined?nodes.filter(node=>!node.ignored&&['Canvas','image','graphics-document'].includes(String(node.role?.value))).slice(0,32).flatMap(node=>node.backendDOMNodeId===undefined?[]:[node.backendDOMNodeId]):[selectedRef];
    const state=await this.strictState();
    for(const ref of candidates){
      if(this.at(ref).frame||(await this.describe(ref)).nodeName!=='CANVAS')continue;
      const info=await this.callOn<{box:number[];style:string;mainFrame:boolean}>(ref,"function(){const r=this.getBoundingClientRect(),s=getComputedStyle(this);return {mainFrame:this.ownerDocument.defaultView===this.ownerDocument.defaultView.top,box:[r.left,r.top,r.width,r.height],style:[s.transform,s.filter,s.opacity,s.visibility,s.display].join('|')};}");
      if(!info.mainFrame)continue;
      const [x,y,width,height]=info.box as [number,number,number,number];
      if(width<=1||height<=1||x<0||y<0||x+width>state.width||y+height>state.height||width*height>2_000_000)continue;
      const region={x:Math.floor(x),y:Math.floor(y),width:Math.ceil(x+width)-Math.floor(x),height:Math.ceil(y+height)-Math.floor(y)};
      const pixels=this.strictRegionCapture?await this.strictRegionCapture(region):Buffer.from((await this.s.send<{data:string}>("Page.captureScreenshot",{format:"png",captureBeyondViewport:false,clip:{x:region.x+state.scrollX,y:region.y+state.scrollY,width:region.width,height:region.height,scale:1}})).data,'base64');
      result[ref]=createHash('sha256').update(JSON.stringify(info)).update(pixels).digest('hex');
    }
    return result;
  }

  async strictRelease():Promise<void> { /* strictPerform awaits its own exact pointer release. */ }
  async strictScreenshot():Promise<Buffer> {return this.screenshot(10000,this.strictCapture);}

  /** Maps CDP's "no node" errors to something the model can act on. */
  private async run<T>(ref: number, f: () => Promise<T>): Promise<T> {
    try {
      return await f();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/No node|detached|Could not find node|does not belong/i.test(msg)) {
        throw new PageActionError(`Element [${ref}] is no longer on the page. Call page_describe to get fresh refs.`);
      }
      throw err;
    }
  }
}

interface FrameTree {
  frame: { id: string };
  childFrames?: FrameTree[];
}

/** A field only the user fills in: what it asks for. */
export type OwnerField = "password" | "card" | "code" | "sign-in" | "personal";

/** What the model is told when it reaches for one. */
export const OWNER_REFUSAL: Record<OwnerField, string> = {
  password: "This is a password field. Passwords are entered by the user, never by the assistant. Ask the user to type it themselves.",
  card: "This is a payment card field. Card details are entered by the user, never by the assistant. Call user_takeover so the user can fill them in.",
  code: "This field takes a one-time code. Codes are entered by the user, never by the assistant. Call user_takeover so the user can enter it. Nothing was typed.",
  "sign-in": "This field is part of a sign-in or account form. Signing in is done by the user, never by the assistant. Call user_takeover with a short reason in the user's language that names the choices on the page (sign in, or continue as a guest if the page offers it). Nothing was typed.",
  personal: "This field asks for the user's personal details (name, contact, date of birth, address or an ID). Those are entered by the user, never by the assistant, even when the user wrote them in the chat. Call user_takeover with a short reason in the user's language so the user can fill in the form. Nothing was typed.",
};

/**
 * Says which kind of field an element is, when it is one only the user
 * fills in. What a field asks for is read from what the page declares
 * (its type and autocomplete), and for personal details also from how the
 * field is named and labelled, since most passenger forms declare nothing;
 * a field labelled just "Name", or asking for an address, counts when its
 * form asks for contact details as well.
 * The words are the well-known ones, not every language's: a form that
 * slips through is still covered by the rule the model is given
 * (BROWSER_INSTRUCTIONS).
 *
 * A field is part of a sign-in form when its form holds a password field
 * that is shown; with no form around it, when the page shows a password
 * field that has no form either and the field is not a search box.
 */
const OWNER_FIELD = `function() {
  const el = this;
  if (!el || el.nodeType !== 1 || !/^(?:INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return null;
  const attr = (name) => (el.getAttribute(name) || '').trim().toLowerCase();
  const type = el.tagName === 'INPUT' ? (attr('type') || 'text') : el.tagName.toLowerCase();
  if (/^(?:hidden|submit|button|reset|image|file|checkbox|radio|range|color)$/.test(type)) return null;
  const auto = attr('autocomplete').split(/\\s+/);
  const has = (re) => auto.some((token) => re.test(token));
  if (type === 'password' || has(/^(?:current|new)-password$/)) return 'password';
  if (has(/^cc-/)) return 'card';
  if (has(/^one-time-code$/)) return 'code';
  const labelsOf = (field) => (field.labels ? [...field.labels].map((label) => label.textContent || '') : []);
  const saidOf = (field) => ['name', 'id', 'aria-label', 'placeholder'].map((name) => field.getAttribute(name) || '').concat(labelsOf(field)).join(' ').toLowerCase().slice(0, 600);
  const said = saidOf(el);
  // "Search by name or e-mail" asks for nobody's details.
  const search = type === 'search' || /^(?:searchbox|combobox)$/.test(attr('role')) || /search|\\bara\\b|\\bbul\\b|suche|buscar|cerca|recherch|pesquis/.test(said);
  const form = el.closest('form');
  // With no form around the field, only a password field that has none either is its neighbour.
  const passwords = [...(form || el.ownerDocument).querySelectorAll('input[type=password]')].filter((field) => field.getClientRects().length > 0 && (form || !field.closest('form')));
  if (has(/^(?:username|webauthn)$/) || (passwords.length > 0 && (form ? true : !search && /^(?:text|email|tel)$/.test(type)))) return 'sign-in';
  if (has(/^(?:name|given-name|additional-name|family-name|honorific-prefix|honorific-suffix|nickname|email|tel|tel-.+|bday|bday-.+|sex|street-address|address-line[123])$/)) return 'personal';
  if (search) return null;
  if (type === 'email' || type === 'tel') return 'personal';
  const words = /(?:first|given|fore|middle|last|family|sur|full|customer|your|contact|passenger|guest|travell?er|recipient|billing|shipping|card[\\s_-]?holder)[\\s_-]?name|vorname|nachname|pr[ée]nom|nom de famille|apellido|cognome|sobrenome|soyad|ad[ıi]n[ıi]z|ad[ıi]?\\s+soyad|birth|\\bdob\\b|do[ğg]um|geburt|naissance|nacimiento|nascita|nascimento|passport|pasaport|reisepass|passeport|pasaporte|passaporto|national[\\s_-]?id|identity[\\s_-]?(?:number|card|no)|kimlik|\\bssn\\b|social[\\s_-]?security|e-?mail|e-?posta|correo electr|phone|telefon|t[ée]l[ée]phone|tel[ée]fono|cellulare|celular|\\bmobile\\b|\\bcep\\b/;
  if (words.test(said)) return 'personal';
  // "Name" alone may be a playlist's and "City" a route's; in a form that asks for contact details too, they are a person's.
  const label = (labelsOf(el).join(' ') || attr('aria-label') || attr('placeholder')).replace(/[*:\\s]+/g, ' ').trim().toLowerCase();
  const others = form ? [...form.querySelectorAll('input, select, textarea')].filter((field) => field !== el) : [];
  const unsure = /^(?:name|ad|ad[ıi]|isim|nombre|nome|nom)$/.test(label) || /\\b(?:address|adres|adresse|direcci[oó]n|indirizzo|endere[cç]o|street|city|zip|postal|postcode)\\b/.test(said);
  return unsure && others.some((field) => field.type === 'email' || field.type === 'tel' || words.test(saidOf(field))) ? 'personal' : null;
}`;

/**
 * What acting on an element amounts to, for how much it needs asking:
 * - `link`: an ordinary link to an http(s) page; clicking it is the same as
 *   opening that page.
 * - `search`: a text field in a form that sends what is typed in the page's
 *   address (GET, the default), as a search engine's box does.
 * - `posts`: anything in a form that sends its data in the request (POST).
 * - `other`: everything else, and whatever can't be told apart.
 */
export type ElementKind = "link" | "search" | "posts" | "other";

/** What the page says about an element (see ELEMENT_FACTS). Methods are as the page wrote them. */
export interface ElementFacts {
  /** Lower-case tag name. */
  tag: string;
  /** Its role attribute, lower-case, when it has one. */
  role?: string;
  /** A link's resolved address. */
  href?: string;
  /** The link points into the page it is on (`#`, `#top`, or no address at all). */
  fragment?: boolean;
  download?: boolean;
  /** An input's type, lower-case; "text" when it has none. */
  inputType?: string;
  contentEditable?: boolean;
  /** An onclick of its own, or a click listener on the element itself. */
  clickHandler?: boolean;
  /** A control that submits its form (a submit button, a button with no type). */
  submits?: boolean;
  /** That control's own formmethod, which overrides its form's. */
  formMethod?: string;
  /**
   * The form it belongs to: the method attribute (null when missing), the
   * action attribute, and the formmethod of the button Enter would press.
   */
  form?: { method: string | null; action?: string; defaultMethod?: string };
}

/** The method a form or button submits with: an unknown or missing value is GET. */
function submitMethod(raw: string | null | undefined): "get" | "post" | "dialog" {
  const m = (raw ?? "").trim().toLowerCase();
  return m === "post" ? "post" : m === "dialog" ? "dialog" : "get";
}

/** A field whose text goes into its form when submitted. */
function textField(f: ElementFacts): boolean {
  return (f.tag === "input" && (f.inputType === "text" || f.inputType === "search")) || f.tag === "textarea" || f.role === "searchbox";
}

/** The rules over what the page says; see ElementKind. */
export function elementKind(f: ElementFacts | null | undefined): ElementKind {
  if (!f) return "other";
  if (f.form) {
    if (submitMethod(f.form.method) === "post") return "posts";
    if (f.submits && f.formMethod !== undefined && submitMethod(f.formMethod) === "post") return "posts";
    // Enter in a field presses the form's first submit button, with that button's method.
    if (textField(f) && f.form.defaultMethod !== undefined && submitMethod(f.form.defaultMethod) === "post") return "posts";
  }
  if (f.tag === "a" || f.tag === "area") {
    const plain = !f.fragment && !f.download && !f.clickHandler && (!f.role || f.role === "link");
    return plain && typeof f.href === "string" && /^https?:\/\//i.test(f.href) ? "link" : "other";
  }
  if (f.form && textField(f) && submitMethod(f.form.method) === "get" && !/^\s*javascript:/i.test(f.form.action ?? "")) {
    const enter = f.form.defaultMethod === undefined ? "get" : submitMethod(f.form.defaultMethod);
    if (enter === "get") return "search";
  }
  return "other";
}

/**
 * Reads ElementFacts off one element. The form is the one the element
 * belongs to (its form attribute counts), read through the prototype so a
 * field named "method" or "elements" can't stand in for it.
 */
const ELEMENT_FACTS = `function facts(el) {
  if (!el || el.nodeType !== 1) return null;
  const tag = el.tagName.toLowerCase();
  const get = (node, name) => Element.prototype.getAttribute.call(node, name);
  const has = (node, name) => Element.prototype.hasAttribute.call(node, name);
  const out = { tag };
  const role = (get(el, 'role') || '').trim().toLowerCase();
  if (role) out.role = role;
  if (tag === 'a' || tag === 'area') {
    const raw = get(el, 'href');
    if (raw === null || raw.trim() === '' || raw.trim().startsWith('#')) out.fragment = true;
    if (raw !== null) {
      out.href = String(el.href);
      try {
        const to = new URL(out.href), here = new URL(el.ownerDocument.URL);
        if (to.hash && to.origin === here.origin && to.pathname === here.pathname && to.search === here.search) out.fragment = true;
      } catch (e) {}
    }
    if (has(el, 'download')) out.download = true;
  }
  if (tag === 'input') out.inputType = (get(el, 'type') || 'text').trim().toLowerCase();
  if (el.isContentEditable) out.contentEditable = true;
  if (has(el, 'onclick') || typeof el.onclick === 'function') out.clickHandler = true;
  const win = el.ownerDocument.defaultView;
  const Form = win && win.HTMLFormElement;
  const owned = 'form' in el && Form && el.form instanceof Form ? el.form : null;
  const form = owned || (el.parentElement ? Element.prototype.closest.call(el, 'form') : null);
  const submits = (tag === 'button' && (get(el, 'type') || 'submit').trim().toLowerCase() === 'submit') || (tag === 'input' && /^(?:submit|image)$/.test(out.inputType));
  if (submits) {
    out.submits = true;
    if (has(el, 'formmethod')) out.formMethod = get(el, 'formmethod');
  }
  if (form) {
    const info = { method: get(form, 'method') };
    if (has(form, 'action')) info.action = get(form, 'action');
    const elements = Form ? Object.getOwnPropertyDescriptor(Form.prototype, 'elements').get.call(form) : [];
    for (const c of elements) {
      const t = (get(c, 'type') || (c.tagName === 'BUTTON' ? 'submit' : 'text')).trim().toLowerCase();
      if ((c.tagName === 'BUTTON' && t === 'submit') || (c.tagName === 'INPUT' && (t === 'submit' || t === 'image'))) {
        if (has(c, 'formmethod')) info.defaultMethod = get(c, 'formmethod');
        break;
      }
    }
    out.form = info;
  }
  return out;
}`;

/** The facts of the elements behind `ids`, all in one document of `s`. */
async function factsOf(s: CdpSession, ids: string[]): Promise<(ElementFacts | null)[]> {
  const r = await s.send<{ result: { value?: unknown }; exceptionDetails?: { text: string } }>("Runtime.callFunctionOn", {
    objectId: ids[0],
    // The marker names the call in tests; it is a comment to the page.
    functionDeclaration: `function(...els) { /* vunemi:element-facts */ const facts = ${ELEMENT_FACTS}; return els.map((el) => { try { return facts(el); } catch (e) { return null; } }); }`,
    arguments: ids.map((objectId) => ({ objectId })),
    returnByValue: true,
  });
  if (r.exceptionDetails || !Array.isArray(r.result.value)) throw new PageActionError("Couldn't read the page's elements.");
  return r.result.value as (ElementFacts | null)[];
}

/** The name of Vunemi's own world in a page (Page.createIsolatedWorld). */
const WORLD = "vunemi";

/** The remote objects made for reading kinds, released after each pass. */
const KIND_GROUP = "vunemi-kinds";
let kindPasses = 0;

/** Elements read at once; an outline holds far fewer. */
const MAX_KIND_REFS = 2_000;

/** A listener for one of these on a link may do anything when it is clicked. */
const CLICK_EVENTS = new Set(["click", "mousedown", "mouseup", "pointerdown", "pointerup", "auxclick"]);

/** A frame from another site: it runs in a process of its own and is reached through a session of its own. */
interface OuterFrame {
  /** Its frame id, which is its target's too. */
  id: string;
  s: CdpSession;
  /** The frame from another site it sits in; null when it sits in the page itself. */
  parent: OuterFrame | null;
  /** Stops listening to its session, once it has left the page. */
  off: (() => void)[];
}

/**
 * Where refs into frames from other sites start. A page's own refs are its
 * node ids, counted from one in its process; these are counted by the driver
 * from above what a page usually reaches, and step aside if one does.
 */
const FRAME_REF_BASE = 100_000;

/** Refs into frames kept before the ones no longer on the page are dropped. */
const MAX_FRAME_REFS = 5_000;

/**
 * Whether the element is what is drawn at a point of its document: itself,
 * something in it or around it, or its label. Inside a frame of the same
 * site, the point is first brought into that frame's coordinates.
 */
const DRAWN_AT = `function(x, y) {
  let w = window;
  while (w.frameElement) {
    const f = w.frameElement, r = f.getBoundingClientRect(), cs = getComputedStyle(f);
    x -= r.left + f.clientLeft + parseFloat(cs.paddingLeft);
    y -= r.top + f.clientTop + parseFloat(cs.paddingTop);
    w = w.parent;
  }
  const h = document.elementFromPoint(x, y);
  return !!h && (h === this || this.contains(h) || h.contains(this) || (h.closest && h.closest('label') && h.closest('label').control === this));
}`;

async function callOnNode<T = unknown>(s: CdpSession, node: number, fn: string, args: unknown[] = []): Promise<T> {
  const { object } = await s.send<{ object: { objectId: string } }>("DOM.resolveNode", { backendNodeId: node });
  const r = await s.send<{ result: { value?: unknown }; exceptionDetails?: { text: string } }>(
    "Runtime.callFunctionOn",
    { objectId: object.objectId, functionDeclaration: fn, arguments: args.map((value) => ({ value })), returnByValue: true },
  );
  if (r.exceptionDetails) throw new PageActionError(`Page script failed: ${r.exceptionDetails.text}`);
  return r.result.value as T;
}

async function evaluateIn<T>(s: CdpSession, expression: string): Promise<T> {
  const r = await s.send<{ result: { value?: unknown }; exceptionDetails?: { text: string } }>("Runtime.evaluate", {
    expression,
    returnByValue: true,
  });
  if (r.exceptionDetails) throw new PageActionError(`Page script failed: ${r.exceptionDetails.text}`);
  return r.result.value as T;
}

/** Text with runs of blank lines squeezed, cut to `maxChars`, and how much was cut. */
function cut(raw: string, maxChars: number): { text: string; truncated: number } {
  const text = raw.replace(/\n{3,}/g, "\n\n").trim();
  return { text: text.slice(0, maxChars), truncated: Math.max(0, text.length - maxChars) };
}

/** Frames read into one page: enough for framesets and portals, bounded for pages that nest ads. */
const MAX_FRAMES = 20;

/** innerText of a document and, after it, of each same-origin frame it shows. */
const FRAMES_TEXT = `function text(doc, depth) {
  let out = doc.body ? doc.body.innerText : '';
  if (depth >= ${MAX_FRAME_DEPTH}) return out;
  for (const f of doc.querySelectorAll('iframe, frame')) {
    let inner = null;
    try { inner = f.contentDocument; } catch (e) {}
    const r = f.getBoundingClientRect();
    if (!inner || r.width === 0 || r.height === 0) continue;
    const t = text(inner, depth + 1).trim();
    if (t) out += '\\n\\n' + t;
  }
  return out;
}`;

/** Longer text is inserted whole rather than typed key by key. */
const MAX_KEYED = 256;

const KEYS: Record<string, { key: string; code: string; keyCode: number; text?: string }> = {
  Enter: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  Tab: { key: "Tab", code: "Tab", keyCode: 9 },
  Escape: { key: "Escape", code: "Escape", keyCode: 27 },
  Backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
  Space: { key: " ", code: "Space", keyCode: 32, text: " " },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  PageDown: { key: "PageDown", code: "PageDown", keyCode: 34 },
  PageUp: { key: "PageUp", code: "PageUp", keyCode: 33 },
  Home: { key: "Home", code: "Home", keyCode: 36 },
  End: { key: "End", code: "End", keyCode: 35 },
};

function area(q: number[]): number {
  // Shoelace formula over the four corners.
  let a = 0;
  for (let i = 0; i < 8; i += 2) {
    const j = (i + 2) % 8;
    a += q[i]! * q[j + 1]! - q[j]! * q[i + 1]!;
  }
  return Math.abs(a) / 2;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
