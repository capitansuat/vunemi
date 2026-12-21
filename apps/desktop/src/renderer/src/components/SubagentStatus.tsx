import { useEffect, useState } from "react";
import { getLocale, t } from "@vunemi/i18n";
import type { ModelsMemoryView } from "../../../shared/ipc.js";
import type { CallView } from "../lib/fold.js";
import { formatGB } from "../lib/format.js";
import { shortModelName } from "../lib/labels.js";

export function memoryForAgent(view: ModelsMemoryView, model: string): number | null {
  if (view.subagent?.model === model) return view.subagent.bytes;
  return view.chatModel === model ? view.residents.find(r => r.id === "chat" && r.loaded)?.bytes ?? null : null;
}

export function SubagentStatus({agent,live}:{agent:NonNullable<CallView["subagent"]>;live:boolean}) {
  const [bytes,setBytes]=useState<number|null>(null);
  useEffect(()=>{
    if (!live || !agent.model.startsWith("vunemi:")) return;
    let active=true;
    let timer:ReturnType<typeof setTimeout>;
    const refresh=async()=>{
      try {
        const view=await window.vunemi.modelsMemory();
        if(active)setBytes(memoryForAgent(view,agent.model));
      } catch { if(active)setBytes(null); }
      if(active)timer=setTimeout(refresh,1200);
    };
    void refresh();
    return ()=>{active=false;clearTimeout(timer);};
  },[live,agent.model]);
  return <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-1.5 text-[12px] text-muted">
    <span title={agent.model} className="truncate text-fg">{shortModelName(agent.model)}</span>
    <span>{t(agent.parallel?"model.sources.parallel":"model.sources.sequential")}</span>
    {live && <span className="tabular-nums">RAM {bytes===null?"—":"≈ "+formatGB(bytes,getLocale())}</span>}
    {agent.serialRetry && <span>{t("model.sources.serialRetry")}</span>}
    {agent.needsReview && <span className="text-ember">{t("model.sources.checkSources")}</span>}
  </div>;
}
