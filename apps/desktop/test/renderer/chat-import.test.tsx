import { beforeEach, expect, it, vi } from "vitest";
import { setLocale, t } from "@vunemi/i18n";
import { ChatImport } from "../../src/renderer/src/components/ChatImport.js";
const holder = vi.hoisted(() => ({ hooks: [] as any[], index: 0 }));
vi.mock("react", async load => ({ ...await load<typeof import("react")>(),
  useState: (initial: any) => { const i = holder.index++; if (!(i in holder.hooks)) holder.hooks[i] = typeof initial === "function" ? initial() : initial; return [holder.hooks[i], (next: any) => { holder.hooks[i] = typeof next === "function" ? next(holder.hooks[i]) : next; }]; },
  useRef: (value: any) => { const i = holder.index++; return holder.hooks[i] ??= { current: value }; },
  useEffect: () => {},
}));
const api = { previewChatImport: vi.fn(), commitChatImport: vi.fn(), cancelChatImport: vi.fn().mockResolvedValue(undefined) };
const draw = () => { holder.index = 0; return ChatImport(); };
function nodes(node: any): any[] { return !node || typeof node !== "object" ? [] : [node, ...[node.props?.children].flat(Infinity).flatMap(nodes)]; }
const text = (node: any) => nodes(node).flatMap(n => [n.props?.children].flat(Infinity)).filter(c => typeof c === "string").join("");
const button = (tree: any, label: string) => nodes(tree).find(n => n.type === "button" && text(n) === label)!;
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const preview = { token: "token", skipped: 1, chats: [
  { id: "a", title: "New chat", source: "chatgpt", messages: 2, updatedAt: 1, exists: false },
  { id: "b", title: "Old chat", source: "claude", messages: 3, updatedAt: 1, exists: true },
] };
beforeEach(() => { holder.hooks = []; holder.index = 0; vi.clearAllMocks(); setLocale("en"); vi.stubGlobal("window", { vunemi: api }); });
async function open() { button(draw(), t("chatImport.title")).props.onClick(); api.previewChatImport.mockResolvedValue(preview); button(draw(), t("chatImport.choose")).props.onClick(); await settle(); return draw(); }
it("requires selection, disables existing chats, and imports only selected IDs", async () => {
  let tree = await open();
  const checks = nodes(tree).filter(n => n.type === "input" && n.props.type === "checkbox");
  expect(checks.map(n => n.props.disabled)).toEqual([false, true]);
  expect(button(tree, t("chatImport.importSelected", { count: 0 })).props.disabled).toBe(true);
  button(tree, t("chatImport.all")).props.onClick(); tree = draw();
  expect(nodes(tree).filter(n => n.type === "input" && n.props.type === "checkbox").map(n => n.props.checked)).toEqual([true, false]);
  api.commitChatImport.mockResolvedValue({ imported: 1, duplicates: 0, sessions: {} });
  button(tree, t("chatImport.importSelected", { count: 1 })).props.onClick(); await settle();
  expect(api.commitChatImport).toHaveBeenCalledExactlyOnceWith("token", ["a"]);
  expect(text(draw())).toContain(t("chatImport.result", { imported: 1, duplicates: 0 }));
});
it("searches titles, clears selection and cancels the pending preview on close", async () => {
  let tree = await open(); button(tree, t("chatImport.all")).props.onClick();
  button(draw(), t("chatImport.none")).props.onClick();
  expect(button(draw(), t("chatImport.importSelected", { count: 0 })).props.disabled).toBe(true);
  nodes(draw()).find(n => n.type === "input" && n.props.placeholder).props.onChange({ target: { value: "New" } });
  tree = draw(); expect(text(tree)).toContain("New chat"); expect(text(tree)).not.toContain("Old chat");
  button(tree, t("chatImport.close")).props.onClick(); await settle();
  expect(api.cancelChatImport).toHaveBeenCalledWith("token");
  expect(button(draw(), t("chatImport.title")).props["aria-expanded"]).toBe(false);
});
it("shows errors and allows retry while keeping the selected preview", async () => {
  let tree = await open(); button(tree, t("chatImport.all")).props.onClick();
  api.commitChatImport.mockRejectedValue(Error("Disk full"));
  button(draw(), t("chatImport.importSelected", { count: 1 })).props.onClick(); await settle();
  tree = draw(); expect(text(nodes(tree).find(n => n.props?.role === "alert"))).toBe("Disk full");
  expect(button(tree, t("chatImport.importSelected", { count: 1 })).props.disabled).toBe(false);
});
it("handles cancelling the file picker without an error", async () => {
  button(draw(), t("chatImport.title")).props.onClick(); api.previewChatImport.mockResolvedValue(null);
  button(draw(), t("chatImport.choose")).props.onClick(); await settle();
  expect(nodes(draw()).some(n => n.props?.role === "alert")).toBe(false);
});
