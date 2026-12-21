/** Private memory lives only in an authenticated encrypted envelope, including its index. */
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SecretCrypto } from "@vunemi/vault";
import { t } from "@vunemi/i18n";
import type { PrivateMemorySnapshot, PrivateMemoryDocument } from "../../shared/ipc.js";

export const PROFILE_MAX = 1200;
export const ARCHIVE_MAX_BYTES = 8 * 1024 * 1024;
export const DOCUMENT_MAX = 256 * 1024;
export const DOCUMENTS_MAX = 1000;
export interface ArchiveInput { path: string; text: string }
interface Document extends ArchiveInput { id: string; importedHash: string; updatedAt: number }
interface Envelope { purpose: "vunemi-private-memory"; version: 1; revision: number; owner: string; summary: string; documents: Document[] }
const empty = (): Envelope => ({ purpose: "vunemi-private-memory", version: 1, revision: 0, owner: "", summary: "", documents: [] });
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export const documentId = (path: string) => hash(path.normalize("NFC").replace(/\\/g, "/"));
const validPath = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 512 && !v.startsWith("/") && !v.includes("\\") && !v.split("/").includes("..") && !/[\u0000-\u001f]/u.test(v) && /\.md$/i.test(v);
const validText = (v: unknown): v is string => typeof v === "string" && Buffer.byteLength(v) <= DOCUMENT_MAX && !v.includes("\0");
export function ownerName(input: unknown): string {
  if (typeof input !== "string" || !input.trim() || input.trim().length > 100 || /[\u0000-\u001f]/u.test(input)) throw Error(t("privateMemory.invalidOwner"));
  return input.trim();
}
const sameOwner = (a: string, b: string) => a.normalize("NFC").toLocaleLowerCase("tr").replace(/\s+/g, " ") === b.normalize("NFC").toLocaleLowerCase("tr").replace(/\s+/g, " ");

export class PrivateMemoryArchive {
  private readonly file: string;
  constructor(dir: string, private readonly crypto: SecretCrypto, private readonly now = Date.now) {
    this.file = join(dir, "private-memory.enc");
    mkdirSync(dir, { recursive: true });
  }
  snapshot(): PrivateMemorySnapshot {
    const data = this.read();
    return { revision: data.revision, owner: data.owner, summary: data.summary, profileMax: PROFILE_MAX,
      documents: data.documents.map(d => ({ id: d.id, title: d.path, chars: d.text.length, updatedAt: d.updatedAt })) };
  }
  document(id: unknown): PrivateMemoryDocument {
    const data = this.read(), doc = data.documents.find(d => d.id === id);
    if (!doc) throw Error(t("privateMemory.notFound"));
    return { revision: data.revision, id: doc.id, title: doc.path, text: doc.text };
  }
  saveProfile(revision: unknown, owner: unknown, summary: unknown): PrivateMemorySnapshot {
    const data = this.read(); this.requireRevision(data, revision); this.profile(data, owner, summary);
    this.write(data); return this.snapshot();
  }
  updateDocument(revision: unknown, id: unknown, text: unknown): PrivateMemorySnapshot {
    const data = this.read(); this.requireRevision(data, revision);
    if (!validText(text)) throw Error(t("privateMemory.tooLarge"));
    const doc = data.documents.find(d => d.id === id);
    if (!doc) throw Error(t("privateMemory.notFound"));
    doc.text = text; doc.updatedAt = this.now();
    this.write(data); return this.snapshot();
  }
  import(revision: unknown, owner: unknown, summary: unknown, inputs: unknown): { snapshot: PrivateMemorySnapshot; imported: number; skipped: number } {
    const data = this.read(); this.requireRevision(data, revision); this.profile(data, owner, summary);
    if (!Array.isArray(inputs) || !inputs.length || inputs.length > DOCUMENTS_MAX) throw Error(t("privateMemory.invalid"));
    let imported = 0, skipped = 0;
    for (const item of inputs) {
      if (!item || !validPath(item.path) || !validText(item.text)) throw Error(t("privateMemory.invalid"));
      const id = documentId(item.path);
      // Path is stable across exports and user edits. Never overwrite a reviewed edit.
      if (data.documents.some(d => d.id === id)) { skipped++; continue; }
      data.documents.push({ id, path: item.path, text: item.text, importedHash: hash(item.text), updatedAt: this.now() }); imported++;
    }
    this.write(data);
    return { snapshot: this.snapshot(), imported, skipped };
  }
  /** A short approved profile plus a few matching excerpts, never the entire archive. */
  context(request: unknown): { owner: string; summary: string; excerpts: { title: string; text: string }[] } {
    if (typeof request !== "string" || request.length > 100_000) throw Error(t("privateMemory.invalid"));
    const data = this.read();
    return { owner: data.owner, summary: data.summary, excerpts: relevantExcerpts(data.documents, request) };
  }
  clear(): void { rmSync(this.file, { force: true }); rmSync(this.file + ".tmp", { force: true }); }
  private profile(data: Envelope, owner: unknown, summary: unknown): void {
    const name = ownerName(owner);
    if (data.owner && !sameOwner(data.owner, name)) throw Error(t("privateMemory.ownerMismatch"));
    if (typeof summary !== "string" || summary.length > PROFILE_MAX || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(summary)) throw Error(t("privateMemory.summaryTooLong"));
    data.owner = name; data.summary = summary.trim();
  }
  private requireRevision(data: Envelope, revision: unknown): void {
    if (revision !== data.revision) throw Error(t("privateMemory.changed"));
  }
  private read(): Envelope {
    if (!this.crypto.available) throw Error(t("privateMemory.locked"));
    if (!existsSync(this.file)) return empty();
    try {
      const cipher = readFileSync(this.file);
      if (cipher.length > ARCHIVE_MAX_BYTES + 1024) throw Error("size");
      const data = JSON.parse(this.crypto.decrypt(cipher)) as Envelope;
      if (data?.purpose !== "vunemi-private-memory" || data.version !== 1 || !Number.isSafeInteger(data.revision) || data.revision < 0 || typeof data.owner !== "string" || typeof data.summary !== "string" || data.summary.length > PROFILE_MAX || !Array.isArray(data.documents) || data.documents.length > DOCUMENTS_MAX || data.documents.some(d => !d || !validPath(d.path) || !validText(d.text) || d.id !== documentId(d.path) || typeof d.importedHash !== "string" || !Number.isFinite(d.updatedAt))) throw Error("shape");
      return data;
    } catch { throw Error(t("privateMemory.unreadable")); }
  }
  private write(data: Envelope): void {
    if (data.documents.length > DOCUMENTS_MAX) throw Error(t("privateMemory.tooLarge"));
    data.revision++;
    const text = JSON.stringify(data);
    if (Buffer.byteLength(text) > ARCHIVE_MAX_BYTES) throw Error(t("privateMemory.tooLarge"));
    const cipher = this.crypto.encrypt(text);
    writeFileSync(this.file + ".tmp", cipher, { mode: 0o600 }); chmodSync(this.file + ".tmp", 0o600);
    renameSync(this.file + ".tmp", this.file);
  }
}

