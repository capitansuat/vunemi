import { open } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { t } from "@vunemi/i18n";
import type { ChatImportPreview } from "../shared/ipc.js";
import { MAX_EXPORT_BYTES, parseChatExport, importedSessionId, type ImportedChat } from "./chat-import.js";
import type { SessionStore } from "./sessions.js";

/** Only native-picked files enter here. Selection IPC carries IDs, never paths or transcripts. */
export class ChatImportService {
  private pending: { token: string; chats: Map<string, ImportedChat>; expires: number } | null = null;
  constructor(private readonly store: Pick<SessionStore, "hasImportedChat" | "importChat">, private readonly now = Date.now) {}

  async previewFile(path: string): Promise<ChatImportPreview> {
    this.pending = null;
    const file = await open(path, "r");
    let text: string;
    try {
      const stat = await file.stat();
      if (!stat.isFile()) throw Error(t("chatImport.invalid"));
      if (stat.size > MAX_EXPORT_BYTES) throw Error(t("chatImport.tooLarge"));
      // Bounded read also handles a file growing after stat.
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of file.createReadStream({ autoClose: false })) {
        bytes += chunk.length;
        if (bytes > MAX_EXPORT_BYTES) throw Error(t("chatImport.tooLarge"));
        chunks.push(chunk);
      }
      text = Buffer.concat(chunks).toString("utf8");
    } finally { await file.close(); }
    return this.preview(text);
  }

  preview(text: string): ChatImportPreview {
    this.pending = null;
    const { chats, skipped } = parseChatExport(text);
    const token = randomUUID();
    this.pending = { token, chats: new Map(chats.map(c => [importedSessionId(c), c])), expires: this.now() + 30 * 60_000 };
    return { token, skipped, chats: chats.map(c => ({ id: importedSessionId(c), title: c.title, source: c.source, messages: c.messages.length, updatedAt: c.updatedAt, exists: this.store.hasImportedChat(c) })) };
  }

  commit(token: unknown, ids: unknown): { imported: number; duplicates: number } {
    const pending = this.pending;
    if (!pending || token !== pending.token || this.now() > pending.expires) throw Error(t("chatImport.expired"));
    if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== "string" || !pending.chats.has(id))) throw Error(t("chatImport.selection"));
    let imported = 0, duplicates = 0;
    // Retain pending on write failure; retry skips entries already committed.
    for (const id of new Set(ids as string[])) {
      if (this.store.importChat(pending.chats.get(id)!)) imported++;
      else duplicates++;
    }
    this.pending = null;
    return { imported, duplicates };
  }

  cancel(token: unknown): void { if (token === this.pending?.token) this.pending = null; }
}
