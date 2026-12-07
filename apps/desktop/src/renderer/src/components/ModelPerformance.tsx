import { useState } from "react";
import { t, getLocale } from "@vunemi/i18n";
import type { InstalledView, TuningView } from "../../../shared/ipc.js";

/** A user-started, bounded run; progress also survives leaving this settings page. */
export function ModelPerformance({ model, tuning, disabled }: { model: InstalledView; tuning?: TuningView; disabled: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const own = tuning?.id === model.id ? tuning : undefined;
  const running = tuning?.state === "running" || tuning?.state === "restoring";
  const result = model.performance;
  const number = (n: number) => n.toLocaleString(getLocale(), { maximumFractionDigits: 1 });
  async function start() {
    setError(null);
    try { await window.vunemi.engineTune(model.id); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  async function cancel() {
    try { await window.vunemi.engineTuneCancel(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  return <div className="mt-2 space-y-1 text-[11.5px] text-muted">
    <p>{t("tuning.hint")}</p>
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" disabled={disabled || running} onClick={() => void start()}
        className="rounded-md border border-line px-2 py-1 text-fg hover:bg-surface-2 disabled:opacity-50">{t("tuning.run")}</button>
      {own && running && <button type="button" disabled={own.state === "restoring"} onClick={() => void cancel()}
        className="rounded-md border border-line px-2 py-1 disabled:opacity-50">{t("tuning.cancel")}</button>}
    </div>
    {own && <p role="status" className={own.state === "failed" ? "text-danger" : "text-muted"}>
      {own.state === "running" ? t("tuning.running", { done: own.completed, total: own.total }) :
        own.state === "failed" ? t("tuning.failed", { error: own.error ?? "" }) : t(`tuning.${own.state}`)}
    </p>}
    {result && <p>{t("tuning.result", { before: number(result.baseline.generation), after: number(result.best.generation),
      promptBefore: number(result.baseline.prompt), promptAfter: number(result.best.prompt) })}{` · ${t("engine.installed.context")}: ${Math.round(result.context / 1024)}K`}</p>}
    {error && <p role="alert" className="text-danger">{error}</p>}
  </div>;
}
