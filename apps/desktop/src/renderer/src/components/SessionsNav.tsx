import { useShallow } from "zustand/react/shallow";
import { useState } from "react";
import { FolderOpen, FolderPlus, Folder, NotebookPen, Pencil, Plus, Trash2 } from "lucide-react";
import { RenameInput } from "./RenameInput.js";
import type { ProjectView, SessionSummary,AttentionItem,AttentionSnapshot } from "../../../shared/ipc.js";
import {attentionTasksForSession,attentionNavigationBlocked,attentionSessionGroups} from '../lib/task-attention.js';
import { clock, dayLabel } from "../lib/time.js";
import { useStore } from "../store.js";
import { t } from "@vunemi/i18n";

const errorText = (e: unknown) =>
  e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(e);

/**
 * Projects, each with its conversations, then the conversations that belong
 * to none. Switching is closed while a task runs: its events belong to the
 * conversation it started in.
 */
export function SessionsNav() {
  const { sessions, running, addProject,attention,attentionLoading,attentionError,refreshAttention,dismissAttention } = useStore(useShallow(s => ({ sessions: s.sessions, running: s.running, addProject: s.addProject, locale: s.locale,attention:s.attention,attentionLoading:s.attentionLoading,attentionError:s.attentionError,refreshAttention:s.refreshAttention,dismissAttention:s.dismissAttention })));
  const [filter, setFilter] = useState<'all'|'recoverable'|'attention'>('all');
  const recoverableOnly=filter==='recoverable',attentionMode=filter==='attention';
  const attentionSessions=new Set(attention?.items.map(item=>item.sessionId)??[]);
  const visibleSessions = (attentionMode?attentionSessionGroups(attention,sessions.sessions):sessions.sessions).filter(s => attentionMode?attentionSessions.has(s.id):!recoverableOnly || Boolean(s.interrupted));
  const [error, setError] = useState<string | null>(null);
  const reviews=attention?.items.filter(item=>item.reason==='review')??[];
  const known = new Set(sessions.projects.map((p) => p.id));
  const loose = visibleSessions.filter((s) => !s.projectId || !known.has(s.projectId));
  const freshHere = (projectId: string | undefined) =>
    !sessions.sessions.some((s) => s.id === sessions.current) && sessions.project === projectId;

  return (
    <div className="no-drag mt-5 flex min-h-0 flex-1 flex-col">
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-2.5 pb-2">
        <div className="mb-3 flex flex-wrap gap-1 px-2.5" role="group" aria-label={t("app.sessions.title")}>
          {(['all','recoverable','attention'] as const).map(value => <button key={value} type="button" aria-pressed={filter===value} onClick={() => {setFilter(value);if(value==='attention')void refreshAttention().catch(()=>{});}} className={`rounded-md px-2 py-1.5 text-[11.5px] focus-visible:ring-2 focus-visible:ring-ember ${filter===value ? "bg-surface-2 text-fg" : "text-muted hover:text-fg"}`}>{t(value==='attention'?'taskAttention.title':value==='recoverable'?'app.sessions.recoverable':'app.sessions.all')}{value==='recoverable'&&` (${sessions.sessions.filter(s=>s.interrupted).length})`}{value==='attention'&&attention&&` (${attention.items.length}${attention.truncated?'+':''})`}</button>)}
        </div>
        {attentionMode&&<div className="mb-3 space-y-2 px-2.5 text-[12px] text-muted">
          {attentionLoading&&<p role="status">{t('taskAttention.loading')}</p>}
          {attentionError&&<p role="alert">{t('taskAttention.error')} <span className="break-words">{errorText(attentionError)}</span></p>}
          {!attentionLoading&&!attentionError&&attention&&attention.items.length===0&&<p role="status">{t('taskAttention.empty')}</p>}
          {attention?.truncated&&<p role="status">{t('taskAttention.truncated')}</p>}
          <div className="flex flex-wrap gap-1.5">
            <button type="button" disabled={attentionLoading} onClick={()=>void refreshAttention().catch(()=>{})} className="rounded border border-line px-2 py-1 focus-visible:ring-2 focus-visible:ring-ember disabled:opacity-50">{t('taskAttention.refresh')}</button>
            {reviews.length>0&&<button type="button" disabled={attentionLoading} onClick={()=>{setError(null);void dismissAttention(reviews).catch(e=>setError(errorText(e)));}} className="rounded border border-line px-2 py-1 focus-visible:ring-2 focus-visible:ring-ember disabled:opacity-50">{t('taskAttention.seenAll')} ({reviews.length})</button>}
          </div>
          <p className="text-[11px] leading-snug text-faint">{t('taskAttention.aging')}</p>
        </div>}
        {recoverableOnly && visibleSessions.length === 0 && <p role="status" className="px-2.5 pb-3 text-[12px] text-muted">{t("app.sessions.noRecoverable")}</p>}
        {!attentionMode&&<div className="flex items-center justify-between px-2.5 pb-1.5">
          <span className="text-[11px] font-medium uppercase tracking-wide text-faint">{t("app.projects.title")}</span>
          <button
            type="button"
            aria-label={t("app.projects.new")}
            title={t("app.projects.new")}
            disabled={running}
            onClick={() => {
              setError(null);
              addProject().catch((e: unknown) => setError(errorText(e)));
            }}
            className="grid size-6 place-items-center rounded-md text-faint transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-50"
          >
            <FolderPlus size={14} />
          </button>
        </div>}
        {error && <p className="px-2.5 pb-1.5 text-[11.5px] leading-snug text-danger">{error}</p>}
        {!attentionMode&&sessions.projects.length === 0 && (
          <button
            type="button"
            disabled={running}
            onClick={() => {
              setError(null);
              addProject().catch((e: unknown) => setError(errorText(e)));
            }}
            className="w-full rounded-lg px-2.5 py-2 text-left text-[12px] leading-snug text-faint transition-colors hover:bg-surface-2 hover:text-muted disabled:opacity-50"
          >
            {t("app.projects.emptyHint")}
          </button>
        )}
        <ul className="space-y-0.5">
          {sessions.projects.filter(project=>!attentionMode||visibleSessions.some(session=>session.projectId===project.id)).map((project) => (
            <ProjectGroup
              key={project.id}
              project={project}
              items={visibleSessions.filter((s) => s.projectId === project.id)}
              fresh={filter==='all' && freshHere(project.id)}
              attentionMode={attentionMode} attention={attention}
            />
          ))}
        </ul>

        <div className="px-2.5 pt-4 pb-1.5 text-[11px] font-medium uppercase tracking-wide text-faint">{t("app.sessions.title")}</div>
        <ul className="space-y-0.5">
          {filter==='all' && freshHere(undefined) && <FreshRow />}
          {loose.map((s) => attentionMode?<AttentionSessionGroup key={s.id} session={s} items={attentionTasksForSession(attention,s.id)}/>:<SessionRow key={s.id} item={s} />)}
        </ul>
      </div>
    </div>
  );
}

