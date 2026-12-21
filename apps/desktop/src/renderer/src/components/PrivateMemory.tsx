import { useEffect, useRef, useState } from "react";
import { t } from "@vunemi/i18n";
import type { PrivateMemoryDocument, PrivateMemoryPreview, PrivateMemorySnapshot } from "../../../shared/ipc.js";
import { useStore } from "../store.js";

const button = "rounded-lg border border-line px-3 py-2 text-[12px] text-fg hover:bg-surface-2 disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-ember";
const field = "selectable w-full rounded-lg border border-line bg-surface px-3 py-2 text-[13px] text-fg focus-visible:ring-2 focus-visible:ring-ember disabled:opacity-50";
const message = (e: unknown) => e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(e);
export function PrivateMemory() {
  const model = useStore(s => s.model);
  const running = useStore(s => s.running);
  const [snapshot, setSnapshot] = useState<PrivateMemorySnapshot | null>(null);
  const [owner, setOwner] = useState("");
  const [summary, setSummary] = useState("");
  const [preview, setPreview] = useState<PrivateMemoryPreview | null>(null);
  const [folder, setFolder] = useState<{token: string; name: string; count: number} | null>(null);
  const [details, setDetails] = useState(false);
  const [selected, setSelected] = useState(new Set<string>());
  const [doc, setDoc] = useState<PrivateMemoryDocument | null>(null);
  const [docText, setDocText] = useState("");
  const [busy, setBusy] = useState<"read" | "save" | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(50);
  const token = useRef<string | null>(null), mounted = useRef(true);
  const apply = (next: PrivateMemorySnapshot) => { setSnapshot(next); setOwner(next.owner); setSummary(next.summary); };
  const reload = async () => {
    setError("");
    try { const next = await window.vunemi.getPrivateMemory(); if (mounted.current) apply(next); }
    catch (e) { if (mounted.current) setError(message(e)); }
  };
  useEffect(() => {
    mounted.current = true; void reload();
    return () => { mounted.current = false; if (token.current) void window.vunemi.cancelPrivateMemory(token.current).catch(() => {}); };
  }, []);
  const cancel = () => {
    if (token.current) void window.vunemi.cancelPrivateMemory(token.current).catch(() => {});
    token.current = null; setPreview(null); setFolder(null); setDetails(false); setSelected(new Set());
    setOwner(snapshot?.owner ?? ""); setSummary(snapshot?.summary ?? "");
  };
  const perform = async (action: () => Promise<void>, kind: "read" | "save" = "save") => {
    setBusy(kind); setError(""); setStatus("");
    try { await action(); } catch (e) { if (mounted.current) setError(message(e)); }
    finally { if (mounted.current) setBusy(null); }
  };
  const choose = () => perform(async () => {
    const next = await window.vunemi.choosePrivateMemoryFolder();
    if (!next) return;
    if (!mounted.current) { await window.vunemi.cancelPrivateMemory(next.token); return; }
    if (token.current) await window.vunemi.cancelPrivateMemory(token.current);
    token.current = next.token; setFolder(next); setPreview(null); setDetails(false); setFilter("");
    if (owner.trim() && model) await prepare(next.token);
  }, "read");
  const prepare = async (folderToken: string) => {
    if (!model) throw Error(t("privateMemory.needModel"));
    const next = await window.vunemi.previewPrivateMemory(owner, model, summary, folderToken);
    if (!mounted.current) { if (next) await window.vunemi.cancelPrivateMemory(next.token); return; }
    if (next) { token.current = next.token; setPreview(next); setSummary(next.summary); setSelected(new Set(next.documents.filter(d => !d.exists).map(d => d.id))); }
  };
  const commit = () => perform(async () => {
    if (!preview) return;
    const next = await window.vunemi.commitPrivateMemory(preview.token, [...selected], summary);
    token.current = null;
    if (mounted.current) { apply(next.snapshot); setFolder(null); setDetails(false); setPreview(null); setSelected(new Set()); setStatus(t("privateMemory.result", { imported: next.imported, skipped: next.skipped })); }
  });
  const showDocument = (id: string) => perform(async () => {
    const next = await window.vunemi.getPrivateMemoryDocument(id);
    if (mounted.current) { setDoc(next); setDocText(next.text); }
  }, "read");
  const documents = (preview?.documents ?? snapshot?.documents ?? []).filter(d => d.title.toLocaleLowerCase().includes(filter.toLocaleLowerCase()));
  return <section aria-labelledby="private-memory-heading" className="mt-6 rounded-xl border border-line bg-surface p-4">
    <h3 id="private-memory-heading" className="text-[15px] font-semibold text-fg">{t("privateMemory.title")}</h3>
    <p className="mt-1 text-[12px] text-muted">{t("privateMemory.description")}</p>
    <div className="mt-4 space-y-3">
      {!preview && <button type="button" className={`${button} bg-ember text-white`} disabled={!!busy || !snapshot || running || !!doc} onClick={() => void choose()}>{t("privateMemory.importFolder")}</button>}
      {folder && <p className="text-[13px] text-fg">{t("privateMemory.folderReady", { name: folder.name, count: folder.count })}</p>}
      {folder && !preview && <p className="text-[12px] text-muted">{t("privateMemory.ownerHint")}</p>}
      {(folder || snapshot?.owner) && <>

      <label className="block text-[12px] text-muted">{t("privateMemory.owner")}<input value={owner} maxLength={100} disabled={!!busy || !!snapshot?.owner || !!preview} onChange={e => setOwner(e.target.value)} className={field} /></label>
      {(preview || snapshot?.owner) && <><label className="block text-[12px] text-muted">{t("privateMemory.summary")}<textarea rows={5} maxLength={1200} value={summary} disabled={!!busy || !snapshot} onChange={e => setSummary(e.target.value)} className={field} /></label>
      <p className="text-[11.5px] text-faint">{summary.length}/1200 · {t("privateMemory.review")}</p></>}
      </>}
      {folder && !preview && <div className="flex gap-2"><button type="button" className={button} disabled={!!busy || !owner.trim() || !model} onClick={() => void perform(() => prepare(folder.token), "read")}>{t("privateMemory.prepare")}</button><button type="button" className={button} disabled={!!busy} onClick={cancel}>{t("privateMemory.cancel")}</button></div>}
      <div className="flex flex-wrap gap-2">
        {!folder && snapshot?.owner && !preview && <button type="button" className={button} disabled={!!busy || !snapshot || !owner.trim() || (summary === snapshot.summary && owner === snapshot.owner)} onClick={() => void perform(async () => {
          if (!snapshot) return; const next = await window.vunemi.savePrivateProfile(snapshot.revision, owner, summary); if (mounted.current) { apply(next); setStatus(t("privateMemory.saved")); }
        })}>{t("privateMemory.saveProfile")}</button>}
        {!!snapshot?.documents.length && <button type="button" className={button} disabled={!!busy || !!folder || !!preview || !!doc} onClick={() => void reload()}>{t("privateMemory.reload")}</button>}
      </div>
      {!model && <p className="text-[12px] text-muted">{t("privateMemory.needModel")}</p>}
      {busy && <p role="status" className="text-[12px] text-muted">{t(busy === "read" ? "privateMemory.working" : "privateMemory.saving")}</p>}
      {error && <div role="alert" className="text-[12px] text-danger">{error} <button type="button" className={button} onClick={() => useStore.getState().openSettings("vault")}>{t("privateMemory.unlock")}</button></div>}
      {status && <p role="status" className="text-[12px] text-muted">{status}</p>}
      {preview?.warning && <p role="status" className="text-[12px] text-warn">{preview.warning}</p>}
      {preview && <><p className="text-[12px] text-muted">{t("privateMemory.ready", {count: selected.size})}</p><button type="button" className={button} onClick={() => setDetails(value => !value)}>{t("privateMemory.showFiles")}</button></>}
      {(!preview && !!snapshot?.documents.length || preview && details) && <>
      <h4 className="text-[13px] font-medium text-fg">{preview ? t("privateMemory.choose") : t("privateMemory.archive")} ({preview?.documents.length ?? snapshot?.documents.length ?? 0})</h4>
      <input aria-label={t("privateMemory.search")} value={filter} onChange={e => { setFilter(e.target.value); setLimit(50); }} className={field} />
      {preview && <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={!!busy} onClick={() => setSelected(new Set(preview.documents.filter(d => !d.exists).map(d => d.id)))}>{t("privateMemory.selectAll")}</button>
        <button type="button" className={button} disabled={!!busy} onClick={() => setSelected(new Set())}>{t("privateMemory.clearSelection")}</button>
      </div>}
      <ul className="max-h-72 space-y-2 overflow-y-auto text-[12px] text-muted">
        {documents.slice(0, limit).map(d => <li key={d.id} className="flex items-center gap-2 break-words">
          {preview ? <label className="flex gap-2"><input type="checkbox" disabled={!!busy || ("exists" in d && d.exists)} checked={selected.has(d.id)} onChange={() => setSelected(previous => { const next = new Set(previous); if (next.has(d.id)) next.delete(d.id); else next.add(d.id); return next; })} /><span>{d.title}{"exists" in d && d.exists && ` · ${t("privateMemory.existing")}`}{"otherPerson" in d && d.otherPerson && ` · ${t("privateMemory.includePeople")}`}</span></label>
            : <><span className="min-w-0 flex-1">{d.title} · {t("privateMemory.chars", { count: d.chars })}</span><button type="button" className={button} disabled={!!busy || !!doc} onClick={() => void showDocument(d.id)}>{t("privateMemory.edit")}</button></>}
        </li>)}
      </ul>
      {documents.length > limit && <button type="button" className={button} onClick={() => setLimit(n => n + 50)}>{t("chatImport.more")}</button>}
      </>}
      {!folder && !preview && snapshot?.documents.length === 0 && <p className="text-[12px] text-muted">{t("privateMemory.empty")}</p>}
      {preview && <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={!!busy || !selected.size} onClick={() => void commit()}>{t("privateMemory.importSelected", { count: selected.size })}</button><button type="button" className={button} disabled={!!busy} onClick={cancel}>{t("privateMemory.cancel")}</button></div>}
      {doc && <div className="space-y-2 rounded-lg border border-line p-3"><h4 className="text-[13px] text-fg">{doc.title}</h4><textarea rows={10} aria-label={t("privateMemory.editor")} value={docText} disabled={!!busy} onChange={e => setDocText(e.target.value)} className={field} /><div className="flex gap-2"><button type="button" className={button} disabled={!!busy || docText === doc.text} onClick={() => void perform(async () => {
        const next = await window.vunemi.updatePrivateMemoryDocument(doc.revision, doc.id, docText); if (mounted.current) { apply(next); setDoc(null); setStatus(t("privateMemory.saved")); }
      })}>{t("privateMemory.saveNote")}</button><button type="button" className={button} disabled={!!busy} onClick={() => setDoc(null)}>{t("privateMemory.close")}</button></div></div>}
      <p className="text-[11.5px] text-faint">{t("privateMemory.relevance")} {t("privateMemory.sourceFiles")}</p>
    </div>
  </section>;
}
