import { mkdtempSync, rmSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseChatExport, importedSessionId } from "../../src/main/chat-import.js";
import { SessionStore } from "../../src/main/sessions.js";
import { ChatImportService } from "../../src/main/chat-import-service.js";
import { foldEvent } from "../../src/renderer/src/lib/fold.js";

const node = (id: string, parent: string | null, role: string, text: string, extra = {}) => ({ id, parent, message: { author: { role }, content: { content_type: "text", parts: [text] }, create_time: 10, ...extra } });
const gpt = () => ({ id: "external-gpt", title: "A chat", create_time: 1, update_time: 12, current_node: "b", mapping: {
  root: node("root", null, "system", "never import instructions"),
  a: node("a", "root", "user", "A question"),
  b: node("b", "a", "assistant", "```ts\nconst x = 1;\n```"),
  other: node("other", "a", "assistant", "wrong branch"),
} });
const claude = () => ({ uuid: "external-claude", name: "Claude chat", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-02T00:00:00Z", chat_messages: [
  { uuid: "u", sender: "human", text: "Question", attachments: [{ extracted_content: "PRIVATE FILE" }] },
  { uuid: "a", sender: "assistant", text: "unsupported device placeholder", created_at: "2026-01-02T00:00:00Z", content: [{ type: "thinking", thinking: "hidden" }, { type: "tool_result", text: "secret tool output" }, { type: "text", text: "Actual answer\n\n```python\nprint(1)\n```" }] },
] });
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "vunemi-import-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("text-only export parser", () => {
  it("follows the selected ChatGPT branch and preserves code and dates", () => {
    const { chats } = parseChatExport(JSON.stringify([gpt()]));
    expect(chats[0]!.messages.map(m => m.text)).toEqual(["A question", "```ts\nconst x = 1;\n```"]);
    expect(chats[0]!).toMatchObject({ createdAt: 1000, updatedAt: 12000, source: "chatgpt" });
    expect(chats[0]!.messages[0]!.at).toBe(10000);
  });
  it("prefers Claude text blocks, omits thinking, tool output and attached files", () => {
    const chat = parseChatExport(JSON.stringify([claude()])).chats[0]!;
    expect(chat.messages.map(m => m.text)).toEqual(["Question", "Actual answer\n\n```python\nprint(1)\n```"]);
    expect(chat.updatedAt).toBe(Date.parse("2026-01-02T00:00:00Z"));
  });
  it("never falls back to placeholder text for a non-text-only content list", () => {
    const c = claude(); c.chat_messages[1]!.content = [{ type: "tool_result", text: "not chat" }];
    expect(parseChatExport(JSON.stringify([c])).chats[0]!.messages).toHaveLength(1);
  });
  it("excludes hidden, analysis and tool-targeted ChatGPT messages and object parts", () => {
    const c = gpt();
    c.mapping.b.message = { ...c.mapping.b.message, content: { content_type: "multimodal_text", parts: ["visible", { text: "image secret" } as unknown as string] } };
    expect(parseChatExport(JSON.stringify([c])).chats[0]!.messages.at(-1)?.text).toBe("visible");
    for (const extra of [{ channel: "analysis" }, { recipient: "python" }, { metadata: { is_visually_hidden_from_conversation: true } }]) {
      c.mapping.b = node("b", "a", "assistant", "hidden", extra);
      expect(parseChatExport(JSON.stringify([c])).chats[0]!.messages).toHaveLength(1);
    }
  });
  it("counts unsupported, empty and duplicate entries without dropping valid chats", () => {
    const parsed = parseChatExport(JSON.stringify([null, {}, { ...claude(), chat_messages: [] }, gpt(), gpt()]));
    expect(parsed.chats).toHaveLength(1); expect(parsed.skipped).toBe(4);
  });
  it("rejects malformed JSON, unknown data, broken and cyclic branches", () => {
    for (const text of ["bad", "{}", "null", "[]", JSON.stringify({ ...gpt(), current_node: "missing" })]) expect(() => parseChatExport(text)).toThrow();
    const c = gpt(); c.mapping.a.parent = "b";
    expect(() => parseChatExport(JSON.stringify([c]))).toThrow();
    expect(() => parseChatExport(JSON.stringify({ ...gpt(), current_node: null }))).toThrow();
  });
  it("uses an unambiguous chain when current_node is omitted", () => {
    const c = gpt(); delete (c.mapping as Partial<typeof c.mapping>).other;
    expect(parseChatExport(JSON.stringify({ ...c, current_node: null })).chats[0]!.messages).toHaveLength(2);
  });
  it("follows Claude parent chains and rejects ambiguous branches", () => {
    const c = { ...claude(), current_leaf_message_uuid: "a", chat_messages: [
      { uuid: "b", sender: "assistant", text: "wrong", parent_message_uuid: "u" },
      { uuid: "a", sender: "assistant", text: "right", parent_message_uuid: "u" },
      { uuid: "u", sender: "human", text: "hello", parent_message_uuid: "00000000-0000-0000-0000-000000000000" },
    ] };
    expect(parseChatExport(JSON.stringify(c)).chats[0]!.messages.map(m => m.text)).toEqual(["hello", "right"]);
    expect(() => parseChatExport(JSON.stringify({ ...c, current_leaf_message_uuid: null }))).toThrow();
  });
  it("supports BOM and stable fallback IDs without provider IDs", () => {
    const text = JSON.stringify({ ...gpt(), id: undefined });
    expect(importedSessionId(parseChatExport('\uFEFF' + text).chats[0]!)).toBe(importedSessionId(parseChatExport(text).chats[0]!));
  });
});