function ProjectGroup({ project, items, fresh,attentionMode=false,attention=null }: { project: ProjectView; items: SessionSummary[]; fresh: boolean;attentionMode?:boolean;attention?:AttentionSnapshot|null }) {
  const { sessions, running, newSession, removeProject, revealProject } = useStore(useShallow(s => ({ sessions: s.sessions, running: s.running, newSession: s.newSession, removeProject: s.removeProject, revealProject: s.revealProject, locale: s.locale })));
  const openProjectNotes = useStore((s) => s.openProjectNotes);
  const [confirming, setConfirming] = useState(false);
  const here = sessions.project === project.id;
  if(attentionMode)return <li><div className="flex items-center gap-2 px-2.5 py-1.5 text-[13px] text-muted"><Folder size={14} aria-hidden="true"/><span className="min-w-0 break-words">{project.name}</span></div><ul className="ml-3.5 space-y-0.5 border-l border-line pl-1.5">{items.map(session=><AttentionSessionGroup key={session.id} session={session} items={attentionTasksForSession(attention,session.id)}/>)}</ul></li>;
  return (
    <li>
      <div className="group relative">
        <button
          type="button"
          disabled={running}
          onClick={() => void newSession(project.id)}
          title={t("app.projects.newIn", { name: project.name, folder: project.folder })}
          className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 pr-14 text-left text-[13px] transition-colors disabled:opacity-50 ${
            here ? "text-fg" : "text-muted hover:bg-surface-2 hover:text-fg"
          }`}
        >
          <Folder size={14} className={`shrink-0 ${here ? "text-ember" : "text-faint"}`} />
          <span className="min-w-0 flex-1 truncate">{project.name}</span>
          {project.missing && <span className="shrink-0 text-[11px] text-warn">{t("app.projects.missing")}</span>}
        </button>
        {confirming ? (
          <button
            type="button"
            onClick={() => {
              setConfirming(false);
              void removeProject(project.id);
            }}
            onBlur={() => setConfirming(false)}
            autoFocus
            title={t("app.projects.removeNote")}
            className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-md bg-danger px-1.5 py-0.5 text-[11px] font-medium text-white"
          >
            {t("app.projects.remove")}
          </button>
        ) : (
          <div className="absolute top-1/2 right-1 flex -translate-y-1/2 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
            <button
              type="button"
              aria-label={t("app.projects.newSessionLabel", { name: project.name })}
              title={t("app.projects.newSessionLabel", { name: project.name })}
              disabled={running}
              onClick={() => void newSession(project.id)}
              className="grid size-6 place-items-center rounded-md text-faint hover:text-fg disabled:hidden"
            >
              <Plus size={13} />
            </button>
            <button
              type="button"
              aria-label={t("app.projects.revealLabel", { name: project.name })}
              title={t("app.projects.revealLabel", { name: project.name })}
              disabled={project.missing}
              onClick={() => void revealProject(project.id)}
              className="grid size-6 place-items-center rounded-md text-faint hover:text-fg disabled:hidden"
            >
              <FolderOpen size={13} />
            </button>
            <button
              type="button"
              aria-label={t("workNotes.open", { name: project.name })}
              title={t("workNotes.open", { name: project.name })}
              onClick={() => openProjectNotes(project.id)}
              className="grid size-6 place-items-center rounded-md text-faint hover:text-fg disabled:hidden"
            >
              <NotebookPen size={13} />
            </button>
            <button
              type="button"
              aria-label={t("app.projects.removeLabel", { name: project.name })}
              title={t("app.projects.removeNote")}
              disabled={running}
              onClick={() => setConfirming(true)}
              className="grid size-6 place-items-center rounded-md text-faint hover:text-danger disabled:hidden"
            >
              <Trash2 size={13} />
            </button>
          </div>
        )}
      </div>
      {(fresh || items.length > 0) && (
        <ul className="ml-3.5 space-y-0.5 border-l border-line pl-1.5">
          {fresh && <FreshRow />}
          {items.map((s) => <SessionRow key={s.id} item={s} />)}
        </ul>
      )}
    </li>
  );
}

export function AttentionSessionGroup({session,items}:{session:SessionSummary;items:AttentionItem[]}){
  const {running,current,deleteSession}=useStore(useShallow(s=>({running:s.running,current:s.sessions.current,deleteSession:s.deleteSession})));
  const [confirming,setConfirming]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const title=session.title||t('app.sessions.untitled');
  return <li><div className="group flex items-start gap-1 px-2.5 pt-2 pb-1">
    <p className="min-w-0 flex-1 break-words text-[12px] font-medium text-muted">{title}</p>
    {confirming
      ?<button type="button" autoFocus onBlur={()=>setConfirming(false)} onClick={()=>{setConfirming(false);setError(null);void deleteSession(session.id).catch(e=>setError(errorText(e)));}} className="shrink-0 rounded-md bg-danger px-1.5 py-0.5 text-[11px] font-medium text-white">{t('common.delete')}</button>
      :<button type="button" aria-label={t('app.sessions.deleteLabel',{title})} title={t('app.sessions.deleteLabel',{title})} disabled={running&&session.id===current} onClick={()=>setConfirming(true)} className="grid size-5 shrink-0 place-items-center rounded-md text-faint opacity-0 transition-opacity group-hover:opacity-100 hover:text-danger focus-visible:opacity-100 disabled:hidden"><Trash2 size={12}/></button>}
  </div>{error&&<p role="alert" className="break-words px-2.5 pb-1 text-[11px] text-danger">{error}</p>}<ul className="space-y-1">{items.map(item=><AttentionTaskRow key={`${item.sessionId}:${item.taskId}`} item={item}/>)}</ul></li>;
}
export function AttentionTaskRow({item}:{item:AttentionItem}){
  const {running,sessions,attentionTarget}=useStore(useShallow(s=>({running:s.running,sessions:s.sessions,attentionTarget:s.attentionTarget})));
  const [error,setError]=useState<string|null>(null);
  const blocked=attentionNavigationBlocked(item,running,sessions.current);
  const current=attentionTarget?.sessionId===item.sessionId&&attentionTarget.taskId===item.taskId;
  const open=()=>{const state=useStore.getState();if(attentionNavigationBlocked(item,state.running,state.sessions.current))return;setError(null);void state.openAttentionTask(item).catch(e=>setError(errorText(e)));};
  const label=`${t('taskAttention.open',{title:item.title})} · ${t(`taskAttention.${item.reason}`)} · ${item.sessionTitle}`;
  // Only off the list: an uncertain result stays uncertain and is not repeated.
  const dismiss=()=>{setError(null);void useStore.getState().dismissAttention([item]).catch(e=>setError(errorText(e)));};
  return <li className="relative"><button type="button" disabled={blocked} onClick={open} aria-label={label} aria-current={current?'true':undefined} title={blocked?t('taskAttention.blocked'):label} className="w-full rounded-lg border border-line px-2.5 py-2 text-left hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ember disabled:opacity-50">
    <span className="block break-words text-[12.5px] leading-snug text-fg">{item.title}</span><span className="mt-1 block break-words text-[11.5px] text-warn">{t(`taskAttention.${item.reason}`)}</span><span className="mt-0.5 block pr-24 text-[11px] text-faint">{dayLabel(item.updatedAt)} {clock(item.updatedAt)}</span>
  </button>
  <button type="button" onClick={dismiss} aria-label={t('taskAttention.dismissLabel',{title:item.title})} title={item.reason==='uncertain'?t('taskAttention.checkedNote'):t('taskAttention.dismissLabel',{title:item.title})} className="absolute right-1.5 bottom-1.5 rounded-md border border-line bg-surface px-1.5 py-0.5 text-[11px] text-muted hover:text-fg focus-visible:ring-2 focus-visible:ring-ember">{t(item.reason==='uncertain'?'taskAttention.checked':'taskAttention.seen')}</button>{blocked&&<p className="px-2.5 py-1 text-[11px] text-muted">{t('taskAttention.blocked')}</p>}{error&&<p role="alert" className="break-words px-2.5 py-1 text-[11px] text-danger">{error}</p>}</li>;
}

/** The fresh conversation is not kept until something happens in it. */
function FreshRow() {
  const { goal, hasRuns, view } = useStore(useShallow(s => ({ goal: s.runs[0]?.goal, hasRuns: s.runs.length > 0, view: s.view, locale: s.locale })));
  return (
    <li className={`rounded-lg px-2.5 py-2 text-[13px] ${view === "chat" ? "bg-surface-2 text-fg" : "text-muted"}`}>
      <div className="truncate">{goal ?? t("app.newSession")}</div>
      <div className="text-[11.5px] text-faint">{!hasRuns ? t("app.sessions.empty") : t("app.sessions.ongoing")}</div>
    </li>
  );
}

function SessionRow({ item: s }: { item: SessionSummary }) {
  const { sessions, running, openSession, deleteSession, renameSession } = useStore(useShallow(s => ({ sessions: s.sessions, running: s.running, openSession: s.openSession, deleteSession: s.deleteSession, renameSession: s.renameSession, locale: s.locale })));
  const [confirming, setConfirming] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const current = s.id === sessions.current;
  const title = s.title || t("app.sessions.untitled");
  if (renaming) {
    return (
      <li className="px-1 py-1">
        <RenameInput
          initial={s.title}
          label={t("app.sessions.rename")}
          onDone={(name) => {
            setRenaming(false);
            if (name) void renameSession(s.id, name);
          }}
        />
      </li>
    );
  }
  return (
    <li className="group relative">
      <button
        type="button"
        disabled={running && !current}
        onClick={() => void openSession(s.id)}
        aria-current={current ? "true" : undefined}
        title={title}
        onDoubleClick={() => setRenaming(true)}
        className={`w-full rounded-lg px-2.5 py-2 pr-14 text-left text-[13px] transition-colors disabled:opacity-50 ${
          current ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2 hover:text-fg"
        }`}
      >
        <div className="truncate">{title}</div>
        <div className="text-[11.5px] text-faint">
          {dayLabel(s.updatedAt)} {clock(s.updatedAt)} · {t("app.sessions.tasks", { count: s.runs })}
          {s.importedFrom && <span title={t("chatImport.source", { source: s.importedFrom === "chatgpt" ? "ChatGPT" : "Claude" })}> · {s.importedFrom === "chatgpt" ? "ChatGPT" : "Claude"}</span>}
          {s.interrupted && <span className="text-warn"> · {t("app.sessions.interrupted")}</span>}
        </div>
      </button>
      {confirming ? (
        <button
          type="button"
          onClick={() => {
            setConfirming(false);
            void deleteSession(s.id);
          }}
          onBlur={() => setConfirming(false)}
          autoFocus
          className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-md bg-danger px-1.5 py-0.5 text-[11px] font-medium text-white"
        >
          {t("common.delete")}
        </button>
      ) : (
        <div className="absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-0.5">
          <button
            type="button"
            aria-label={t("app.sessions.renameLabel", { title })}
            title={t("app.sessions.rename")}
            onClick={() => setRenaming(true)}
            className="grid size-6 place-items-center rounded-md text-faint opacity-0 transition-opacity group-hover:opacity-100 hover:text-fg focus-visible:opacity-100"
          >
            <Pencil size={12} />
          </button>
          <button
            type="button"
            aria-label={t("app.sessions.deleteLabel", { title })}
            disabled={running && current}
            onClick={() => setConfirming(true)}
            className="grid size-6 place-items-center rounded-md text-faint opacity-0 transition-opacity group-hover:opacity-100 hover:text-danger focus-visible:opacity-100 disabled:hidden"
          >
            <Trash2 size={13} />
          </button>
        </div>
      )}
    </li>
  );
}
