/** A watch's row: buttons send the watch and the candidate shown, a page's text stays text, nothing goes while busy. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { setLocale, t } from "@vunemi/i18n";
import type { WatchView } from "../../src/shared/ipc.js";

vi.mock("react", async (load) => ({
  ...(await load<typeof import("react")>()),
  useEffect: () => {},
  useRef: () => ({ current: null }),
}));
const state = vi.hoisted(() => ({ current: "s1", newSession: async () => {} }));
vi.mock("../../src/renderer/src/store.js", () => {
  const get = () => ({ sessions: { current: state.current }, newSession: () => state.newSession(), watchFocus: null });
  const useStore = Object.assign((pick: (s: unknown) => unknown) => pick(get()), { getState: get, setState: () => {} });
  return { useStore };
});

const { WatchRow, askDraft } = await import("../../src/renderer/src/components/WatchRow.js");
const { composerDrafts } = await import("../../src/renderer/src/lib/composer-drafts.js");

const HOSTILE = `<img src=x onerror="window.pwned=1">`;
const row = (over: Partial<WatchView> = {}): WatchView => ({
  id: "w1", title: "Lamp", kind: "price", url: "https://shop.example/p/lamp", seller: "shop.example", when: "every hour", schedule: { kind: "hourly", every: 1 },
  enabled: true, now: "£549.00 · in stock", lastCheckAt: 1_700_000_000_000, canUndoSwitch: true,
  candidate: { url: "https://other.example/item/9", seller: "other.example", name: `Lumo ${HOSTILE}`, now: "£499.00", why: "Only the name matches, not a product code." },
  events: [{ at: 1_700_000_000_000, kind: "report", text: `The page now says: “${HOSTILE}”\nsecond line`, was: "old", now: HOSTILE, url: "https://shop.example/p/lamp" }],
  ...over,
});

function nodes(node: any): any[] {
  if (!node || typeof node !== "object") return [];
  return [node, ...[node.props?.children].flat(Infinity).flatMap(nodes)];
}
const text = (node: any) => nodes(node).flatMap((n) => [n.props?.children].flat(Infinity)).filter((c) => typeof c === "string").join(" ");
const button = (node: any, label: string) => nodes(node).find((n) => n.type === "button" && text(n).includes(label));
const settle = () => new Promise((done) => setTimeout(done, 0));

let api: Record<string, ReturnType<typeof vi.fn>>;
beforeEach(() => {
  setLocale("en");
  api = Object.fromEntries(["acceptWatchCandidate", "refuseWatchCandidate", "undoWatchSwitch", "runWatch", "deleteWatch", "setWatchEnabled", "setWatchEvery", "startRun"].map((k) => [k, vi.fn(async () => true)]));
  vi.stubGlobal("window", { vunemi: api });
  vi.stubGlobal("requestAnimationFrame", () => 0);
});

/** The act the page passes: runs what it is given, and remembers for which watch. */
function acting() {
  const ids: string[] = [];
  return { ids, act: (id: string, fn: () => Promise<unknown>) => { ids.push(id); void fn(); } };
}

describe("a watch's row", () => {
  it("the candidate's buttons send the watch's id and the address shown on it", async () => {
    const { ids, act } = acting();
    const view = WatchRow({ row: row(), busy: false, act });
    button(view, t("watches.row.accept")).props.onClick();
    button(view, t("watches.row.refuse")).props.onClick();
    await settle();
    expect(api.acceptWatchCandidate).toHaveBeenCalledWith("w1", "https://other.example/item/9");
    expect(api.refuseWatchCandidate).toHaveBeenCalledWith("w1", "https://other.example/item/9");
    expect(ids).toEqual(["w1", "w1"]);
  });

  it("Undo, Run now, delete and the frequency each name this watch", async () => {
    const { act } = acting();
    const view = WatchRow({ row: row(), busy: false, act });
    button(view, t("watches.row.undoSwitch")).props.onClick();
    button(view, t("automations.runNow")).props.onClick();
    button(view, t("common.delete")).props.onClick();
    nodes(view).find((n) => n.type === "select").props.onChange({ target: { value: "h6" } });
    await settle();
    expect(api.undoWatchSwitch).toHaveBeenCalledWith("w1");
    expect(api.runWatch).toHaveBeenCalledWith("w1");
    expect(api.deleteWatch).toHaveBeenCalledWith("w1");
    expect(api.setWatchEvery).toHaveBeenCalledWith("w1", { kind: "hourly", every: 6 });
  });

  it("a page's text is rendered as text: the <img onerror> is inert", () => {
    const html = renderToStaticMarkup(<WatchRow row={row()} busy={false} act={() => {}} />);
    expect(html).not.toMatch(/<img/i);
    expect(html).not.toContain("onerror=\"");
    expect(html).toContain("&lt;img src=x onerror=");
    expect(html).not.toContain("dangerouslySetInnerHTML");
  });

  it("everything that acts is disabled while busy", () => {
    const { ids, act } = acting();
    const view = WatchRow({ row: row(), busy: true, act });
    const acting_ = nodes(view).filter((n) => n.type === "button" || n.type === "select" || (typeof n.type === "function" && "onChange" in (n.props ?? {})));
    expect(acting_.length).toBeGreaterThanOrEqual(8);
    expect(acting_.every((n) => n.props.disabled === true)).toBe(true);
    // Disabled buttons are inert in the browser; nothing was sent here either.
    expect(ids).toEqual([]);
    const html = renderToStaticMarkup(<WatchRow row={row()} busy={true} act={() => {}} />);
    expect(html.match(/<button[^>]*>/g)?.every((b) => b.includes("disabled"))).toBe(true);
  });

  it("“Ask about this” leaves the report in a new conversation as a quoted draft, not sent", async () => {
    const newSession = vi.fn(async () => { state.current = "s2"; });
    state.newSession = newSession;
    const { act } = acting();
    const view = WatchRow({ row: row(), busy: false, act });
    button(view, t("watches.row.ask")).props.onClick();
    await settle();
    expect(newSession).toHaveBeenCalledOnce();
    const draft = composerDrafts.read("s2").text;
    expect(draft).toBe(askDraft("Lamp", row().events[0]!));
    expect(draft.startsWith(t("watches.ask", { title: "Lamp", at: "" }).split(",")[0]!)).toBe(true);
    // Every line of the page's text is quoted.
    const quoted = draft.split("\n").slice(1).filter(Boolean);
    expect(quoted.every((l) => l.startsWith("> "))).toBe(true);
    expect(quoted).toContain("> second line");
    expect(api.startRun).not.toHaveBeenCalled();
  });
});
