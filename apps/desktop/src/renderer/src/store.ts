import type {AttentionItem,AttentionSnapshot,AttentionTarget,ResolutionOwner} from "../../shared/ipc.js";
import { createNativeRecipeSlice, type NativeRecipeState } from "./lib/native-recipes.js";
import { acceptsPermissionSnapshot, currentPermissionOffer } from "./lib/task-permissions.js";
import type { TaskPermissionsSnapshot, TaskPermissionOfferView } from "@vunemi/agent-core";
import { create } from "zustand";
import { voiceLaunchName } from "../../shared/voice-launch.js";
import { quickCommand, foldTaskReadBatch, foldTasks, tasksFromEvents, type QuotedSource, type TaskRecord, type AgentEvent, type ApprovalDecision, type HandoffOutcome, type PlanDecision } from "@vunemi/agent-core";
import type { ArtefactView, ActivityEntry, AutomationLibraryView, ContextInfo, EmbeddedState, EngineView, MentionRef, VunemiApi, ProviderStatus, QueuedMessage, SessionList, VoiceStatus } from "../../shared/ipc.js";
import { earcon, HeldButton, record, type Recorder } from "./lib/audio.js";
import { foldReadBatch, foldEvent, replyText, type RunView } from "./lib/fold.js";
import { lastWords, SentenceCutter, SpeechPlayer } from "./lib/speech.js";
import { getLocale, setLocale as setI18nLocale, t, type Locale } from "@vunemi/i18n";

declare global {
  interface Window {
    vunemi: VunemiApi;
  }
}

const MODEL_KEY = "vunemi.model";
const AUTO_OPEN_KEY = "vunemi.browserAutoOpen";
const VOICE_HOLD_KEY = "vunemi.voiceHold";
const FOLDED_KEY = "vunemi.navFolded";

/** Whether the sidebar is folded to a strip of icons; remembered per Mac. */
function readFolded(): boolean {
  try {
    return localStorage.getItem(FOLDED_KEY) === "1";
  } catch {
    return false;
  }
}

function storeFolded(on: boolean): void {
  try {
    localStorage.setItem(FOLDED_KEY, on ? "1" : "0");
  } catch {
    // Storage unavailable; the choice just won't persist.
  }
}

