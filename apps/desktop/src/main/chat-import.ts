/** Text-only, inert conversation exports. Never replay tools or provider instructions. */
import { createHash } from "node:crypto";
import type { AgentEvent, ChatMessage } from "@vunemi/agent-core";
import { t } from "@vunemi/i18n";

export interface ImportedChat {
  source: "chatgpt" | "claude";
  externalId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: { role: "user" | "assistant"; text: string; at: number }[];
}
export const MAX_EXPORT_BYTES = 128 * 1024 * 1024;
type RecordValue = Record<string, unknown>;
const record = (v: unknown): RecordValue => v !== null && typeof v === "object" && !Array.isArray(v) ? v as RecordValue : {};
const string = (v: unknown): string => typeof v === "string" ? v : "";
function time(v: unknown, fallback: number): number {
  const n = typeof v === "number" ? v * 1000 : typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= 8.64e15 ? n : fallback;
}
function textBlocks(v: unknown): string {
  if (!Array.isArray(v)) return "";
  return v.flatMap(block => {
    const b = record(block);
    return b.type === "text" && typeof b.text === "string" ? [b.text] : [];
  }).join("\n\n");
}

export function parseChatExport(text: string): { chats: ImportedChat[]; skipped: number } {
  if (Buffer.byteLength(text) > MAX_EXPORT_BYTES) throw Error(t("chatImport.tooLarge"));
  let value: unknown;
  try { value = JSON.parse(text.replace(/^\uFEFF/, "")); }
  catch { throw Error(t("chatImport.invalid")); }
  const entries = Array.isArray(value) ? value : [value];
  if (entries.length > 50_000) throw Error(t("chatImport.tooLarge"));
  const chats: ImportedChat[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (const entry of entries) {
    try {
      const c = record(entry);
      const source = Array.isArray(c.chat_messages) ? "claude" : c.mapping && typeof c.mapping === "object" ? "chatgpt" : null;
      if (!source) { skipped++; continue; }
      const createdAt = time(source === "claude" ? c.created_at : c.create_time, 0);
      const messages = source === "claude" ? claudeMessages(c, createdAt) : chatgptMessages(c, createdAt);
      if (!messages.length) { skipped++; continue; }
      const externalId = string(source === "claude" ? c.uuid : c.id || c.conversation_id) || createHash("sha256").update(JSON.stringify(messages)).digest("hex");
      const key = `${source}:${externalId}`;
      if (seen.has(key)) { skipped++; continue; }
      seen.add(key);
      chats.push({ source, externalId, title: (string(source === "claude" ? c.name : c.title).trim() || messages[0]!.text).slice(0, 80), createdAt,
        updatedAt: time(source === "claude" ? c.updated_at : c.update_time, messages.at(-1)!.at), messages });
    } catch { skipped++; }
  }
  if (!chats.length) throw Error(t("chatImport.invalid"));
  return { chats, skipped };
}

function chatgptMessages(c: RecordValue, fallback: number): ImportedChat["messages"] {
  const mapping = record(c.mapping);
  const ids = Object.keys(mapping);
  if (ids.length > 100_000) throw Error("Too many messages");
  // Without an explicit active branch, only an unambiguous chain is safe.
  const parents = new Set(ids.map(id => string(record(mapping[id]).parent)).filter(Boolean));
  const leaves = ids.filter(id => !parents.has(id));
  let id = string(c.current_node) || (leaves.length === 1 ? leaves[0] : "");
  if (!id) throw Error("Ambiguous branch");
  const chain: RecordValue[] = [];
  const visited = new Set<string>();
  while (id) {
    if (visited.has(id) || !Object.hasOwn(mapping, id)) throw Error("Broken branch");
    visited.add(id);
    const node = record(mapping[id]);
    chain.push(record(node.message));
    id = string(node.parent);
  }
  return chain.reverse().flatMap(m => {
    const role = record(m.author).role;
    if (role !== "user" && role !== "assistant") return [];
    if (record(m.metadata).is_visually_hidden_from_conversation === true) return [];
    // Tool-targeted assistant content and analysis are not visible chat replies.
    if (role === "assistant" && ((m.recipient && m.recipient !== "all") || (m.channel && m.channel !== "final"))) return [];
    const content = record(m.content);
    if (content.content_type !== "text" && content.content_type !== "multimodal_text") return [];
    const text = Array.isArray(content.parts) ? content.parts.filter((p): p is string => typeof p === "string").join("\n") : "";
    return text.trim() ? [{ role, text, at: time(m.create_time, fallback) }] : [];
  });
}
function claudeMessages(c: RecordValue, fallback: number): ImportedChat["messages"] {
  const list = c.chat_messages as unknown[];
  if (list.length > 100_000) throw Error("Too many messages");
  // Some exports include branches. Follow the explicit leaf when present;
  // otherwise reject ambiguous trees instead of silently mixing answers.
  let ordered = list.map(record);
  if (ordered.some(m => string(m.parent_message_uuid) && m.parent_message_uuid !== "00000000-0000-0000-0000-000000000000")) {
    const byId = new Map(ordered.map(m => [string(m.uuid), m]));
    const parents = new Set(ordered.map(m => string(m.parent_message_uuid)));
    const leaves = ordered.filter(m => !parents.has(string(m.uuid)));
    let id = string(c.current_leaf_message_uuid) || (leaves.length === 1 ? string(leaves[0]!.uuid) : "");
    if (!id) throw Error("Ambiguous branch");
    const chain: RecordValue[] = [], seen = new Set<string>();
    while (id && id !== "00000000-0000-0000-0000-000000000000") {
      if (seen.has(id) || !byId.has(id)) throw Error("Broken branch");
      seen.add(id);
      const m = byId.get(id)!;
      chain.push(m);
      id = string(m.parent_message_uuid);
    }
    ordered = chain.reverse();
  }
  return ordered.flatMap(m => {
    const role = m.sender === "human" ? "user" : m.sender === "assistant" ? "assistant" : null;
    if (!role) return [];
    const text = Array.isArray(m.content) && m.content.length ? textBlocks(m.content) : string(m.text);
    return text.trim() ? [{ role, text, at: time(m.created_at, fallback) }] : [];
  });
}

/** Stable even after the user renames or continues an imported chat. */
export const importedSessionId = (chat: Pick<ImportedChat, "source" | "externalId">): string =>
  `s_${createHash("sha256").update(JSON.stringify([chat.source, chat.externalId])).digest("hex").slice(0, 40)}`;

export function importedTranscript(chat: ImportedChat, sessionId: string): { history: ChatMessage[]; events: AgentEvent[] } {
  const history: ChatMessage[] = [], events: AgentEvent[] = [];
  let runId = "", stepId = "", step = 0, endAt = chat.createdAt;
  const finish = () => { if (runId) events.push({ type: "run.finished", runId, status: "done", detail: "", at: endAt }); };
  for (const [i, message] of chat.messages.entries()) {
    history.push({ role: message.role, content: message.text });
    if (message.role === "user" || !runId) {
      finish();
      runId = `${sessionId}.import${i}`;
      step = 0;
      events.push({ type: "run.started", runId, goal: message.role === "user" ? message.text : "", model: chat.source === "chatgpt" ? "ChatGPT" : "Claude", at: message.at });
    }
    endAt = message.at;
    if (message.role === "assistant") {
      stepId = `${runId}.s${step}`;
      events.push({ type: "step.started", runId, stepId, index: step++, at: message.at }, { type: "message.delta", runId, stepId, text: message.text });
    }
  }
  finish();
  return { history, events };
}
