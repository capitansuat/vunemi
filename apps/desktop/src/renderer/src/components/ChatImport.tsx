import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { t } from "@vunemi/i18n";
import type { ChatImportPreview } from "../../../shared/ipc.js";
import { dayLabel } from "../lib/time.js";

const button = "rounded-md border border-line px-2 py-1.5 text-[12px] hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ember disabled:opacity-50";
export function ChatImport() {
  const [expanded, setExpanded] = useState(false);
  const [preview, setPreview] = useState<ChatImportPreview | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(50);
  const [busy, setBusy] = useState<"read" | "save" | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ imported: number; duplicates: number } | null>(null);
  const token = useRef<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; if (token.current) void window.vunemi.cancelChatImport(token.current).catch(() => {}); };
  }, []);
  const cancel = () => {
    if (token.current) void window.vunemi.cancelChatImport(token.current).catch(() => {});
    token.current = null;
    setPreview(null); setSelected(new Set()); setError(""); setResult(null); setExpanded(false);
  };
  const choose = async () => {
    setBusy("read"); setError(""); setResult(null);
    try {
      if (token.current) await window.vunemi.cancelChatImport(token.current);
      token.current = null; setPreview(null); setSelected(new Set());
      const next = await window.vunemi.previewChatImport();
      if (!mounted.current) { if (next) void window.vunemi.cancelChatImport(next.token).catch(() => {}); return; }
      token.current = next?.token ?? null; setPreview(next); setQuery(""); setLimit(50);
    } catch (e) { if (mounted.current) setError(errorText(e)); }
    finally { if (mounted.current) setBusy(null); }
  };
  const commit = async () => {
    if (!preview || !selected.size) return;
    setBusy("save"); setError("");
    try {
      const next = await window.vunemi.commitChatImport(preview.token, [...selected]);
      token.current = null;
      if (mounted.current) { setResult(next); setPreview(null); setSelected(new Set()); }
    } catch (e) { if (mounted.current) setError(errorText(e)); }
    finally { if (mounted.current) setBusy(null); }
  };
  const filtered = preview?.chats.filter(c => c.title.toLocaleLowerCase().includes(query.toLocaleLowerCase())) ?? [];
  return <section className="mb-3 px-2.5 text-[12px] text-muted">
    <button type="button" aria-expanded={expanded} aria-controls="chat-import-panel" disabled={!!busy} onClick={() => expanded ? cancel() : setExpanded(true)} className="flex w-full items-center gap-2 rounded-md py-2 text-left hover:text-fg focus-visible:ring-2 focus-visible:ring-ember"><Download size={14} />{t("chatImport.title")}</button>
    {expanded && <div id="chat-import-panel" className="space-y-2 rounded-lg border border-line p-2">
      <p className="text-[11.5px] leading-snug">{t("chatImport.hint")}</p>
      <button type="button" className={button} disabled={!!busy} onClick={() => void choose()}>{t("chatImport.choose")}</button>
      {busy && <p role="status">{t(busy === "read" ? "chatImport.working" : "chatImport.saving")}</p>}
      {error && <p role="alert" className="break-words text-danger">{error}</p>}
      {result && <p role="status">{t("chatImport.result", result)}</p>}
      {preview && <>
        {preview.skipped > 0 && <p role="status">{t("chatImport.skipped", { count: preview.skipped })}</p>}
        <input aria-label={t("chatImport.search")} placeholder={t("chatImport.search")} value={query} disabled={!!busy} onChange={e => { setQuery(e.target.value); setLimit(50); }} className="w-full rounded border border-line bg-surface-2 px-2 py-1.5 text-fg" />
        <div className="flex flex-wrap gap-1">
          <button type="button" className={button} disabled={!!busy} onClick={() => setSelected(new Set(preview.chats.filter(c => !c.exists).map(c => c.id)))}>{t("chatImport.all")}</button>
          <button type="button" className={button} disabled={!!busy} onClick={() => setSelected(new Set())}>{t("chatImport.none")}</button>
        </div>
        <ul aria-label={t("chatImport.title")} className="max-h-72 space-y-2 overflow-y-auto">
          {filtered.slice(0, limit).map(c => <li key={c.id}><label className={`flex gap-2 ${c.exists ? "opacity-60" : ""}`}>
            <input type="checkbox" className="mt-1 shrink-0" disabled={!!busy || c.exists} checked={selected.has(c.id)} onChange={() => setSelected(previous => { const next = new Set(previous); if (next.has(c.id)) next.delete(c.id); else next.add(c.id); return next; })} />
            <span className="min-w-0 break-words"><span className="text-fg">{c.title}</span><span className="block text-[11px]">{c.source === "chatgpt" ? "ChatGPT" : "Claude"} · {dayLabel(c.updatedAt)} · {t("chatImport.messages", { count: c.messages })}{c.exists && ` · ${t("chatImport.exists")}`}</span></span>
          </label></li>)}
        </ul>
        {filtered.length > limit && <button type="button" className={button} disabled={!!busy} onClick={() => setLimit(n => n + 50)}>{t("chatImport.more")}</button>}
        <button type="button" className={button} disabled={!!busy || !selected.size} onClick={() => void commit()}>{t("chatImport.importSelected", { count: selected.size })}</button>
      </>}
      <button type="button" className={button} disabled={!!busy} onClick={cancel}>{t("chatImport.close")}</button>
    </div>}
  </section>;
}
function errorText(e: unknown): string {
  return e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(e);
}