/** Whether the browser panel opens by itself when a page opens. Off unless chosen: Vunemi browses in the background. */
function readAutoOpen(): boolean {
  try {
    return localStorage.getItem(AUTO_OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

function storeAutoOpen(on: boolean): void {
  try {
    localStorage.setItem(AUTO_OPEN_KEY, on ? "1" : "0");
  } catch {
    // Storage unavailable; the choice just won't persist.
  }
}

/** Moves what an earlier build saved under the app's earlier name, once. */
function carryOverStorage(): void {
  try {
    for (const key of [MODEL_KEY, AUTO_OPEN_KEY, FOLDED_KEY]) {
      const old = `ocak.${key.slice("vunemi.".length)}`;
      const value = localStorage.getItem(old);
      if (value === null) continue;
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
      localStorage.removeItem(old);
    }
  } catch {
    // Storage unavailable; nothing to carry over.
  }
}
carryOverStorage();

function readVoiceHold(): boolean {
  try {
    return localStorage.getItem(VOICE_HOLD_KEY) === "1";
  } catch {
    return false;
  }
}

function readStoredModel(): string | null {
  try {
    const spec = localStorage.getItem(MODEL_KEY);
    // The built-in engine's models were saved as "tenami:<id>" before the rename.
    return spec?.startsWith("tenami:") ? `vunemi:${spec.slice("tenami:".length)}` : spec;
  } catch {
    return null;
  }
}

function storeModel(spec: string | null): void {
  try {
    if (spec) localStorage.setItem(MODEL_KEY, spec);
    else localStorage.removeItem(MODEL_KEY);
  } catch {
    // Storage unavailable; the choice just won't persist.
  }
}

/**
 * Whose turn it is, out loud. Every one of these is shown as itself — the
 * user should never have to guess whether Vunemi is still listening.
 */
/** Which view fills the main column. */
export type View = "chat" | "memory" | "meetings" | "automations" | "settings";
/** What the Memory page opens on, when another view sends the user there. */
export type MemoryFocus = { kind: "general" } | { kind: "project"; id: string };

/** Settings keeps everything besides the conversation and what it made, so the sidebar stays short. */
export type SettingsSection = "permissions" | "security" | "connections" | "addons" | "vault" | "outbox" | "automations" | "activity" | "model" | "language" | "appearance" | "soul" | "data" | "updates";

export type VoiceState = "off" | "listening" | "thinking" | "speaking";

interface Voice {
  status: VoiceStatus | null;
  state: VoiceState;
  /** What Vunemi has heard so far this turn, while the user is still talking. */
  partial: string;
  /** 0–1 microphone level, for the waveform. */
  level: number;
  /** Hands-free: Vunemi listens again after it finishes speaking. */
  handsFree: boolean;
  /** In voice chat, listen only while the microphone button is held, not by itself. */
  hold: boolean;
  /** This run was started by speaking, so it's the voice bar's business. */
  turn: boolean;
  error: string | null;
}

interface State extends NativeRecipeState {
  /** The interface language; main holds the setting. */
  locale: Locale;
  runs: RunView[];
  /** Actual streamed run owner; restored timelines cannot grant action authority. */
  activeRun: {runId:string;sessionId:string}|null;
  tasks: TaskRecord[];
  attention:AttentionSnapshot|null;
  attentionLoading:boolean;
  attentionError:string|null;
  attentionTarget:(AttentionTarget&{nonce:number})|null;
  refreshAttention():Promise<void>;
  /** Takes tasks off the list only; what they did and their state are unchanged. */
  dismissAttention(items:readonly AttentionItem[]):Promise<void>;
  openAttentionTask(item:AttentionItem):Promise<void>;
  artefacts: ArtefactView[];
  /** Visible as soon as Send is pressed, until the main process starts the run. */
  pendingStart: { goal: string; attachments: string[] } | null;
  /** Kept conversations, and which one new tasks go into. */
  sessions: SessionList;
  /** Messages sent while the agent was busy, waiting their turn. */
  queue: QueuedMessage[];
  providers: ProviderStatus[] | null;
  model: string | null;
  /** Vunemi's own engine: what it offers, what is downloaded, what runs. */
  engine: EngineView | null;
  running: boolean;
  /** The user paused the run; it holds at its next safe point. */
  paused: boolean;
  embedded: EmbeddedState;
  paneOpen: boolean;
  /** A picture opened from a call card, shown large beside the chat. */
  viewer: { path: string; label?: string } | null;
  browserAutoOpen: boolean;
  activity: ActivityEntry[];
  /** Which view fills the main column. */
  view: View;
  /** The Settings section on screen, kept so another view can open Settings at the right place. */
  settingsSection: SettingsSection;
  /** Where the Memory page opens; it takes it and clears it. */
  memoryFocus: MemoryFocus | null;
  /** Activity opens on "Made by Vunemi"; it takes it and clears it. */
  activityMade: boolean;
  /** A connection to open and show when Connections next appears. */
  connectionFocus: string | null;
  /** The automation library, null until the main process says whether this build has it. */
  library: AutomationLibraryView | null;
  /** A recipe whose setup screen the Automations page opens with. */
  recipeFocus: string | null;
  /** The watch whose notification was clicked: its row is shown and marked. */
  watchFocus: string | null;
  /** The sidebar folded to icons. */
  navFolded: boolean;
  voiceReceipt: string | null;
  voiceApps: boolean;
  setVoiceApps(enabled:boolean): void;
  voice: Voice;
  /** Text just dictated, waiting for the composer to pick it up. */
  dictated: string | null;
  /** A suggestion picked on the home screen: it replaces what the box holds, so picking it twice doesn't repeat it. */
  suggested: string | null;
  /** The chosen model's window and how full the conversation keeps it; null until main says. */
  context: ContextInfo | null;

  refreshProviders(): Promise<void>;
  setModel(spec: string): void;
  refreshContext(): Promise<void>;
  /** Condenses the earlier part of the conversation now. */
  compactNow(): Promise<void>;
  send(goal: string, attachments?: string[], mentions?: MentionRef[], quotedSource?: QuotedSource): Promise<void>;
  /** Stop the running task and hand it this message instead. */
  steer(goal: string, attachments?: string[], mentions?: MentionRef[], quotedSource?: QuotedSource): Promise<void>;
  dropQueued(id: string): Promise<void>;
  /** A waiting message that can't wait: stops the current task and does this now. */
  interruptQueued(id: string): Promise<void>;
  setQueue(queue: QueuedMessage[]): void;
  stop(): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  taskPermissions: TaskPermissionsSnapshot | null;
  taskPermissionsError: string | null;
  taskPermissionsLoadError: string | null;
  taskPermissionRevoking: string | null;
  taskPermissionsNotice: boolean;
  taskApprovalStopped: boolean;
  refreshTaskPermissions(): Promise<void>;
  applyTaskPermissions(snapshot: TaskPermissionsSnapshot): void;
  endApproveAll(runId: string): Promise<void>;
  revokeTaskPermission(grantId: string): Promise<void>;
  approveTaskPermission(callId: string, offer: TaskPermissionOfferView): Promise<void>;
  decide(callId: string, decision: ApprovalDecision, owner:ResolutionOwner): Promise<boolean>;
  resolveHandoff(callId: string, outcome: HandoffOutcome, owner:ResolutionOwner): Promise<boolean>;
  resolvePlan(decision: PlanDecision, owner:ResolutionOwner): Promise<boolean>;
  /** A fresh conversation; the current one stays in the list. */
  newSession(projectId?: string): Promise<void>;
  /** The user picks a folder in macOS's dialog; a conversation in it starts. */
  addProject(): Promise<void>;
  removeProject(id: string): Promise<void>;
  revealProject(id: string): Promise<void>;
  openSession(id: string): Promise<void>;
  deleteSession(id: string): Promise<void>;
  rateRun(sessionId: string, runId: string, target: import("@vunemi/agent-core").FeedbackTarget, vote: import("@vunemi/agent-core").Vote): Promise<void>;
  renameSession(id: string, title: string): Promise<void>;
  /** Forgets the conversation on screen. */
  forgetSession(): Promise<void>;
  setSessions(list: SessionList): void;
  setArtefacts(rows: ArtefactView[]): void;
  /** Switches the language everywhere: this window, main's messages, the agent's replies. */
  setLocale(locale: Locale): Promise<void>;
  /** Main says the language changed. */
  applyLocale(locale: Locale): void;
  ingestReads(events: AgentEvent[]): void;
  ingest(event: AgentEvent): void;
  setEmbedded(state: EmbeddedState): void;
  setPaneOpen(open: boolean): void;
  showPicture(picture: { path: string; label?: string } | null): void;
  /** A page Vunemi made, shown offline beside the chat; null when closed. */
  preview: { title: string } | null;
  showPreview(id: string): Promise<void>;
  closePreview(): void;
  setBrowserAutoOpen(on: boolean): void;
  setActivity(entries: ActivityEntry[]): void;
  setView(view: View): void;
  openSettings(section: SettingsSection): void;
  openProjectNotes(projectId: string): void;
  /** The Memory page, at General notes or a project's notes. */
  openMemory(focus: MemoryFocus | null): void;
  /** Settings › Activity, showing what Vunemi made. */
  openMade(): void;
  /** Settings › Connections, with this one opened. */
  openConnection(id: string | null): void;
  refreshLibrary(): Promise<void>;
  /** The Automations page, on this recipe's setup screen when one is named. */
  openAutomations(recipe?: string | null): void;
  /** The page that lists the watches, at this one. */
  openWatch(id: string): void;
  setNavFolded(folded: boolean): void;
  setEngine(view: EngineView): void;
  refreshEngine(): Promise<void>;

  refreshVoice(): Promise<void>;
  setVoiceStatus(status: VoiceStatus): void;
  /** The user pressed "download" for the speech model. */
  downloadVoice(): Promise<void>;
  cancelVoiceDownload(): Promise<void>;
  /** Push to talk. In hands-free mode the turn also ends on its own. */
  listen(voiceApps?: boolean): Promise<void>;
  /** Ends the turn and transcribes; `send` decides whether to run it too. */
  finishListening(send: boolean): Promise<void>;
  cancelListening(): void;
  stopTalking(): void;
  setVoiceHold(on: boolean): void;
  /** The microphone button went down, and came up, in voice chat that listens only while it is held. */
  holdStart(): void;
  holdEnd(): void;
  setHandsFree(on: boolean): void;
  takeDictation(): string | null;
  /** Puts a suggested task in the composer for the user to edit; it isn't sent. */
  suggest(text: string): void;
}

/** The open microphone, if there is one. Not state: nothing renders it. */
let recorder: Recorder | null = null;
let appTurn = false;
let recordingOwner: (() => boolean) | null = null;
let following: ReturnType<typeof setInterval> | null = null;
/** Bumped whenever a turn is abandoned, so late answers can be recognised. */
let turn = 0;
/** What is said out loud in voice chat, and the reply it is being cut from as it is written. */
let player: SpeechPlayer | null = null;
let cutter: SentenceCutter | null = null;
let spokenRun: string | null = null;
/** The run the user spoke over or told to be quiet: no more of it is said. */
let silenced: string | null = null;
/** The turn was ended before the microphone had opened. */
let released = false;
/** The microphone is being asked for: a second press must not open a second one. */
let opening = false;
const button = new HeldButton();
/** Voice chat that listens by itself turns itself off when nobody speaks for this long. */
const QUIET_OFF_MS = 45_000;
let attentionLoadGeneration=0,navigationGeneration=0,attentionNonce=0,attentionNavigations=0;
let attentionRefreshTimer:ReturnType<typeof setTimeout>|undefined;
let permissionGeneration = 0;
let quiet: ReturnType<typeof setTimeout> | null = null;

/** How often the running transcript catches up with the speaker. */
const FOLLOW_MS = 1_500;

export const useStore = create<State>((set, get) => ({
  ...createNativeRecipeSlice(set, get, () => window.vunemi),
  taskApprovalStopped: false, taskPermissions: null, taskPermissionsError: null, taskPermissionsLoadError: null, taskPermissionRevoking: null, taskPermissionsNotice: false,
  locale: getLocale(),
  runs: [], activeRun: null,
  tasks: [],
  attention:null,attentionLoading:false,attentionError:null,attentionTarget:null,
  artefacts: [],
  pendingStart: null,
  sessions: { current: "", sessions: [], projects: [] },
  queue: [],
  providers: null,
  engine: null,
  model: readStoredModel(),
  running: false,
  paused: false,
  embedded: { tabs: [], activeId: null, signIn: { browser: null, waiting: null } },
  paneOpen: false,
  viewer: null,
  preview: null,
  browserAutoOpen: readAutoOpen(),
  activity: [],
  view: "chat",
  settingsSection: "permissions",
  memoryFocus: null,
  activityMade: false,
  connectionFocus: null,
  library: null,
  recipeFocus: null,
  watchFocus: null,
  navFolded: readFolded(),
  voiceReceipt: null,
  voiceApps: (() => {
    try { return localStorage.getItem("vunemi.voice.apps.v1")!=="0"; } catch { return false; }
  })(),
  setVoiceApps(enabled) {
    try { localStorage.setItem("vunemi.voice.apps.v1",enabled?"1":"0"); } catch { /* this window only */ }
    if (!enabled) { appTurn=false; }
    set({voiceApps:enabled});
  },
  voice: { status: null, state: "off", partial: "", level: 0, handsFree: false, hold: readVoiceHold(), turn: false, error: null },
  dictated: null,
  suggested: null,
  context: null,

  async refreshProviders() {
    const providers = await window.vunemi.listProviders();
    const all = providers.flatMap((p) => p.models);
    const current = get().model;
    // Keep the user's choice if it's still served; otherwise fall back.
    const model = current && all.includes(current) ? current : (all[0] ?? null);
    storeModel(model);
    set({ providers, model });
    // Provider discovery also runs at startup. Defer loading until an explicit
    // selection or a turn that actually needs inference.
    void get().refreshContext();
  },

  setModel(spec) {
    storeModel(spec);
    set({ model: spec });
    if (spec?.startsWith("vunemi:")) void window.vunemi.engineWarm(spec);
    void get().refreshContext();
  },

  setEngine(view) {
    const before = get().engine;
    set({ engine: view });
    // The built-in engine tells its window only once loaded (a new context
    // length reloads it too): ask again when the chosen model becomes ready.
    const model = get().model;
    const id = model?.startsWith("vunemi:") ? model.slice("vunemi:".length) : null;
    const ready = (v: EngineView | null) => v?.engine.state === "ready" && v.engine.model === id;
    if (id && ready(view) && !ready(before)) void get().refreshContext();
  },

  async refreshEngine() {
    set({ engine: await window.vunemi.getEngine() });
  },

  async refreshContext() {
    const model = get().model;
    if (!model) return;
    try {
      const context = await window.vunemi.getContext(model);
      set({ context });
    } catch {
      // Locked, or no model yet: the meter keeps its last reading.
    }
  },

  async compactNow() {
    const { model, runs, running } = get();
    const last = runs.at(-1);
    if (!model || !last || running) return;
    await window.vunemi.compactNow(model, last.runId);
    await get().refreshContext();
  },

  async send(goal, attachments = [], mentions = [], quotedSource) {
    if(attentionNavigations)throw Error(t('taskAttention.loading'));
    const { model } = get();
    if (!model || !goal.trim()) return;
    // Never refused for being busy: main decides whether this starts now or
    // waits, and says so by way of the queue.
    const pending = !get().running && !get().pendingStart ? { goal: goal.trim(), attachments } : null;
    set({ view: "chat", ...(pending && { pendingStart: pending }) });
    try {
      await window.vunemi.startRun({ goal: goal.trim(), model, ...(attachments.length > 0 && { attachments }), ...(mentions.length > 0 && { mentions }), ...(quotedSource && { quotedSource }) });
    } catch (error) {
      if (pending && get().pendingStart === pending) set({ pendingStart: null });
      throw error;
    }
  },

  async steer(goal, attachments = [], mentions = [], quotedSource) {
    if(attentionNavigations)throw Error(t('taskAttention.loading'));
    const { model } = get();
    if (!model || !goal.trim()) return;
    set({ view: "chat" });
    await window.vunemi.steerRun({ goal: goal.trim(), model, ...(attachments.length > 0 && { attachments }), ...(mentions.length > 0 && { mentions }), ...(quotedSource && { quotedSource }) });
  },

  async dropQueued(id) {
    await window.vunemi.dropQueued(id);
  },

  async interruptQueued(id) {
    if(attentionNavigations)throw Error(t('taskAttention.loading'));
    await window.vunemi.interruptQueued(id);
  },

  setQueue(queue) {
    set({ queue });
  },

  async stop() {
    set({taskApprovalStopped:true});
    await window.vunemi.stopRun();
    if (get().pendingStart) set({ pendingStart: null });
  },

  async pause() {
    await window.vunemi.pauseRun();
  },

  async resume() {
    await window.vunemi.resumeRun();
  },

  applyTaskPermissions(snapshot) {
    if (acceptsPermissionSnapshot(get(), snapshot, get().taskPermissions)) set({ taskPermissions: snapshot, taskPermissionsLoadError: null });
  },
  async refreshTaskPermissions() {
    const generation=permissionGeneration;
    const state=get(), sessionId=state.sessions.current, runId=state.activeRun?.runId??null;
    if(!sessionId || !window.vunemi.listTaskPermissions)return;
    try {
      const snapshot=await window.vunemi.listTaskPermissions({sessionId,runId});
      if(generation===permissionGeneration)get().applyTaskPermissions(snapshot);
    } catch(error) {
      if(generation===permissionGeneration&&get().sessions.current===sessionId&&(get().activeRun?.runId??null)===runId)set({taskPermissionsLoadError:String(error)});
    }
  },
  async approveTaskPermission(callId,offer) {
    const state=get(),call=state.runs.flatMap(r=>r.steps.flatMap(s=>s.calls)).find(c=>c.callId===callId&&c.taskPermissionOffer?.offerId===offer.offerId);
    if(!call||currentPermissionOffer(state,{...call,taskPermissionOffer:offer})===undefined)return;
    await window.vunemi.resolveTaskApproval({sessionId:offer.sessionId,runId:offer.runId,callId,decision:{kind:'approve_run',offerId:offer.offerId,offerRevision:offer.revision}});
  },
  async endApproveAll(runId) {
    await window.vunemi.endApproveAll(runId);
  },
  async revokeTaskPermission(grantId) {
    const generation=permissionGeneration;
    const snapshot=get().taskPermissions,grant=snapshot?.grants.find(g=>g.grantId===grantId&&g.status==='active');
    if(!snapshot||!grant||!acceptsPermissionSnapshot(get(),snapshot,null)||get().taskPermissionRevoking)return;
    set({taskPermissionRevoking:grantId,taskPermissionsError:null,taskPermissionsNotice:false});
    try {
      const result=await window.vunemi.revokeTaskPermission({grantId,sessionId:grant.sessionId,runId:grant.runId,expectedRevision:snapshot.revision});
      if(result.revision<=snapshot.revision||result.grants.find(g=>g.grantId===grantId)?.status!=='revoked')throw new Error(t("taskPermissions.revokeFailed"));
      if(generation===permissionGeneration&&acceptsPermissionSnapshot(get(),result,get().taskPermissions)){
        get().applyTaskPermissions(result);
        set({taskPermissionsNotice:true});
      }
    } catch(error) {
      if(generation===permissionGeneration&&get().sessions.current===snapshot.sessionId&&(get().activeRun?.runId??null)===snapshot.runId)set({taskPermissionsError:String(error)});
    } finally { if(get().taskPermissionRevoking===grantId)set({taskPermissionRevoking:null}); }
  },

  async decide(callId, decision, owner) {
    return window.vunemi.resolveApproval(callId, decision, owner);
  },

  async resolveHandoff(callId, outcome, owner) {
    return window.vunemi.resolveHandoff(callId, outcome, owner);
  },

  async resolvePlan(decision, owner) {
    return window.vunemi.resolvePlan(decision, owner);
  },

  async newSession(projectId) {
    const generation=++navigationGeneration;set({attentionTarget:null});
    const sessions = await window.vunemi.newSession(projectId);
    if(generation!==navigationGeneration)return;
    set({ sessions, tasks: sessions.tasks ?? [], runs: [], activeRun: null, pendingStart: null, queue: [], viewer: null, view: "chat" });
    void get().refreshContext();
  },

  async addProject() {
    const generation=++navigationGeneration;set({attentionTarget:null});
    const sessions = await window.vunemi.addProject();
    if (!sessions||generation!==navigationGeneration) return;
    set({ sessions, tasks: sessions.tasks ?? [], runs: [], activeRun: null, pendingStart: null, queue: [], viewer: null, view: "chat" });
    void get().refreshContext();
  },

  async removeProject(id) {
    const generation=navigationGeneration,sessions=await window.vunemi.removeProject(id);
    if(generation===navigationGeneration&&sessions.current===get().sessions.current)set({sessions});
  },

  async revealProject(id) {
    await window.vunemi.revealProject(id);
  },

  async refreshAttention(){
    const generation=++attentionLoadGeneration;set({attentionLoading:true});
    try{const snapshot=await window.vunemi.listAttention();if(generation===attentionLoadGeneration)set({attention:snapshot,attentionLoading:false,attentionError:null});}
    catch(error){if(generation===attentionLoadGeneration)set({attentionLoading:false,attentionError:String(error)});}
  },
  async dismissAttention(items){
    const generation=++attentionLoadGeneration;
    try{const snapshot=await window.vunemi.dismissAttention(items);if(generation===attentionLoadGeneration)set({attention:snapshot,attentionError:null});}
    catch(error){void get().refreshAttention();throw error;}
  },
  async openAttentionTask(item){
    const before=get(),snapshot=before.attention;
    if(!snapshot||!snapshot.items.some(i=>i.sessionId===item.sessionId&&i.taskId===item.taskId&&i.runId===item.runId))return;
    if(before.running&&item.sessionId!==before.sessions.current)throw Error(t('main.stopFirst'));
    const generation=++navigationGeneration,source=before.sessions.current;
    const target={sessionId:item.sessionId,taskId:item.taskId,runId:item.runId,revision:snapshot.revision};
    ++attentionNavigations;let result:Awaited<ReturnType<VunemiApi['openAttentionTask']>>;
    try{result=await window.vunemi.openAttentionTask(target);}catch(error){void get().refreshAttention();throw error;}finally{--attentionNavigations;}
    if(generation!==navigationGeneration||get().sessions.current!==source)return;
    if(result.target.sessionId!==target.sessionId||result.target.taskId!==target.taskId||result.target.runId!==target.runId||result.sessions.current!==target.sessionId)throw Error('Attention target changed.');
    if(target.sessionId===source)set({view:'chat',attentionTarget:{...target,nonce:++attentionNonce}});
    else{if(!result.events)throw Error('Missing conversation evidence.');set({sessions:result.sessions,tasks:result.sessions.tasks??tasksFromEvents(result.events),runs:result.events.reduce(foldEvent,[]),activeRun:null,pendingStart:null,queue:[],view:'chat',attentionTarget:{...target,nonce:++attentionNonce}});void get().refreshContext();}
    void get().refreshAttention();
  },
  async openSession(id) {
    const generation=++navigationGeneration;set({attentionTarget:null});
    if (id === get().sessions.current) return set({ view: "chat" });
    const { events, ...sessions } = await window.vunemi.openSession(id);
    if(generation!==navigationGeneration)return;
    // The timeline is a fold of its events, so a kept one rebuilds exactly.
    set({ sessions, tasks: sessions.tasks ?? tasksFromEvents(events), runs: events.reduce(foldEvent, []), activeRun: null, pendingStart: null, queue: [], view: "chat" });
    void get().refreshContext();
  },

  async rateRun(sessionId, runId, target, vote) {
    const generation = navigationGeneration;
    if (sessionId !== get().sessions.current) return;
    await window.vunemi.rateRun(sessionId, runId, target, vote);
    if (generation !== navigationGeneration || sessionId !== get().sessions.current) return;
    set(s => ({
      runs: s.runs.map(run => run.runId !== runId ? run : { ...run,
        satisfaction: { ...(run.satisfaction ?? {work:null, answer:null}), [target]: vote } }),
      tasks: s.tasks.map(task => task.quality?.runId !== runId ? task : { ...task,
        quality: { ...task.quality, satisfaction: { ...task.quality.satisfaction, [target]: vote } } }),
    }));
  },

  async renameSession(id, title) {
    const generation=navigationGeneration,sessions=await window.vunemi.renameSession(id,title);
    if(generation===navigationGeneration&&sessions.current===get().sessions.current)set({sessions});
  },

  async deleteSession(id) {
    const generation=++navigationGeneration;
    const wasCurrent = id === get().sessions.current;
    const sessions = await window.vunemi.deleteSession(id);
    if(generation!==navigationGeneration)return;
    set({ sessions, ...(wasCurrent && { tasks: sessions.tasks ?? [], runs: [], activeRun: null, pendingStart: null, queue: [], viewer: null }) });
    void get().refreshAttention();
  },

  async forgetSession() {
    const generation=++navigationGeneration;set({attentionTarget:null});
    const sessions = await window.vunemi.resetSession();
    if(generation!==navigationGeneration)return;
    set({ sessions, tasks: sessions.tasks ?? [], runs: [], activeRun: null, pendingStart: null, queue: [], viewer: null });
    void get().refreshContext();
  },

  setSessions(sessions) {
    // Main moved to another conversation on its own (a scheduled task started): its timeline starts empty.
    if(sessions.current!==get().sessions.current){++navigationGeneration;set({attentionTarget:null});}
    void get().refreshAttention();
    if (sessions.current !== get().sessions.current) set({ sessions, tasks: sessions.tasks ?? [], runs: [], activeRun: null, pendingStart: null, queue: [], viewer: null });
    else set((s) => ({ sessions, tasks: s.tasks.length ? s.tasks : sessions.tasks ?? [] }));
  },

  setArtefacts(artefacts) { set({ artefacts }); },

  async setLocale(locale) {
    get().applyLocale(await window.vunemi.setLanguage(locale));
  },

  applyLocale(locale) {
    setI18nLocale(locale);
    document.documentElement.lang = locale;
    set({ locale });
  },

  async refreshVoice() {
    const status = await window.vunemi.voiceStatus(get().voiceApps);
    set((s) => ({ voice: { ...s.voice, status } }));
  },

  setVoiceStatus(status) {
    set((s) => ({ voice: { ...s.voice, status } }));
  },

  async downloadVoice() {
    set((s) => ({ voice: { ...s.voice, error: null } }));
    try {
      const status = await window.vunemi.voiceDownload();
      set((s) => ({ voice: { ...s.voice, status } }));
    } catch (err) {
      const message = err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(err);
      set((s) => ({ voice: { ...s.voice, error: message } }));
      void get().refreshVoice();
    }
  },

  async cancelVoiceDownload() {
    await window.vunemi.voiceDownloadCancel();
  },

  async listen(voiceApps = false) {
    const { voice } = get();
    if (voice.state !== "off" || opening) return;
    opening = true;
    set({voiceReceipt:null});
    const generation = ++turn;
    appTurn = voiceApps && !voice.handsFree && !get().running && !get().pendingStart;
    const session = get().sessions.current;
    const ownsTurn = () => generation === turn && session === get().sessions.current;
    // macOS puts up its own dialog the first time; do it before the earcon,
    // so the sound doesn't promise a microphone the user hasn't allowed yet.
    const allowed = await window.vunemi.requestMic(appTurn).finally(() => (opening = false));
    if (!ownsTurn()) { released = false; return; }
    if (!allowed) {
      released = false;
      set((s) => ({
        voice: { ...s.voice, error: t("mic.notGranted") },
      }));
      return;
    }
    set((s) => ({ voice: { ...s.voice, state: "listening", partial: "", level: 0, error: null } }));
    earcon("start");
    // Voice chat listening by itself: the microphone is open for as long as the chat is.
    const itself = get().voice.handsFree && !get().voice.hold;
    try {
      let previewUntil = 0;
      const opened = await record({
        near: itself,
        ...(appTurn && {onCommandPause:(wav:ArrayBuffer)=>{
          if (!ownsTurn()) return;
          previewUntil = performance.now() + 2000;
          void window.vunemi.transcribe(wav, "preview").catch(() => {});
        }}),
        onLevel: (level) => ownsTurn() && set((s) => (s.voice.state === "listening" ? { voice: { ...s.voice, level } } : s)),
        // Hands-free: silence ends the turn, and the task starts straight away.
        onSilence: () => {
          if (!ownsTurn()) return;
          if (appTurn) void get().finishListening(false);
          else if (get().voice.handsFree && !get().voice.hold) void get().finishListening(true);
        },
      });
      if (!ownsTurn()) {
        opened.cancel();
        if (generation === turn) get().cancelListening();
        return;
      }
      recorder = opened;
      recordingOwner = ownsTurn;
      followAlong(set, appTurn, () => performance.now() < previewUntil);
      if (itself) offWhenQuiet(set, get);
      if (released) {
        released = false;
        void get().finishListening(true);
      }
    } catch (err) {
      if (generation !== turn) return;
      recorder = null;
      released = false;
      earcon("error");
      // Say which failure it was: a refused microphone and a broken audio
      // graph look identical to the user otherwise.
      const why = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      const denied = /NotAllowed|Permission/i.test(why);
      set((s) => ({
        voice: {
          ...s.voice,
          state: "off",
          level: 0,
          error: denied
            ? t("mic.denied")
            : t("mic.failed", { why }),
        },
      }));
    }
  },

  async finishListening(send) {
    const current = recorder;
    if (!current || get().voice.state !== "listening") return;
    const owner = recordingOwner;
    const shortcut = appTurn;
    appTurn = false;
    if (!owner?.()) { get().cancelListening(); return; }
    recordingOwner = null;
    recorder = null;
    stopFollowing();
    stayOn();
    earcon("stop");
    const mine = turn;
    set((s) => ({ voice: { ...s.voice, state: "thinking", level: 0 } }));
    try {
      const wav = await current.stop();
      if (!owner()) { if (mine === turn) get().cancelListening(); return; }
      const text = wav ? (await window.vunemi.transcribe(wav,shortcut && !send)).trim() : "";
      if (!owner()) { if (mine === turn) get().cancelListening(); return; }
      const launch = shortcut && !send && get().voiceApps && !get().running && !get().pendingStart &&
        get().view==="chat" && (quickCommand(text) || voiceLaunchName(text)) ? await window.vunemi.launchSpokenApp(text) : null;
      if (!owner()) { if (mine === turn) get().cancelListening(); return; }
      const submit = typeof launch==="object" && launch?.submit===true;
      set({voiceReceipt:typeof launch==="string"?launch:null});
      set((s) => ({
        voice: { ...s.voice, state: "off", partial: "", error: text ? null : t("mic.nothingHeard") },
        // Voice chat is a conversation: what was said goes straight out,
        // not into the text box as well.
        ...(text && !send && !launch && { dictated: text }),
      }));
      if (submit && text && owner()) {
        try { await get().send(text); }
        catch (err) { if(owner()) set({dictated:text}); throw err; }
        return;
      }
      if (text && send) {
        set((s) => ({ voice: { ...s.voice, turn: true } }));
        await get().send(text);
      }
      else if (!text) earcon("error");
    } catch (err) {
      if (mine !== turn) return;
      earcon("error");
      set((s) => ({
        voice: { ...s.voice, state: "off", partial: "", error: String((err as Error).message ?? err).replace(/^.*Error: /, "") },
      }));
    }
  },

  /** The way out of any voice state: drop the microphone, stop waiting, be quiet. */
  cancelListening() {
    recordingOwner = null;
    appTurn = false;
    recorder?.cancel();
    recorder = null;
    released = false;
    stopFollowing();
    stayOn();
    // A transcription still in flight is abandoned rather than awaited: its
    // result is ignored because the turn it belonged to is over.
    turn += 1;
    silence();
    set((s) => ({ voice: { ...s.voice, state: "off", partial: "", level: 0 } }));
  },

  /** "Stop talking": Vunemi is quiet and the turn is the user's. */
  stopTalking() {
    if (get().voice.state !== "speaking") return;
    silence();
    yourTurn(set, get);
  },

  setHandsFree(on) {
    set((s) => ({ voice: { ...s.voice, handsFree: on } }));
    // Off while it talks or listens: quiet, and the microphone is let go.
    if (!on && get().voice.state !== "off") get().cancelListening();
    else if (!on) silence();
    // Turning voice chat on starts the conversation; a mode that waits for
    // a second button looks like a button that doesn't work. Unless the
    // user chose to hold the button: then nothing listens until they do.
    else if (!get().voice.hold && get().voice.status?.canHear && get().voice.state === "off") void get().listen();
  },

  setVoiceHold(on) {
    try {
      localStorage.setItem(VOICE_HOLD_KEY, on ? "1" : "0");
    } catch {
      // Kept for this window only.
    }
    set((s) => ({ voice: { ...s.voice, hold: on } }));
    if (!get().voice.handsFree) return;
    // The microphone follows the choice at once: closed until held, or open again.
    if (on && get().voice.state === "listening") get().cancelListening();
    else if (!on && get().voice.state === "off" && !get().running) void get().listen();
  },

  holdStart() {
    const press = button.down(get().voice.state === "listening", Date.now());
    if (press === "end") return void endHeld(get);
    // Holding the button while Vunemi talks is how it is told to stop and listen.
    if (get().voice.state !== "off") get().cancelListening();
    void get().listen();
  },

  holdEnd() {
    if (button.up(Date.now()) === "end") endHeld(get);
  },

  suggest(text) {
    set({ suggested: text });
  },

  /** The composer takes the transcript exactly once. */
  takeDictation() {
    const text = get().dictated;
    if (text !== null) set({ dictated: null });
    return text;
  },

  ingestReads(events) {
    // One render per frame. Controls and errors always use the regular path.
    set(s=>({runs:foldReadBatch(s.runs,events),tasks:foldTaskReadBatch(s.tasks,events)}));
  },

  ingest(event) {
    // A typed task speaks for itself in the timeline; the voice bar is only
    // for turns that started with the microphone.
    if (event.type === "run.finished") set((s) => ({ voice: { ...s.voice, turn: false } }));
    // Hands-free means Vunemi answers out loud, sentence by sentence as it writes, then listens again.
    if (event.type === "message.delta" && get().voice.handsFree) {
      if (spokenRun !== event.runId) {
        spokenRun = event.runId;
        cutter = new SentenceCutter();
      }
      if (cutter) sayMore(event.runId, cutter.push(event.text), set, get);
    }
    if (event.type === "run.finished" && get().voice.handsFree) {
      const said = replyText(get().runs.find((r) => r.runId === event.runId));
      void finishTalking(event.runId, lastWords(said, event.status, event.detail), set, get);
    }
    set((s) => ({
      taskApprovalStopped:event.type==='run.started'?false:s.taskApprovalStopped,
      runs: foldEvent(s.runs, event),
      tasks: foldTasks(s.tasks, event),
      pendingStart: event.type === "run.started" && s.pendingStart?.goal === event.goal ? null : s.pendingStart,
      // Follows the events rather than the send() call: a queued message
      // starts on its own, with nobody in the UI having asked for it.
      activeRun:event.type==='run.started'?{runId:event.runId,sessionId:s.sessions.current}:event.type==='run.finished'&&s.activeRun?.runId===event.runId?null:s.activeRun,
      running: event.type === "run.started" ? true : event.type === "run.finished" && (!s.activeRun||s.activeRun.runId===event.runId) ? false : s.running,
      paused:
        event.type === "run.paused" ? true : event.type === "run.resumed" || event.type === "run.finished" ? false : s.paused,
      // The user will need to see the page the agent is handing over.
      ...(event.type === "handoff.required" && { paneOpen: true }),
    }));
    if(get().attention!==null&&['run.started','run.finished','plan.proposed','plan.resolved','approval.required','approval.resolved','handoff.required','handoff.resolved','choice.asked','choice.answered','tool.finished','task.progress'].includes(event.type)){
      if(attentionRefreshTimer)clearTimeout(attentionRefreshTimer);
      attentionRefreshTimer=setTimeout(()=>{attentionRefreshTimer=undefined;void get().refreshAttention();},150);
    }
    if (event.type === "run.finished" || event.type === "context.compacted") void get().refreshContext();
  },

  setEmbedded(state) {
    // Only a newly shown active tab brings the pane up. Background research
    // tabs leave the user's selection and panel visibility alone.
    const previous = get().embedded;
    const shown = state.activeId !== null && (
      state.activeId !== previous.activeId ||
      (state.tabs.some((tab) => tab.id === state.activeId) &&
        !previous.tabs.some((tab) => tab.id === state.activeId))
    );
    set({ embedded: state, ...(shown && get().browserAutoOpen && { paneOpen: true }) });
  },

  setBrowserAutoOpen(on) {
    storeAutoOpen(on);
    set({ browserAutoOpen: on });
  },

  setPaneOpen(open) {
    set({ paneOpen: open });
  },

  showPicture(picture) {
    set({ viewer: picture });
  },

  async showPreview(id) {
    const title = await window.vunemi.previewArtefact(id);
    // It opens where the browser and pictures do: beside the chat.
    set({ preview: { title }, viewer: null, view: "chat" });
  },

  closePreview() {
    window.vunemi.previewClose();
    set({ preview: null });
  },

  setActivity(entries) {
    set({ activity: entries });
  },

  setView(view) {
    set({ view });
  },

  openSettings(section) {
    set({ view: "settings", settingsSection: section });
  },

  openProjectNotes(projectId) {
    set({ view: "memory", memoryFocus: { kind: "project", id: projectId } });
  },

  openMemory(focus) {
    set({ view: "memory", memoryFocus: focus });
  },

  openMade() {
    set({ view: "settings", settingsSection: "activity", activityMade: true });
  },

  openConnection(id) {
    set(id === null ? { connectionFocus: null } : { view: "settings", settingsSection: "connections", connectionFocus: id });
  },

  async refreshLibrary() {
    // A build without the library answers "off"; an older main process doesn't answer at all.
    const library = await window.vunemi.automationLibrary().catch(() => null);
    set({ library });
  },

  openAutomations(recipe = null) {
    set({ view: "automations", recipeFocus: recipe });
  },

  openWatch(id) {
    // Without the library the watches are listed in Settings, beside the scheduled tasks.
    if (get().library?.enabled) set({ view: "automations", recipeFocus: null, watchFocus: id });
    else set({ view: "settings", settingsSection: "automations", watchFocus: id });
  },

  setNavFolded(folded) {
    storeFolded(folded);
    set({ navFolded: folded });
  },
}));

type Set = (fn: (s: State) => Partial<State> | State) => void;

/**
 * The running transcript. Whisper re-reads the whole clip each time, which is
 * cheap enough at this length and means the text settles as the sentence
 * finishes instead of drifting. One request at a time; a slow pass just skips
 * a beat.
 */
function followAlong(set: Set, shortCommand = false, previewActive = () => false): void {
  stopFollowing();
  let busy = false;
  // Reserve the first two ticks for command recognition, then resume dictation.
  let reserved = shortCommand ? 2 : 0;
  following = setInterval(() => {
    if (reserved > 0) { reserved--; return; }
    if (previewActive()) return;
    const owner = recordingOwner;
    const clip = !busy && owner?.() ? recorder?.snapshot() : null;
    if (!clip) return;
    busy = true;
    void window.vunemi
      .transcribe(clip)
      .then((text) => {
        if (text.trim() && recorder && owner?.()) set((s) => (s.voice.state === "listening" ? { voice: { ...s.voice, partial: text.trim() } } : s));
      })
      .catch(() => {
        // The final transcription is the one that matters; this one can fail.
      })
      .finally(() => {
        busy = false;
      });
  }, FOLLOW_MS);
}

function stopFollowing(): void {
  if (following) clearInterval(following);
  following = null;
}

/** Quiet, now: what is being said stops, what was waiting is not said, and the rest of that reply stays unsaid. */
function silence(): void {
  silenced = spokenRun;
  player?.stop();
  void window.vunemi.stopSpeaking();
}

/** Says more of a reply. The first sentence opens the microphone too, so the user can speak over it. */
function sayMore(runId: string, sentences: string[], set: Set, get: () => State): void {
  if (sentences.length === 0 || runId === silenced) return;
  const state = get().voice.state;
  // The user has the turn: nothing is said over them, now or when they are done.
  if (state === "listening" || state === "thinking") {
    silenced = runId;
    return;
  }
  player ??= new SpeechPlayer({ synthesize: (text) => window.vunemi.synthesize(text) });
  for (const sentence of sentences) player.say(sentence);
  if (state !== "speaking") void startTalking(set, get);
}

async function startTalking(set: Set, get: () => State): Promise<void> {
  set((s) => ({ voice: { ...s.voice, state: "speaking", partial: "", level: 0, error: null } }));
  // No microphone opens by itself where the user holds a button to talk.
  if (recorder || get().voice.hold) return;
  const generation = turn;
  const session = get().sessions.current;
  const ownsTurn = () => generation === turn && session === get().sessions.current;
  try {
    const opened = await record({
      near: true,
      onLevel: (level) => set((s) => (s.voice.state === "listening" ? { voice: { ...s.voice, level } } : s)),
      onSilence: () => {
        if (ownsTurn() && get().voice.handsFree && !get().voice.hold) void get().finishListening(true);
      },
      onSpokenOver: () => {
        if (!ownsTurn() || get().voice.state !== "speaking") return;
        silence();
        // No sound for it: they are already talking.
        set((s) => ({ voice: { ...s.voice, state: "listening", partial: "", level: 0, error: null } }));
        followAlong(set);
      },
    });
    // The talking may have ended, or been stopped, while the microphone was opening.
    if (!ownsTurn() || get().voice.state !== "speaking" || recorder) opened.cancel();
    else { recorder = opened; recordingOwner = ownsTurn; }
  } catch {
    // No microphone: Vunemi still talks, it just can't be spoken over.
  }
}

/** The reply is over: its last words are said, then the turn goes back — the hands-free loop. */
async function finishTalking(runId: string, whole: string, set: Set, get: () => State): Promise<void> {
  if (spokenRun === runId && cutter) sayMore(runId, cutter.flush(), set, get);
  else if (runId !== silenced && whole.trim()) {
    // None of it was said while it was written (it came whole, or it is an error's text): it is said now.
    spokenRun = runId;
    const all = new SentenceCutter();
    sayMore(runId, [...all.push(whole), ...all.flush()], set, get);
  }
  cutter = null;
  await player?.finished();
  // Spoken over or stopped in the meantime: the turn has already gone where it went.
  if (get().voice.state === "speaking") yourTurn(set, get);
}

/** From talking to listening, on the microphone that is already open. */
function yourTurn(set: Set, get: () => State): void {
  const open = recorder;
  // Only if the user hasn't since turned it off or started something else.
  if (!get().voice.handsFree || get().running || !open) {
    open?.cancel();
    recorder = null;
    set((s) => ({ voice: { ...s.voice, state: "off", level: 0 } }));
    if (get().voice.handsFree && !get().voice.hold && !get().running) void get().listen();
    return;
  }
  open.engage();
  set((s) => ({ voice: { ...s.voice, state: "listening", partial: "", level: 0, error: null } }));
  earcon("start");
  followAlong(set);
  offWhenQuiet(set, get);
}

/**
 * Voice chat that listens by itself does not stay open on an empty room:
 * when nobody has spoken for a while it turns itself off, and says so.
 */
function offWhenQuiet(set: Set, get: () => State): void {
  stayOn();
  quiet = setTimeout(() => {
    quiet = null;
    if (get().voice.state !== "listening" || !get().voice.handsFree || recorder?.spoke()) return;
    get().setHandsFree(false);
    earcon("stop");
    set((s) => ({ voice: { ...s.voice, error: t("voice.wentQuiet") } }));
  }, QUIET_OFF_MS);
}

function stayOn(): void {
  if (quiet) clearTimeout(quiet);
  quiet = null;
}

/** The held turn is over: sent now, or as soon as the microphone that is still opening has opened. */
function endHeld(get: () => State): void {
  if (recorder) void get().finishListening(true);
  else if (opening || get().voice.state === "listening") released = true;
}

/** One subscription owned by the App lifecycle, with stale promise and unsubscribe guards. */
export function startTaskPermissionsWatch():()=>void {
 let live=true;
 ++permissionGeneration;
 const off=window.vunemi.onTaskPermissionsChanged?.(snapshot=>{if(live)useStore.getState().applyTaskPermissions(snapshot);});
 const offState=useStore.subscribe((state,previous)=>{
  if(state.sessions.current!==previous.sessions.current||state.activeRun?.runId!==previous.activeRun?.runId){
   permissionGeneration++;
   useStore.setState({taskPermissions:null,taskPermissionsError:null,taskPermissionsLoadError:null,taskPermissionsNotice:false,taskPermissionRevoking:null});
   void state.refreshTaskPermissions();
  }
 });
 void useStore.getState().refreshTaskPermissions();
 return ()=>{live=false;permissionGeneration++;off?.();offState();};
}

// A microphone turn belongs to the chat where it started, even across an A → B → A switch.
useStore.subscribe((state, previous) => {
  if (state.sessions.current !== previous.sessions.current && (opening || state.voice.state !== "off")) {
    state.cancelListening();
  }
});
