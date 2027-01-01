/**
 * Conversations, kept. Each one is a file: what the model remembers (its
 * history) and what the user saw (the event stream the timeline is folded
 * from), so opening an old conversation shows it exactly as it was and the
 * agent carries on from where it left off.
 *
 * One conversation is current at a time — the agent runs one task at a time
 * — and the others wait on disk. A conversation with nothing in it is never
 * written, so pressing "Yeni oturum" twice does not leave empty files behind.
 *
 * The events are stored compacted. The stream arrives a few characters at a
 * time; stored as it came, a single answer would be hundreds of entries. The
 * deltas of one step are joined into one, which folds to the same timeline.
 *
 * A run in progress is not in that file: it is kept beside it as a
 * checkpoint, rewritten after every step and removed when the run ends. If
 * Vunemi quits without ending it (a crash, a power cut), the next start folds
 * the checkpoint into the conversation, marked as cut short, so the user can
 * pick it up again. Nothing resumes on its own.
 *
 * The files hold what the agent read, so they are written for the user's
 * eyes only (0600). Secrets never reach them: the Vault masks them before
 * the model, and so before the history, ever sees them.
 */

import { appendFileSync, chmodSync, mkdirSync, readdirSync, readFileSync, statSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { PreferenceMemory } from "./preference-memory.js";
import { isTrackingTool, foldTaskReadBatch, sealInterrupted, tasksFromEvents, type TaskRecord, type AgentEvent, type ChatMessage } from "@vunemi/agent-core";
import {taskAttention} from "./task-attention.js";
import type { AttentionItem, AttentionSnapshot, SessionSummary } from "../shared/ipc.js";
import { t } from "@vunemi/i18n";
import { importedSessionId, importedTranscript, type ImportedChat } from "./chat-import.js";

interface StoredSession {
  importedFrom?: { source: "chatgpt" | "claude"; externalId: string };
  version: 1;
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  history: ChatMessage[];
  events: AgentEvent[];
  /** Its last task was cut short by Vunemi closing; cleared when the next one starts or the user lets it go. */
  interrupted?: { steps: number; at: number };
  /** The project it belongs to, if any. */
  projectId?: string;
  /** The topic it is in (topics/store.ts), by name, if any. */
  topic?: string;
  /** Vunemi has asked once whether it belongs in a topic; it doesn't ask again. */
  topicAsked?: true;
  /** The user deleted the temporary topic its lookups gathered in; none is made again here (topics/lookup-topic.ts). */
  temporaryDeclined?: true;
}

/** A run in progress, as of its last step. */
interface Checkpoint {
  version: 1;
  id: string;
  title: string;
  createdAt: number;
  at: number;
  events: AgentEvent[];
  messages: ChatMessage[];
  projectId?: string;
  topic?: string;
}

const CHECKPOINT = ".checkpoint";
const TASK_BOUNDARIES = new Set([
  "desktop.append-intent", "desktop.receipt",
  "run.started", "plan.proposed", "plan.resolved", "task.progress", "run.paused", "run.resumed",
  "tool.proposed", "approval.required", "approval.resolved", "tool.started", "tool.finished",
  "handoff.required", "handoff.resolved", "choice.asked", "choice.answered",
]);
/** Answers a call that was under way when Vunemi closed. For the model. */
export const CLOSED_MID_CALL = "[Vunemi closed before this tool reported back. It may or may not have taken effect: check before doing it again.]";
/** Ends a transcript that Vunemi's closing cut short. For the model. */
export const CLOSED_MID_TASK = "[Vunemi closed here, before this task was finished.]";

/** A conversation's id; anything else is not a file of ours. */
export const SESSION_ID = /^s_[a-z0-9]{6,40}$/;
/** A tool's raw output is for the model; the timeline shows a glimpse of it. */
const MAX_STORED_OUTPUT = 20_000;
const TITLE_CHARS = 80;

export class SessionStore {
  private readonly preferences: PreferenceMemory;
  private generation: Partial<Record<"answer"|"work",string>> = {};
  // Forget the routing effect, without rewriting or deleting conversation history.
  resetPreference(target: unknown) {
    if (target !== "answer" && target !== "work") throw Error("Invalid role");
    const token = randomUUID();
    const next = {...this.generation,[target]:token};
    const path = join(this.dir,".preference-generation");
    const tmp = path+"."+token;
    writeFileSync(tmp,JSON.stringify(next),{mode:0o600,flag:"wx"});
    renameSync(tmp,path);
    this.generation = next;
    this.preferences.reset(target,token);
    return this.preferenceMemory();
  }
  preferenceMemory() { return this.preferences.snapshot(); }

  private attentionCache=new Map<string,{signature:string;items:AttentionItem[]}>();
  private attentionSignature="";
  private attentionRevision=0;
  private current: StoredSession;
  private readonly projections=new WeakMap<StoredSession,{offset:number; tasks:TaskRecord[]}>();
  private project(session:StoredSession):TaskRecord[]{
    const cached=this.projections.get(session) ?? {offset:0,tasks:[]};
    if(cached.offset<session.events.length){
      cached.tasks=foldTaskReadBatch(cached.tasks,session.events.slice(cached.offset));
      cached.offset=session.events.length;
    }
    this.projections.set(session,cached);
    return cached.tasks;
  }

  private tail?:{id:string; base:number; offset:number};
  private activeRun: string | null = null;
  private checkpointMessages: ChatMessage[] | null = null;
  private readonly summaries = new Map<string, SessionSummary>();

  constructor(
    private readonly dir: string,
    private readonly now: () => number = Date.now,
  ) {
    mkdirSync(dir, { recursive: true });
    try {
      const state=JSON.parse(readFileSync(join(dir,".preference-generation"),"utf8"));
      if (!state || typeof state !== "object" || Array.isArray(state)) throw Error("Invalid preference state");
      for (const role of ["answer","work"] as const) {
        if (state[role] === undefined) continue;
        if (typeof state[role] !== "string" || !/^[a-f0-9-]{36}$/.test(state[role])) throw Error("Invalid generation");
        this.generation[role]=state[role];
      }
    } catch(error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT")
        this.generation={answer:"invalid",work:"invalid"};
    }
    this.preferences=new PreferenceMemory(this.generation);
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".json")) continue;
      const stored = this.read(name.slice(0, -".json".length));
      if (stored) {
        this.summaries.set(stored.id, summaryOf(stored));
        this.preferences.update(stored.id, stored.events);
      }
    }
    for (const name of readdirSync(dir)) {
      if (name.endsWith(CHECKPOINT)) this.recover(name.slice(0, -CHECKPOINT.length));
    }
    this.current = this.blank();
  }

  /** Conversations whose last task Vunemi's closing cut short, newest first. */
  get interrupted(): string[] {
    return this.list().filter((s) => s.interrupted).map((s) => s.id);
  }

  get currentId(): string {
    return this.current.id;
  }

  /** The project the current conversation belongs to, if any. */
  get currentProject(): string | undefined {
    return this.current.projectId;
  }

  /** Newest first. The current conversation is listed once it has something in it. */
  list(): SessionSummary[] {
    return [...this.summaries.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** Adds an inert transcript without switching or overwriting an existing conversation. */
  importChat(chat: ImportedChat): boolean {
    const id = importedSessionId(chat);
    if (this.summaries.has(id)) return false;
    const transcript = importedTranscript(chat, id);
    this.write({ version: 1, id, title: chat.title, createdAt: chat.createdAt, updatedAt: chat.updatedAt,
      ...transcript, importedFrom: { source: chat.source, externalId: chat.externalId } });
    return true;
  }

  hasImportedChat(chat: ImportedChat): boolean { return this.summaries.has(importedSessionId(chat)); }

  /** Local display-only projection; reads each unchanged stored conversation at most once. `shown` drops what the user took off the list. */
  attention(shown:(item:AttentionItem)=>boolean=()=>true): AttentionSnapshot {
    const items=this.attentionItems().filter(shown);
    const bounded=items.slice(0,100),truncated=items.length>100;
    const signature=JSON.stringify({items:bounded,truncated});
    if(signature!==this.attentionSignature){this.attentionSignature=signature;this.attentionRevision++;}
    return {revision:this.attentionRevision,items:bounded.map(item=>({...item})),truncated};
  }

  /** Every task that needs attention, in every conversation, newest first and unbounded. */
  attentionItems(): AttentionItem[] {
    const ids=new Set([...this.summaries.keys(),this.current.id]);
    const items:AttentionItem[]=[];
    for(const id of ids){
      const current=id===this.current.id;
      let signature="";
      if(!current){
        try {const st=statSync(join(this.dir,`${id}.json`));signature=`${st.mtimeMs}:${st.ctimeMs}:${st.size}`;}
        catch {this.attentionCache.delete(id);continue;}
        const cached=this.attentionCache.get(id);
        if(cached?.signature===signature){items.push(...cached.items);continue;}
      }
      const stored=current?this.current:this.read(id);
      if(!stored){this.attentionCache.delete(id);continue;}
      const recoveredRunId=stored.interrupted?stored.events.findLast(e=>e.type==='run.started')?.runId:undefined;
      const projected=taskAttention({...stored,recoveredRunId},this.project(stored));
      if(!current)this.attentionCache.set(id,{signature,items:projected});
      items.push(...projected);
    }
    for(const id of this.attentionCache.keys())if(!ids.has(id))this.attentionCache.delete(id);
    items.sort((a,b)=>b.updatedAt-a.updatedAt||a.sessionId.localeCompare(b.sessionId)||a.taskId.localeCompare(b.taskId));
    return items.map(item=>({...item}));
  }

  /** Whether a task ran in the current conversation. */
  hasRun(runId: string): boolean {
    return this.current.events.some((e) => e.type === "run.started" && e.runId === runId);
  }

  /** Feeds on the same event stream as the UI. */
  private readonly batchReads=new Set<string>();

  /** Persist only the two votes alongside the existing terminal event. Do
   * not add a model turn, advance the timeline, or save a partial run. */
  rateRun(sessionId: unknown, runId: unknown, target: unknown, vote: unknown): void {
    const session = this.current;
    if (this.activeRun || sessionId !== session.id || typeof runId !== "string" ||
        (target !== "work" && target !== "answer") ||
        (vote !== null && vote !== "up" && vote !== "down")) throw Error("Invalid feedback request.");
    const index = session.events.findLastIndex(e => e.type === "run.finished" && e.runId === runId);
    const end = session.events[index];
    if (end?.type !== "run.finished") throw Error("Run unavailable.");
    const tasks = this.project(session);
    const task = tasks.find(t => t.runIds.includes(runId));
    if (!task) throw Error("Task unavailable.");
    const eligible = target === "answer"
      ? (end.status === "done" || end.status === "max_steps") &&
        session.events.some(e => e.type === "message.delta" && e.runId === runId && e.text.trim())
      : task.operations.some(op => op.runId === runId && !isTrackingTool(op.tool) &&
          ["completed", "failed", "unknown"].includes(op.status));
    if (!eligible) throw Error("Feedback target unavailable.");
    const satisfaction = { ...(end.satisfaction ?? {work:null, answer:null}), [target]: vote };
    const updated: typeof end = { ...end, satisfaction };
    if (this.generation[target]) updated.preferenceGeneration = {...end.preferenceGeneration,[target]:this.generation[target]};
    if (!satisfaction.work && !satisfaction.answer) delete updated.satisfaction;
    const events = session.events.slice();
    events[index] = updated;
    this.write({ ...session, events });
    session.events = events;
    this.preferences.update(session.id, events);
    if (task.quality?.runId === runId) task.quality.satisfaction = { ...satisfaction };
  }

  record(event: AgentEvent): void {
    // Only explicit UI feedback can annotate a stored result.
    if (event.type === "run.finished" && event.satisfaction) {
      event = { ...event };
      delete event.satisfaction;
    }
    const s = this.current;
    if (event.type === "run.started") {
      if (s.title === "") s.title = event.goal.trim().slice(0, TITLE_CHARS);
      delete s.interrupted;
      delete this.tail;
      this.activeRun = event.runId;
      this.checkpointMessages = null;
    }
    if(event.type==="run.started" || event.type==="run.finished") this.batchReads.clear();
    appendCompacted(s.events, event);
    s.updatedAt = this.now();
    // A finished task is the moment worth keeping; mid-run there is nothing
    // to reopen that would not be missing its end.
    if (event.type === "run.finished") {
      this.activeRun = null;
      this.save();
      rmSync(this.checkpointFile(s.id)+".reads",{force:true});
      rmSync(this.checkpointFile(s.id), { force: true });
    }
    if (this.activeRun && TASK_BOUNDARIES.has(event.type)) {
      // Only controller-owned source reads can be replayed from the preceding
      // batch. Approval, write and verification boundaries stay synchronous.
      if(event.type==="tool.proposed" && event.batchSourceRead && event.actionClass==="read" && event.tool==="files_read"){
        this.batchReads.add(event.callId);
        return;
      }
      if(event.type==="tool.started" && this.batchReads.has(event.callId))return;
      if(event.type==="tool.finished" && this.batchReads.delete(event.callId) && event.ok)return;
      if(event.type==="task.progress" && event.status==="working" && this.tail?.id===s.id){
        this.project(s);
        const {base,offset}=this.tail;
        const events=s.events.slice(offset);
        if(readBatch(events,event.runId)){
          try {
            const line=JSON.stringify({base,offset,events,at:s.updatedAt});
            appendFileSync(this.checkpointFile(s.id)+".reads",line+"\n",{mode:0o600});
            this.tail.offset=s.events.length;
            return;
          } catch { /* Fall back to an atomic snapshot. */ }
        }
      }
      const messages = this.checkpointMessages ?? s.history;
      // A crash between tool.finished and the next core checkpoint must not
      // turn a known result into an unknown one in the model transcript.
      if (event.type === "tool.finished") {
        const asked = messages.findLastIndex(m => m.role === "assistant" && m.toolCalls?.some(c => c.id === event.callId));
        if (asked >= 0 && !messages.slice(asked + 1).some(m => m.role === "tool" && m.toolCallId === event.callId)) {
          const proposal = s.events.findLast(e => e.type === "tool.proposed" && e.runId === event.runId && e.callId === event.callId);
          this.checkpoint([...messages, { role: "tool", toolCallId: event.callId, toolName: proposal?.type === "tool.proposed" ? proposal.tool : "unknown", content: event.output }]);
        } else this.checkpoint(messages);
      } else this.checkpoint(messages);
    }
    // Notes proposed after the answer, and the user's yes or no, come once the task is over.
    if (event.type === "memory.proposed" || event.type === "memory.resolved" || event.type === "topic.suggested" || event.type === "topic.resolved") this.save();
  }

  /** Keeps the run in progress, as of this step. */
  checkpoint(messages: ChatMessage[]): void {
    const s = this.current;
    this.checkpointMessages = structuredClone(messages);
    const point: Checkpoint = {
      version: 1, id: s.id, title: s.title, createdAt: s.createdAt, at: this.now(), events: s.events, messages,
      ...(s.projectId && { projectId: s.projectId }),
      ...(s.topic && { topic: s.topic }),
    };
    writeWhole(this.checkpointFile(s.id), JSON.stringify(point));
    this.tail={id:s.id,base:s.events.length,offset:s.events.length};
    rmSync(this.checkpointFile(s.id)+".reads",{force:true});
  }

  /** The user chose not to pick the cut-short task up again. */
  dismissInterrupted(): void {
    if (!this.current.interrupted) return;
    delete this.current.interrupted;
    this.save();
  }

  /** What the model remembers, after each task. */
  setHistory(history: ChatMessage[]): void {
    this.current.history = history;
    if (this.current.events.length > 0) this.save();
  }

  /** Starts a fresh conversation. The current one is already on disk if it had anything in it. */
  /** A new conversation; `title` names it now rather than after its first task. */
  create(title?: string, projectId?: string): string {
    if (this.current.events.length > 0) this.current = this.blank();
    if (title) this.current.title = title.slice(0, TITLE_CHARS);
    if (projectId) this.current.projectId = projectId;
    else delete this.current.projectId;
    delete this.current.topic;
    delete this.current.topicAsked;
    delete this.current.temporaryDeclined;
    return this.current.id;
  }

  /** The topic the current conversation is in, if any. */
  get currentTopic(): string | undefined {
    return this.current.topic;
  }

  /** Whether Vunemi already asked if the current conversation belongs in a topic. */
  get topicAsked(): boolean {
    return this.current.topicAsked === true;
  }

  /** Puts the current conversation in a topic, or takes it out (null). Asked or chosen, it isn't asked again. */
  setTopic(topic: string | null): void {
    if (topic) this.current.topic = topic;
    else delete this.current.topic;
    this.current.topicAsked = true;
    if (this.current.events.length > 0) this.save();
  }

  /** Whether the user deleted this conversation's temporary topic. */
  get temporaryDeclined(): boolean {
    return this.current.temporaryDeclined === true;
  }

  /** The user deleted the temporary topic: the conversation leaves it, and none is made again here. */
  declineTemporary(): void {
    delete this.current.topic;
    this.current.temporaryDeclined = true;
    this.current.topicAsked = true;
    if (this.current.events.length > 0) this.save();
  }

  /** Vunemi asked and the user said no: it isn't asked again in this conversation. */
  markTopicAsked(): void {
    this.current.topicAsked = true;
    if (this.current.events.length > 0) this.save();
  }

  /** A topic renamed or gone: every conversation in it follows, or leaves it. */
  /** `declined`: a temporary topic the user deleted; the conversations that were in it make none again. */
  renameTopic(from: string, to: string | null, o: { declined?: boolean } = {}): void {
    const key = from.toLowerCase();
    const follow = (s: StoredSession): void => {
      if (to) s.topic = to;
      else delete s.topic;
      if (!to && o.declined) s.temporaryDeclined = true;
    };
    for (const summary of this.list()) {
      if (summary.topic?.toLowerCase() !== key) continue;
      const s = summary.id === this.current.id ? this.current : this.read(summary.id);
      if (!s) continue;
      follow(s);
      if (s !== this.current || s.events.length > 0) this.write(s);
    }
    if (this.current.topic?.toLowerCase() === key) follow(this.current);
  }

  /** Makes a stored conversation current, and hands back what it needs to be shown and continued. */
  open(id: string): { history: ChatMessage[]; events: AgentEvent[] } {
    const stored = SESSION_ID.test(id) ? this.read(id) : null;
    if (!stored) throw new Error(t("sessions.notFound"));
    this.current = stored;
    return { history: stored.history, events: stored.events };
  }

  /** Durable task records projected from the same events as the conversation. */
  tasks(id = this.current.id): TaskRecord[] {
    const s = id === this.current.id ? this.current : SESSION_ID.test(id) ? this.read(id) : null;
    return s ? structuredClone(this.project(s)) : [];
  }

  /** A stored conversation's name, date and timeline, without making it current. */
  peek(id: string): { title: string; updatedAt: number; events: AgentEvent[] } | null {
    const s = id === this.current.id ? this.current : SESSION_ID.test(id) ? this.read(id) : null;
    return s ? { title: s.title, updatedAt: s.updatedAt, events: s.events } : null;
  }

  /** The user's own name for a conversation. An empty one changes nothing. */
  rename(id: string, title: string): void {
    const name = title.replace(/\s+/g, " ").trim().slice(0, TITLE_CHARS);
    if (!name || !SESSION_ID.test(id)) return;
    const s = id === this.current.id ? this.current : this.read(id);
    if (!s) throw new Error(t("sessions.notFound"));
    s.title = name;
    // The current one is written with its next finished task if it has none yet.
    if (s !== this.current || s.events.length > 0) this.write(s);
  }

  /** Forgets one conversation. Forgetting the current one starts a fresh one. */
  remove(id: string): void {
    if (!SESSION_ID.test(id)) return;
    rmSync(join(this.dir, `${id}.json`), { force: true });
    rmSync(this.checkpointFile(id)+".reads",{force:true});
    rmSync(this.checkpointFile(id), { force: true });
    this.summaries.delete(id);
    this.preferences.remove(id);
    if (id === this.current.id) this.current = this.blank();
  }

  /** Forgets all of them. */
  clear(): void {
    rmSync(this.dir, { recursive: true, force: true });
    mkdirSync(this.dir, { recursive: true });
    this.summaries.clear();
    this.preferences.clear();
    this.current = this.blank();
  }

  private blank(): StoredSession {
    const at = this.now();
    const id = `s_${at.toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    return { version: 1, id, title: "", createdAt: at, updatedAt: at, history: [], events: [] };
  }

  // Written only when a task has finished (record, setHistory), so a file
  // never holds a run without its end.
  private save(): void {
    this.write(this.current);
  }

  private write(s: StoredSession): void {
    writeWhole(join(this.dir, `${s.id}.json`), JSON.stringify(s));
    this.summaries.set(s.id, summaryOf(s));
  }

  private checkpointFile(id: string): string {
    return join(this.dir, `${id}${CHECKPOINT}`);
  }

  /**
   * Folds a checkpoint left by a run that never ended into its conversation:
   * calls that were under way are answered as unknown, the transcript is
   * marked as cut short, and the timeline gets the ending it never had.
   * An unreadable checkpoint is left where it is.
   */
  private recover(id: string): void {
    if (!SESSION_ID.test(id)) return;
    let point: Checkpoint;
    try {
      point = JSON.parse(readFileSync(this.checkpointFile(id), "utf8")) as Checkpoint;
      if (point?.version !== 1 || point.id !== id || !Array.isArray(point.events) || !Array.isArray(point.messages)) return;
    } catch {
      return;
    }
    const kept = this.read(id);
    const runId = point.events.findLast((e) => e.type === "run.started")?.runId ?? "run_recovered";
    // Only consume a contiguous prefix from this exact checkpoint and run.
    try {
      const base=point.events.length;
      for(const line of readFileSync(this.checkpointFile(id)+".reads","utf8").split("\n")){
        if(!line)break;
        const part=JSON.parse(line);
        if(part.base!==base || part.offset!==point.events.length || !Number.isFinite(part.at) ||
           !Array.isArray(part.events) || !readBatch(part.events,runId))break;
        point.events.push(...part.events);
        point.at=part.at;
      }
    } catch { /* Absent or torn tail. Keep all complete batches. */ }
    const history = [...sealInterrupted(point.messages, CLOSED_MID_CALL), { role: "assistant" as const, content: CLOSED_MID_TASK }];
    this.write({
      version: 1,
      id,
      title: point.title || kept?.title || "",
      createdAt: kept?.createdAt ?? point.createdAt,
      updatedAt: point.at,
      history,
      events: [...point.events, { type: "run.finished", runId, status: "stopped", detail: t("sessions.interrupted"), at: point.at }],
      interrupted: { steps: tasksFromEvents(point.events).find(t => t.activeRunId === runId)?.steps.filter(s => s.status === "completed" && s.evidence === "tool_result").length ?? 0, at: point.at },
      ...((point.projectId ?? kept?.projectId) && { projectId: point.projectId ?? kept?.projectId }),
      ...((point.topic ?? kept?.topic) && { topic: point.topic ?? kept?.topic }),
      ...(kept?.importedFrom && { importedFrom: kept.importedFrom }),
      ...(kept?.topicAsked && { topicAsked: true as const }),
      ...(kept?.temporaryDeclined && { temporaryDeclined: true as const }),
    });
    this.preferences.update(id, point.events);
    rmSync(this.checkpointFile(id)+".reads",{force:true});
    rmSync(this.checkpointFile(id), { force: true });
  }

  private read(id: string): StoredSession | null {
    try {
      const value = JSON.parse(readFileSync(join(this.dir, `${id}.json`), "utf8")) as StoredSession;
      if (value?.version !== 1 || value.id !== id || !Array.isArray(value.events) || !Array.isArray(value.history)) return null;
      return value;
    } catch {
      // Unreadable is left alone rather than deleted: it may be a newer
      // version's file, and it is the user's conversation either way.
      return null;
    }
  }
}

function summaryOf(s: StoredSession): SessionSummary {
  return {
    id: s.id,
    // Empty until the first task; the window names it in its own language.
    title: s.title,
    updatedAt: s.updatedAt,
    runs: s.events.filter((e) => e.type === "run.started").length,
    ...(s.interrupted && { interrupted: s.interrupted }),
    ...(s.projectId && { projectId: s.projectId }),
    ...(s.topic && { topic: s.topic }),
    ...(s.importedFrom && { importedFrom: s.importedFrom.source }),
  };
}

// The incremental log cannot introduce approvals, writes or model messages.
function readBatch(events:AgentEvent[],runId:string):boolean {
  const calls=new Map<string,"proposed"|"started"|"finished">();
  for(const e of events){
    if(!("runId" in e) || e.runId!==runId)return false;
    if(e.type==="step.started")continue;
    if(e.type==="tool.proposed" && e.batchSourceRead && e.tool==="files_read" && e.actionClass==="read" && !calls.has(e.callId))calls.set(e.callId,"proposed");
    else if(e.type==="tool.started" && calls.get(e.callId)==="proposed")calls.set(e.callId,"started");
    else if(e.type==="tool.finished" && e.ok && calls.get(e.callId)==="started")calls.set(e.callId,"finished");
    else if(e===events.at(-1) && e.type==="task.progress" && e.status==="working")
      return calls.size>0 && [...calls.values()].every(s=>s==="finished");
    else return false;
  }
  return false;
}

/** Whole file, then a rename: a crash mid-write leaves the old one intact. */
function writeWhole(file: string, text: string): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

/** Tool answers since the task's request: what the cut-short run got done. */
function stepsDone(messages: readonly ChatMessage[]): number {
  const start = messages.findLastIndex((m) => m.role === "user" && m.content.startsWith("<user_request>"));
  return messages.slice(start + 1).filter((m) => m.role === "tool").length;
}

/** Joins a step's streamed pieces into one event, and trims what only the model needs in full. */
export function appendCompacted(events: AgentEvent[], event: AgentEvent): void {
  const last = events.at(-1);
  if (
    (event.type === "thought.delta" || event.type === "message.delta") &&
    last?.type === event.type &&
    last.stepId === event.stepId
  ) {
    events[events.length - 1] = { ...last, text: last.text + event.text };
    return;
  }
  if (event.type === "tool.finished" && Math.max(event.output.length, event.display?.length ?? 0) > MAX_STORED_OUTPUT) {
    const cut = (text: string) => (text.length > MAX_STORED_OUTPUT ? `${text.slice(0, MAX_STORED_OUTPUT)}\n[…]` : text);
    events.push({ ...event, output: cut(event.output), ...(event.display !== undefined && { display: cut(event.display) }) });
    return;
  }
  events.push(event);
}