const STOP = new Set("about after again also and are can could does for from have how into just like more only please some than that the their them then there these they this those through very want was were what when where which who will with would your you benim bana beni bir bize buna bunu daha diye gibi hangi için ile nasıl neden olan olarak onun sana seni veya hakkında önce sonra lütfen sadece olsun yap yaz eder misin nedir ilgili".normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/ı/g, "i").split(" "));
function terms(text: string): string[] {
  return [...new Set((text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/ı/g, "i").match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter(w => !STOP.has(w)).map(w => w.length >= 6 ? w.slice(0, 5) : w))];
}
/** No disk index or embeddings: all comparison happens over decrypted RAM. */
export function relevantExcerpts(documents: readonly ArchiveInput[], request: string): { title: string; text: string }[] {
  const query = terms(request).slice(0, 30);
  if (!query.length) return [];
  const hits = documents.flatMap(doc => {
    const titleTerms = new Set(terms(doc.path.replace(/\.md$/i, "")));
    // Paragraph-size chunks cap what is sent even if the source note is long.
    return doc.text.split(/\n\s*\n/).flatMap(paragraph => {
      const chunks: string[] = [];
      for (let i = 0; i < paragraph.length; i += 1200) chunks.push(paragraph.slice(i, i + 1200));
      return chunks.map(text => {
        const body = new Set(terms(text)), matched = query.filter(q => body.has(q) || titleTerms.has(q));
        return { title: doc.path, text, score: matched.length + matched.filter(q => titleTerms.has(q)).length * 2 };
      });
    });
  }).filter(h => h.score >= 2 || (query.length === 1 && h.score >= 1)).sort((a, b) => b.score - a.score);
  const taken: { title: string; text: string }[] = [];
  let remaining = 4000;
  const seen = new Set<string>();
  for (const hit of hits) {
    if (seen.has(hit.text)) continue;
    seen.add(hit.text);
    const text = hit.text.slice(0, Math.min(1200, remaining - hit.title.length));
    if (!text) break;
    taken.push({ title: hit.title, text }); remaining -= text.length + hit.title.length;
    if (taken.length === 3 || remaining < 100) break;
  }
  return taken;
}