describe("import persistence and selection", () => {
  it("reopens a real timeline and model history without changing the current chat", () => {
    const store = new SessionStore(dir), current = store.currentId;
    const chat = parseChatExport(JSON.stringify([gpt()])).chats[0]!;
    expect(store.importChat(chat)).toBe(true); expect(store.currentId).toBe(current);
    const restarted = new SessionStore(dir), id = importedSessionId(chat);
    expect(restarted.list()[0]!.importedFrom).toBe("chatgpt");
    expect(statSync(join(dir, id + ".json")).mode & 0o777).toBe(0o600);
    const { history, events } = restarted.open(id);
    expect(history.map(m => m.content)).toEqual(chat.messages.map(m => m.text));
    expect(history.every(m => m.role === "user" || m.role === "assistant")).toBe(true);
    const timeline = events.reduce(foldEvent, []);
    expect(timeline[0]!.goal).toBe("A question");
    expect(timeline[0]!.steps[0]!.text).toBe(chat.messages[1]!.text);
    expect(timeline[0]!.status).toBe("done");
    restarted.rename(id, "Renamed locally");
    restarted.setHistory([...history, { role: "user", content: "Continue" }]);
    const before = readFileSync(join(dir, id + ".json"), "utf8");
    expect(new SessionStore(dir).importChat({ ...chat, title: "New external title" })).toBe(false);
    expect(readFileSync(join(dir, id + ".json"), "utf8")).toBe(before);
  });
  it("keeps unmatched user and assistant turns in order", () => {
    const chat = parseChatExport(JSON.stringify(claude())).chats[0]!;
    chat.messages = [{ role: "assistant", text: "First", at: 1 }, { role: "user", text: "Next", at: 2 }, { role: "user", text: "Again", at: 3 }];
    const store = new SessionStore(dir); store.importChat(chat);
    const opened = store.open(importedSessionId(chat));
    expect(opened.history).toHaveLength(3);
    expect(opened.events.reduce(foldEvent, []).map(r => r.goal)).toEqual(["", "Next", "Again"]);
  });
  it("imports only selected IDs, rejects injected IDs, and invalidates used tokens", () => {
    const store = new SessionStore(dir), service = new ChatImportService(store);
    const preview = service.preview(JSON.stringify([gpt(), claude()]));
    expect(() => service.commit(preview.token, [preview.chats[0]!.id, "../../anything"])).toThrow();
    expect(store.list()).toHaveLength(0);
    expect(service.commit(preview.token, [preview.chats[0]!.id, preview.chats[0]!.id])).toEqual({ imported: 1, duplicates: 0 });
    expect(store.list()).toHaveLength(1);
    expect(() => service.commit(preview.token, [preview.chats[1]!.id])).toThrow();
    const again = service.preview(JSON.stringify(gpt()));
    expect(again.chats[0]!.exists).toBe(true);
    expect(service.commit(again.token, [again.chats[0]!.id])).toEqual({ imported: 0, duplicates: 1 });
  });
  it("can retry a partial write without replacing already imported chats", () => {
    const store = new SessionStore(dir);
    let fail = true;
    const service = new ChatImportService({
      hasImportedChat: chat => store.hasImportedChat(chat),
      importChat: chat => {
        if (chat.source === "claude" && fail) { fail = false; throw Error("Disk full"); }
        return store.importChat(chat);
      },
    });
    const preview = service.preview(JSON.stringify([gpt(), claude()]));
    const ids = preview.chats.map(c => c.id);
    expect(() => service.commit(preview.token, ids)).toThrow("Disk full");
    expect(store.list()).toHaveLength(1);
    expect(service.commit(preview.token, ids)).toEqual({ imported: 1, duplicates: 1 });
    expect(store.list()).toHaveLength(2);
  });
  it("expires, cancels and replaces previews", () => {
    let now = 0;
    const service = new ChatImportService(new SessionStore(dir), () => now);
    const first = service.preview(JSON.stringify(gpt()));
    const second = service.preview(JSON.stringify(claude()));
    expect(() => service.commit(first.token, [first.chats[0]!.id])).toThrow();
    service.cancel(first.token);
    now = 31 * 60_000;
    expect(() => service.commit(second.token, [second.chats[0]!.id])).toThrow();
    const third = service.preview(JSON.stringify(gpt())); service.cancel(third.token);
    expect(() => service.commit(third.token, [third.chats[0]!.id])).toThrow();
  });
  it("reads native-selected JSON and reports invalid files", async () => {
    const service = new ChatImportService(new SessionStore(dir));
    const file = join(dir, "conversations.json"); writeFileSync(file, JSON.stringify([claude()]));
    expect((await service.previewFile(file)).chats[0]!.source).toBe("claude");
    await expect(service.previewFile(dir)).rejects.toThrow();
    writeFileSync(file, "invalid"); await expect(service.previewFile(file)).rejects.toThrow();
  });
});
