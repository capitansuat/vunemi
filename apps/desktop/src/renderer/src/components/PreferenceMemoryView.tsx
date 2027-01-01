import { useState } from "react";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import { t } from "@vunemi/i18n";
import type { PreferenceRow } from "../../../shared/ipc.js";

export function PreferenceMemoryView() {
  const [rows, setRows] = useState<PreferenceRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  return <details className="my-5 rounded-xl border border-line bg-surface p-4" onToggle={async event => {
    if (!event.currentTarget.open || pending) return;
    setPending(true);
    setFailed(false);
    try { setRows(await window.vunemi.preferenceMemory()); }
    catch { setFailed(true); }
    finally { setPending(false); }
  }}>
    <summary className="cursor-pointer text-[13px] font-medium text-fg">{t("chatTask.preferences.title")}</summary>
    <p className="mt-2 text-xs leading-relaxed text-muted">{t("chatTask.preferences.description")}</p>
    <div aria-busy={pending} className="mt-3 text-xs">
      {failed ? <p role="alert" className="text-danger">{t("chatTask.preferences.error")}</p>
        : rows && <PreferenceRows rows={rows} />}
      {rows && rows.length>0 && <div className="mt-3 flex flex-wrap gap-3">
        {(["answer","work"] as const).filter(role=>rows.some(row=>row.target===role)).map(role=>
          <button key={role} type="button" disabled={pending} className="rounded-md border border-line px-2 py-1"
            onClick={async()=>{
              if(!window.confirm(t("chatTask.preferences.confirm",{role:t(`chatTask.feedback.${role}`)})))return;
              setPending(true);
              setFailed(false);
              try {setRows(await window.vunemi.resetPreference(role));}
              catch {setFailed(true);}
              finally {setPending(false);}
            }}>{t("chatTask.preferences.reset")} · {t(`chatTask.feedback.${role}`)}</button>)}
      </div>}
    </div>
  </details>;
}

export function PreferenceRows({rows}: {rows: PreferenceRow[]}) {
  if (!rows.length) return <p className="text-faint">{t("chatTask.preferences.empty")}</p>;
  return <ul className="max-h-80 divide-y divide-line overflow-y-auto">
    {rows.map(({task, target, primary, workers, up, down}) =>
      <li key={JSON.stringify([task,target,primary,workers])} className="flex items-center gap-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-fg">{t(`chatTask.preferences.${task}`)} · {t(`chatTask.feedback.${target}`)}</p>
          <p className="mt-1 break-all text-muted"><bdi>{primary}</bdi>
            {workers.map(id => <span key={id}> + <bdi>{id}</bdi></span>)}</p>
        </div>
        {(["up","down"] as const).map(value => {
          const Icon = value === "up" ? ThumbsUp : ThumbsDown;
          return <span key={value} className="flex items-center gap-1 tabular-nums text-muted">
            <Icon size={14} aria-hidden="true" /><span className="sr-only">{t(`chatTask.feedback.${value}`)} </span>
            {value === "up" ? up : down}
          </span>;
        })}
      </li>)}
  </ul>;
}
