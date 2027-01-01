import type { BrowserShortcut } from "./browser-shortcuts.js";
import type { BrowserAction, BrowserDownload, BrowserFindResult, BrowserLibraryView, BrowserSelectionDraft } from "./browser-experience.js";
export type AttentionReason='plan'|'approval'|'user'|'review'|'uncertain'|'recovery';
export interface AttentionItem {sessionId:string;taskId:string;runId:string;status:string;reason:AttentionReason;title:string;sessionTitle:string;updatedAt:number;projectId?:string}
export interface AttentionSnapshot {revision:number;items:AttentionItem[];truncated:boolean}
export interface AttentionTarget {sessionId:string;taskId:string;runId:string;revision:number}
export interface ResolutionOwner { runId:string; requestId:string }
import type {NativeRecipeTargetView,NativeRecipeSetupInput,NativeRecipeReadOffer,NativeRecipeOffsetChoice,NativeRecipeOffer,NativeRecipesSnapshot,PrepareNativeRecipeRequest,ApproveNativeRecipeRequest,RevokeNativeRecipeRequest,SetupOwner} from './native-recipes.js';
/**
 * The IPC contract between main, preload and renderer. Types only — each side
 * imports these so a channel can't drift out of sync with its handler.
 */

import type { TaskPermissionOfferView, TaskPermissionView, TaskPermissionsSnapshot, TaskPermissionRevokeRequest, TaskRecord, QuotedSource, ActionClass, AgentEvent, ApprovalDecision, AutonomyPolicy, ChoiceAnswer, HandoffOutcome, MentionRef, PlanDecision, Produced, ProviderKind } from "@vunemi/agent-core";
import type { PlatformInfo } from "@vunemi/platform";
import type { ConnectorView, PrivacyPane } from "@vunemi/connectors";
import type { OutboxEvent, Pending, UncertainSend } from "@vunemi/mail";
import type { Locale } from "@vunemi/i18n";

export type { ConnectorView, PrivacyPane };
export type { MentionRef, TaskPermissionOfferView, TaskPermissionView, TaskPermissionsSnapshot, TaskPermissionRevokeRequest };
export type ScopedApprovalRequest={sessionId:string;runId:string;callId:string;decision:{kind:"approve_run";offerId:string;offerRevision:number}};

/**
 * Something "@" offers, as the menu lists it: a conversation or meeting to
 * bring into a message, or a topic to put the conversation in (its id is its
 * name). An untitled meeting has an empty title.
 */
export interface MentionItem {
  kind: MentionRef["kind"] | "topic";
  id: string;
  title: string;
  /** When it was last worked on, or held. */
  at: number;
}

/** The Memory page's tree: every topic, with its notes and sources by title, newest first. */
export interface TopicTreeView {
  /** The folder in Documents the topics are in. */
  root: string;
  topics: {
    name: string;
    about: string;
    updatedAt: number;
    /** Made by Vunemi for a web lookup; the user keeps or deletes it. */
    temporary?: true;
    notes: { title: string; updatedAt: number }[];
    sources: { name: string; updatedAt: number }[];
    /** Folders linked to the topic: read where they are, never copied. */
    folders: {
      path: string;
      state: "ok" | "missing" | "refused";
      files: number;
      indexed: number;
      /** Its subfolders, the largest first, and whether each is searched by meaning. */
      subfolders: { name: string; files: number; meaning: boolean }[];
    }[];
    /** Sources that are copies of files a linked folder holds. */
    copies: number;
    /** From the last check, after a pass while Vunemi was idle. */
    checks: TopicCheckView[];
  }[];
  /** Whether files other than text can be added (MarkItDown in this build). */
  canConvert: boolean;
}

/** Something on a topic's pages or folders that needs a look (topics/checks.ts). */
export type TopicCheckView =
  | { kind: "deadLink"; page: string; link: string }
  | { kind: "orphan"; page: string }
  | { kind: "samePage"; pages: string[] }
  | { kind: "stale"; page: string; files: string[] }
  | { kind: "folder"; path: string; state: "missing" | "refused" };

export interface TopicNoteView {
  topic: string;
  title: string;
  text: string;
  by: "vunemi" | "user";
  /** Where it came from: source names, or "conversation: <title>, <date>". */
  sources: string[];
  created: string;
  updated: string;
  /** Titles it links to with [[…]] that are notes of the topic. */
  links: string[];
  /** [[…]] that lead to a linked file, and the file's name. */
  files: { link: string; name: string }[];
  /** Titles it links to that aren't notes or files (yet). */
  missing: string[];
  /** Other names of what the page is about. */
  aliases: string[];
  /** The files it cites, by the names the tools give them. */
  cites: { name: string; heading?: string }[];
  /** Cited files that changed since the page was written. */
  stale: string[];
  linkedFrom: string[];
  /** The file's time when read: saving refuses when it changed since. */
  stamp: number;
}

export interface TopicSourceView {
  topic: string;
  name: string;
  original: string;
  /** Whether the file it was made from is still where it was. */
  originalThere: boolean;
  added: string;
  bytes: number;
  chars: number;
  /** The Markdown, cut for showing when very long. */
  text: string;
  cut: boolean;
}

/** A file in a folder linked to a topic, shown read only. */
export interface TopicFileView {
  topic: string;
  /** How it is named and opened: the folder's name, then its path inside it. */
  name: string;
  folder: string;
  rel: string;
  title: string;
  text: string;
  cut: boolean;
  /** Whether the file is still where it was. */
  there: boolean;
  /** The files of its folder it links to and that link to it, by name; the pages citing it, by title. */
  linksTo: string[];
  linkedFrom: string[];
  citedBy: string[];
}

export interface TopicSearchView {
  /** A file is in a linked folder; `name` is how it is opened (folder name and path inside it). */
  hits: { kind: "note" | "source" | "file"; topic: string; title: string; snippet: string; name?: string }[];
  /** Parts not yet searchable by meaning. */
  pending: number;
  byMeaning: boolean;
}

/** What adding files to a topic did, file by file. */
export interface TopicAddedView {
  added: string[];
  already: string[];
  failed: { file: string; error: string }[];
  /** Files in the picked folders of a kind that can't be added. */
  skipped: number;
  /** Files not added because the topic would hold more sources than it can. */
  left: number;
  /** Files in the picked folders left out: another file there is the same document in another kind. */
  copies: number;
  /** The folders held too many entries to look through all of them. */
  stopped: boolean;
  /** Folders linked, with the readable files found in them. */
  linked: { folder: string; files: number }[];
}

/** What the connections screen collects before a server can be added. */
export interface NewMcpServer {
  label: string;
  /** A command to run, or an https URL to talk to. */
  kind: "stdio" | "http";
  /** For stdio: the whole command line, e.g. `npx -y @some/mcp-server`. */
  command?: string;
  /** For http. */
  url?: string;
  /** Header or environment values, as the user typed them. */
  env?: Record<string, string>;
}

/** A kept conversation, as the sidebar lists it. */
export interface SessionSummary {
  importedFrom?: "chatgpt" | "claude";
  id: string;
  /** The first task, in the user's words. */
  title: string;
  updatedAt: number;
  /** Tasks run in it. */
  runs: number;
  /** Its last task was cut short when Vunemi closed: steps it finished, and when. */
  interrupted?: { steps: number; at: number };
  /** The project it belongs to, if any. */
  projectId?: string;
  /** The topic it is in, if any. */
  topic?: string;
}

export interface PrivateMemorySnapshot {
  revision: number; owner: string; summary: string; profileMax: number;
  documents: { id: string; title: string; chars: number; updatedAt: number }[];
}
export interface PrivateMemoryDocument { revision: number; id: string; title: string; text: string }
export interface PrivateMemoryPreview {
  token: string; revision: number; owner: string; summary: string; warning: string | null;
  documents: { id: string; title: string; chars: number; exists: boolean; otherPerson: boolean }[];
}

export interface ChatImportPreview {
  token: string;
  skipped: number;
  chats: { id: string; title: string; source: "chatgpt" | "claude"; messages: number; updatedAt: number; exists: boolean }[];
}
export interface ChatImportResult { imported: number; duplicates: number; sessions: SessionList }

/** A project as the sidebar shows it. */
export interface ProjectView {
  id: string;
  name: string;
  /** Where it is, with ~ for the home folder. */
  folder: string;
  /** The folder has been moved or deleted since. */
  missing: boolean;
}

/** A scheduled task as the settings list shows it; `when` is already in the user's language. */
export interface AutomationView {
  id: string;
  title: string;
  task: string;
  when: string;
  enabled: boolean;
  /** What the user allowed it at set-up, and can take back here. */
  apps?: { name: string; bundleId: string }[];
  files?: string[];
  next?: number;
  lastRunAt?: number;
  lastStatus?: "done" | "stopped" | "error" | "missed" | "noModel";
}

/** One thing a watch told or did, newest first on its row. All of it is plain text; some of it is a page's. */
export interface WatchEventView {
  at: number;
  kind: "report" | "switch" | "candidate" | "unreadable" | "undo";
  text: string;
  was?: string;
  now?: string;
  url: string;
  /** What "Ask about this" quotes, made in main; main checks it against the stored event before a model sees it. */
  quote: string;
}

/**
 * A watch as the Automations page shows it, made in the main process (watches/view.ts). Every text is already in
 * the user's language and is shown as text only: what came from a page is never markup.
 */
export interface WatchView {
  id: string;
  title: string;
  kind: "price" | "list" | "text" | "mail";
  url?: string;
  /** The shop it is watched at, for a price. */
  seller?: string;
  when: string;
  /** As the frequency picker sets it. */
  schedule: { kind: "hourly"; every: number } | { kind: "daily"; time: string; days?: number[] };
  enabled: boolean;
  /** The current value: a price and stock, how many entries or lines. */
  now?: string;
  lastCheckAt?: number;
  /** Why it waits or could not be read. */
  problem?: string;
  /** Kept to be looked at when Vunemi is idle. */
  doubtful?: string;
  /** Another seller waiting for the user's answer; `url` is what "Watch this one" and "No" send back. */
  candidate?: { url: string; seller: string; name: string; now: string; why: string };
  /** The latest move to another seller can still be taken back. */
  canUndoSwitch: boolean;
  /** Newest first. */
  events: WatchEventView[];
}

/** What the user is shown before a scheduled task is set up, from the gallery or from chat. */
export interface SetupView {
  title: string;
  body: string;
  when: string;
  /** The time and weekdays (0 = Sunday) the setup form starts from; null where they can't be changed. */
  time: string | null;
  days: number[] | null;
  /** What it does and what it never does, made from what its runs are allowed to use. */
  lines: { does: boolean; text: string }[];
  /** Connections that have to be switched on first, one line each. */
  off: string[];
  /** Why it can't be set up; null when it can. */
  refused: string | null;
  /** How the model describes a task set up from chat. Its words, not checked: the lines above are. */
  explanation?: string;
}

/** A task Vunemi offers to schedule, with the summary shown before it is set up. */
export interface RecipeView extends SetupView {
  id: string;
  category: "morning" | "work" | "files";
}

/** A shortcut Vunemi offers to build, with what is shown before it is. */
export interface ShortcutRecipeView {
  id: string;
  title: string;
  body: string;
  /** Its steps in plain words, and what it does and never does; both made from its blocks. */
  steps: string[];
  lines: { does: boolean; text: string }[];
  /** The user has a shortcut of this name. */
  installed: boolean;
}

/** How building a shortcut ended. Vunemi opens it in Shortcuts; adding it is the user's answer there. */
export type ShortcutInstallView = { state: "added" | "notAdded" | "exists"; name: string } | { state: "failed"; name: string; reason: string };

/** The automation library; `enabled` is false while it is switched off in this build. */
export interface AutomationLibraryView {
  enabled: boolean;
  recipes: RecipeView[];
  shortcuts: ShortcutRecipeView[];
}

export interface SessionList {
  /** Local goal/step/operation records; no additional model or network request. */
  tasks?: TaskRecord[];
  /** The conversation new tasks go into. May not be listed yet: an empty one is not kept. */
  current: string;
  sessions: SessionSummary[];
  /** The project the current conversation works in, if any. */
  project?: string;
  /** The topic the current conversation is in, if any. */
  topic?: string;
  projects: ProjectView[];
}

export interface MailAppAccount {
  name: string;
  emails: string[];
  connected: boolean;
}

export interface MailAccountInput {
  email: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  user: string;
  password: string;
  clientId?: string;
}

export interface PermissionSettings {
  policy: AutonomyPolicy;
  planBeforeRun: boolean;
}

/**
 * A secret as the rest of the app may see it: a name, and what it's for.
 * Declared here rather than imported from @vunemi/vault so the renderer never
 * pulls in the module that can actually decrypt anything.
 */
export interface SecretInfo {
  name: string;
  note?: string;
  createdAt: number;
  lastUsedAt?: number;
}

/** Whether this Mac can hear and speak, and what to do if it can't. */
export interface VoiceStatus {
  canHear: boolean;
  canSpeak: boolean;
  engine: string;
  hint?: string;
  /** No speech model yet, and Vunemi can download one: its size in bytes. */
  download?: { bytes: number };
  /** That download, while it runs. */
  downloading?: { received: number; total: number };
}

/** What the Vault can tell the UI. Values are never part of this. */
export interface VaultStatus {
  needsMigration?: boolean;
  restartRequired?: boolean;
  /** False when this Mac has no secure storage, so nothing may be saved. */
  available: boolean;
  secrets: SecretInfo[];
  /** Linux: why the system keyring can't keep the Vault's key, in the user's words. */
  keyring?: string;
}

export interface ProviderStatus {
  kind: ProviderKind;
  baseUrl: string;
  reachable: boolean;
  /** Full specs, e.g. `lmstudio:qwen/qwen3.6-35b-a3b`. */
  models: string[];
  error?: string;
}

/** Read-only health identities; contains no credentials or execution controls. */
export interface CoordinatorStatus {
  mainPid: number;
  workers: Array<{ role: "session" | "native" | "vault"; pid: number; startedAt: number }>;
}

export interface SearchLocation {
  country: string | null;
  city: string | null;
}

export interface LocalModelSettings {
  /** Absent means follow the main model, including future changes. */
  subagentModel?: string;
  endpoints: { lmstudio: string; ollama: string; llamacpp: string };
  ollamaContextLength: number;
}

export interface ModelCheckResult {
  toolCalled: boolean;
  durationMs: number;
  promptTokens: number | null;
  completionTokens: number | null;
}

export interface ActivityEntry {
  /** The tool call's id. */
  id: string;
  at: number;
  runId: string;
  /** The task this was part of. */
  goal: string;
  tool: string;
  actionClass: ActionClass;
  status: "running" | "waiting-user" | "ok" | "error" | "refused";
  preview?: string;
  result?: string;
  durationMs?: number;
  /** Label of the undo a tool offered, while it is still available. */
  undo?: string;
  undone?: boolean;
}

/**
 * One row of the Artefacts screen. The renderer gets what it needs to draw
 * and which buttons to offer — never a path to hand back. Opening names the
 * artefact by id, and main looks the path up and checks it again.
 */
export interface ArtefactView {
  id: string;
  at: number;
  goal: string;
  item: Produced;
  /** A file or download that is no longer where it was made. */
  missing: boolean;
  /** Opens with its default app: a document, a picture, media. */
  canOpen: boolean;
  /** Can be shown in Finder. */
  canReveal: boolean;
  /** A web page: shown beside the chat, offline. */
  canPreview: boolean;
  /** Its undo is still held (this session only). */
  canUndo: boolean;
}

/**
 * Works from anywhere, even when Vunemi isn't focused. Windows keeps
 * Ctrl+Shift+Esc for Task Manager and never lets an app register it, so
 * there it is Ctrl+Alt+Shift+Esc (the user's choice, 23 Nov 2026).
 */
export function emergencyStopAccelerator(system: NodeJS.Platform | string): string {
  return system === "win32" ? "Control+Alt+Shift+Escape" : "CommandOrControl+Shift+Escape";
}

/** How big a request the model takes, and how much of it the next one would use. */
export interface ContextInfo {
  window: number;
  /** False when the server didn't say and the window is Vunemi's assumption. */
  known: boolean;
  estimate: number;
}

export interface LockState {
  enabled: boolean;
  locked: boolean;
  /** The Mac's own lock screen is up, so there is nobody to ask yet. */
  away: boolean;
}

/** What macOS said. The message, when there is one, is already in the user's language. */
export type LockAttempt = { ok: true; state: LockState } | { ok: false; state: LockState; message: string | null };

export interface StartRunRequest {
  quotedSource?: QuotedSource;
  goal: string;
  model: string;
  /** Files the user attached: dropped on the window or picked. */
  attachments?: string[];
  /** Conversations and meetings brought in with "@". */
  mentions?: MentionRef[];
}

export interface EmbeddedTab {
  ownership?: "user" | "research";
  favicon?: string;
  failure?: { kind: "load" | "crashed"; code?: number };
  zoom?: number;
  findResult?: BrowserFindResult;
  id: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** The agent is attached to this tab. */
  agent: boolean;
  /**
   * The page was refused as a private-network address. `trustable` is false
   * for this Mac's own addresses, which can't be trusted.
   */
  blocked: { host: string; trustable: boolean } | null;
  /** The page asked for a passkey; show guidance when no native phone sheet is available. */
  passkey: boolean;
  /** Google refused to sign in on this page. */
  signInRefused: boolean;
  /** Google asks again for a sign-in that came from the sign-in browser: it has ended. */
  signInEnded: boolean;
}

export interface EmbeddedState {
  /** The signed runtime was configured for device-bound passkeys, not a claim of iCloud support. */
  nativePasskeys?: boolean;
  /** Bundled, provenance-verified macOS ARM64 native phone transport, independent of TouchID. */
  nativePhonePasskeys?: boolean;
  tabs: EmbeddedTab[];
  activeId: string | null;
  /**
   * Signing in through a real Chrome-family browser: its name (null when none is
   * installed) and the tab whose sign-in is under way there.
   */
  signIn: { browser: string | null; waiting: { tabId: string } | null };
}

export type TrustedSiteResult =
  | { ok: true; sites: string[]; host: string }
  | { ok: false; reason: "invalid" | "this-computer" | "full" };

/** The browser pane's rectangle in window coordinates (CSS px). */
/** Fixed diagnostic tags only: never send layout keys, addresses or page data. */
export interface NativeLayoutCause {
  kind: "app" | "workspace" | "pane" | "toolbar" | "sample" | "mount" | "clear" | "os-resize" | "unknown" | "tab-close" | "tab-destroyed" | "host-closed";
  fields?: number[];
}

export interface PaneBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A message the user sent while the agent was busy. */
export interface QueuedMessage {
  quotedSource?: QuotedSource;
  id: string;
  text: string;
  attachments: string[];
  mentions: MentionRef[];
  model: string;
  at: number;
}

// -- the built-in engine -----------------------------------------------------

export interface RuntimeSettings { threads?: number; microBatch?: number }
export interface TuningScore { settings: RuntimeSettings; generation: number; prompt: number }
export interface TuningView {
  id: string;
  state: "running" | "restoring" | "done" | "cancelled" | "failed";
  completed: number;
  total: number;
  baseline?: TuningScore;
  best?: TuningScore;
  error?: string;
}

export type EngineStateName = "absent" | "idle" | "starting" | "ready" | "failed";
export interface CatalogView { id: string; name: string; size: number; license: string }
export interface InstalledView {
  id: string;
  name: string;
  size: number;
  license: string;
  /** The context length the model loads with. */
  context: number;
  /** The longest the setting allows: what the model was trained for, or this Mac's default when the file does not say. */
  maxContext: number;
  /** Sees images; can be given its vision part; or has none. */
  vision: "yes" | "add" | "no";
  /** Bytes the model takes loaded, before any context: weights and vision part. */
  weights: number;
  /** How much the context's memory grows per token, from the model file; absent when it doesn't say. */
  kvBytesPerToken?: number;
  /** The vision part's size, when it can be added and is known. */
  visionSize?: number;
  /** "unloadable": the engine couldn't load the model to test it. */
  toolTest?: "ok" | "failed" | "unloadable";
  performance?: { context: number; baseline: TuningScore; best: TuningScore; at: number };
}
export interface DownloadView {
  id: string;
  name: string;
  received: number;
  total: number;
  bytesPerSecond: number;
  state: "downloading" | "paused" | "testing";
  /** Only the vision part of an installed model. */
  vision?: true;
}
export interface EngineView {
  available: boolean;
  /** This Mac's memory, for the context length's estimate. */
  totalMemory: number;
  /** cause: the memory ran out, or the engine couldn't load the model file. */
  engine: { state: EngineStateName; model: string | null; error?: string; cause?: "memory" | "model" };
  recommended: CatalogView;
  /** The recommendation first, then each smaller model, one step at a time. */
  choices: CatalogView[];
  installed: InstalledView[];
  download: DownloadView | null;
  tuning?: TuningView;
}
/** A popular model on Hugging Face that fits this Mac and can use tools. */
export interface PopularView { id: string; repo: string; maker: string; name: string; likes: number; license: string; size: number }
export interface SearchHitView { repo: string; author: string; downloads: number; trusted: boolean }
export type InspectView =
  | { ok: true; repo: string; name: string; license: string; size: number }
  | { ok: false; repo: string; reason: "gated" | "license" | "tooBig" | "noFile" | "notFound" };
export type DownloadRequest = { catalog: string } | { repo: string } | { resume: true } | { vision: string };

/** A work note, for the project's notes view and the timeline's delete. */
export interface WorkNoteView {
  id: string;
  title: string;
  text: string;
  sources: string[];
  updatedAt: number;
}

/** A local model server the model manager measures and may stop. */
export type ResidentId = "chat" | "meaning" | "voice";

/** The model manager's last decision, for the models page. */
export type ModelsDecision =
  | { at: number; kind: "unloaded"; ids: ResidentId[] }
  | { at: number; kind: "lowered"; context: number; wanted: number };

/** "Now in memory" on the models page. Bytes are null when they could not be measured. */
export interface ModelsMemoryView {
  rss?: number;
  estimated?: number | null;
  subagent?: { model: string; bytes: number | null };
  chatModel?: string;
  total: number;
  available: number | null;
  residents: { id: ResidentId; loaded: boolean; bytes: number | null }[];
  last: ModelsDecision | null;
}

/** A note in memory, with the user's own words it came from. */
export interface MemoryNoteView {
  id: string;
  text: string;
  kind: "general" | "topic";
  createdAt: number;
  updatedAt: number;
  givenAt: number | null;
  confirmed: number;
  /** `sessionId` is null for a note moved from the old Preferences list. */
  evidence: { quote: string; sessionId: string | null; at: number }[];
}

/** Search by meaning: its model, and whether it is here. */
export type MemorySearchStatus =
  | { state: "unavailable" }
  | { state: "absent"; bytes: number }
  | { state: "downloading"; bytes: number; received: number }
  | { state: "ready"; bytes: number };

/** One stretch of a meeting, written down. Seconds from the start of the recording. */
export interface MeetingLine {
  source: "me" | "others";
  start: number;
  end: number;
  text: string;
  /** Which of the others said it, when they were told apart. */
  speaker?: number;
}

/** One of the others in a meeting, told apart by voice; the name is the user's, empty until given. */
export interface MeetingSpeaker {
  id: number;
  name: string;
}

/** The models that tell speakers apart, and whether they are here. */
export type SpeakersStatus =
  | { state: "unavailable" }
  | { state: "absent"; bytes: number }
  | { state: "downloading"; bytes: number; received: number }
  | { state: "ready"; bytes: number };

/** An extra ability that is a download: a separate program Vunemi runs in a sandbox. */
export type AddonId = "documents" | "sheets" | "slides" | "pdf" | "drawing" | "photo" | "video";

/** The shelf an add-on sits on in Settings. */
export type AddonCategory = "office" | "images" | "video";

export type AddonFailure = "space" | "network" | "integrity" | "host" | "signature" | "unpack";

/** `from`: the earlier version on this Mac, when the work is an update. */
export type AddonStatus =
  | { state: "absent" }
  | { state: "downloading"; received: number; from?: string }
  | { state: "installing"; from?: string }
  | { state: "ready"; version: string }
  /** An earlier version is installed; the tools need the pinned one. */
  | { state: "outdated"; version: string }
  | { state: "failed"; reason: AddonFailure; from?: string };

export interface AddonView {
  id: AddonId;
  category: AddonCategory;
  /** The program's own name. */
  engine: string;
  /** Who makes the program, and the licence it is published under. */
  publisher: string;
  licence: string;
  version: string;
  bytes: number;
  /** The project's page. */
  source: string;
  status: AddonStatus;
}

/** Telling speakers apart: whether the user wants it, and whether it can be done yet. */
export interface SpeakersView {
  on: boolean;
  models: SpeakersStatus;
}

/**
 * Letting another assistant (Claude, Codex) read meetings: whether the user
 * allows it, and what they add to that assistant's settings to connect it.
 */
export interface MeetingsSharedView {
  on: boolean;
  /** For Claude's settings file, as JSON. */
  claude: string;
  /** For Codex's settings file, as TOML. */
  codex: string;
}

export type MeetingState = "recording" | "transcribing" | "separating" | "summarising" | "done" | "failed";

export interface MeetingSummaryView {
  id: string;
  /** Empty until named; the window shows the date instead. */
  title: string;
  startedAt: number;
  endedAt: number | null;
  language: string | null;
  /** Markdown in the fixed template; null for a meeting nobody spoke in. */
  summary: string | null;
  /** The others, when they were told apart. */
  speakers?: MeetingSpeaker[];
  state: MeetingState;
  /** Already in words, for a failed meeting. */
  error?: string;
}

export interface MeetingView extends MeetingSummaryView {
  lines: MeetingLine[];
}

export interface MeetingStatusView {
  recording: {
    id: string;
    startedAt: number;
    lines: MeetingLine[];
    pending: number;
    /** When the current pause began; null while recording. */
    pausedAt: number | null;
    /** Milliseconds spent in pauses that have ended. */
    pausedMs: number;
  } | null;
  /** Why the Record button cannot record, in words; null when it can. */
  blocked: string | null;
}

export interface MicrophoneView {
  id: string;
  name: string;
  default: boolean;
}

/** Light or dark: the Mac's choice unless the user makes one. */
export type Appearance = "system" | "light" | "dark";

/** Why an update could not be had: no answer, an answer we could not use, a failed download, or a foreign signature. */
export type UpdateError = "network" | "feed" | "download" | "signature";

export interface UpdateStatus {
  /** "current": a manual check found nothing newer. */
  phase: "idle" | "current" | "available" | "downloading" | "ready" | "failed";
  offer: { version: string; notes: string[]; sizeMb: number | null } | null;
  error: UpdateError | null;
  checkedAt: number | null;
  /** Vunemi runs from Applications, where it can replace itself. */
  installable: boolean;
  /** Nothing is running that a restart would cut short. */
  idle: boolean;
  /** Where a new version is downloaded by hand, on systems where Vunemi does not update itself. */
  downloadPage?: string;
}

export type PreferenceTask = "chat" | "files" | "office" | "research" | "general" | "mixed";
export interface PreferenceRow {
  task: PreferenceTask;
  target: import("@vunemi/agent-core").FeedbackTarget;
  primary: string;
  workers: string[];
  up: number;
  down: number;
}

/** Exposed on `window.vunemi` by the preload script. */
export interface VunemiApi {
  resetPreference(target: "answer"|"work"): Promise<PreferenceRow[]>;
  preferenceMemory(): Promise<PreferenceRow[]>;
  nativeRecipeTargets():Promise<NativeRecipeTargetView[]>;
  beginNativeRecipeSetup(input:NativeRecipeSetupInput):Promise<NativeRecipeReadOffer|NativeRecipeOffsetChoice>;
  prepareNativeRecipe(req:PrepareNativeRecipeRequest):Promise<NativeRecipeOffer>;
  approveNativeRecipe(req:ApproveNativeRecipeRequest):Promise<NativeRecipesSnapshot>;
  cancelNativeRecipeSetup(owner:SetupOwner):Promise<void>;
  listNativeRecipes():Promise<NativeRecipesSnapshot>;
  revokeNativeRecipe(req:RevokeNativeRecipeRequest):Promise<NativeRecipesSnapshot>;
  onNativeRecipesChanged(listener:(snapshot:NativeRecipesSnapshot)=>void):()=>void;
  listProviders(): Promise<ProviderStatus[]>;
  getCoordinatorStatus(): Promise<CoordinatorStatus>;
  getModelSettings(): Promise<LocalModelSettings>;
  setModelSettings(settings: LocalModelSettings): Promise<LocalModelSettings>;
  checkModel(spec: string): Promise<ModelCheckResult>;
  /**
   * Send a message. It starts at once if the agent is idle and waits its turn
   * if it isn't, so the composer never has to be disabled.
   */
  startRun(req: StartRunRequest): Promise<void>;
  /** The open panel, for attaching files. Empty when cancelled. */
  pickFiles(): Promise<string[]>;
  /** The path of a file dropped on the window. */
  pathForFile(file: File): string;
  /** Stop what the agent is doing and take this message next. */
  steerRun(req: StartRunRequest): Promise<void>;
  /** Take a waiting message back out of the queue. */
  dropQueued(id: string): Promise<void>;
  /** A waiting message that can't wait: stop the current task and do this now. */
  interruptQueued(id: string): Promise<void>;
  listQueued(): Promise<QueuedMessage[]>;
  onQueue(listener: (queue: QueuedMessage[]) => void): () => void;
  stopRun(): Promise<void>;
  /** Hold the run at its next safe point, so the user can look or take over the page. */
  pauseRun(): Promise<void>;
  resumeRun(): Promise<void>;
  resolveApproval(callId: string, decision: ApprovalDecision, owner:ResolutionOwner): Promise<boolean>;
  endApproveAll(runId:string):Promise<boolean>;
  resolveTaskApproval(request:ScopedApprovalRequest):Promise<void>;
  listTaskPermissions(request:{sessionId:string;runId:string|null}):Promise<TaskPermissionsSnapshot>;
  revokeTaskPermission(request:TaskPermissionRevokeRequest):Promise<TaskPermissionsSnapshot>;
  onTaskPermissionsChanged(listener:(snapshot:TaskPermissionsSnapshot)=>void):()=>void;
  resolveChoice(runId: string, callId: string, answer: ChoiceAnswer, owner:ResolutionOwner): Promise<boolean>;
  /** Opens a card's observed public source in Vunemi's browser pane. */
  openChoiceSource(url: string): Promise<void>;
  /** The user accepted, edited or cancelled the intent preview. */
  resolvePlan(decision: PlanDecision, owner:ResolutionOwner): Promise<boolean>;
  /** The user finished (or gave up on) a step the agent handed to them. */
  resolveHandoff(callId: string, outcome: HandoffOutcome, owner:ResolutionOwner): Promise<boolean>;
  /** Forgets the current conversation and starts a fresh one. */
  resetSession(): Promise<SessionList>;
  /** The chosen model's window and the conversation's size in it. */
  getContext(model: string): Promise<ContextInfo>;
  /** Condenses the earlier part of the conversation now; `runId` is the run the row goes under. */
  compactNow(model: string, runId: string): Promise<void>;
  listSessions(): Promise<SessionList>;
  previewChatImport(): Promise<ChatImportPreview | null>;
  getPrivateMemory(): Promise<PrivateMemorySnapshot>;
  savePrivateProfile(revision: number, owner: string, summary: string): Promise<PrivateMemorySnapshot>;
  choosePrivateMemoryFolder(): Promise<{ token: string; name: string; count: number } | null>;
  previewPrivateMemory(owner: string, model: string, summary: string, folderToken?: string): Promise<PrivateMemoryPreview | null>;
  commitPrivateMemory(token: string, ids: string[], summary: string): Promise<{ snapshot: PrivateMemorySnapshot; imported: number; skipped: number }>;
  cancelPrivateMemory(token: string): Promise<void>;
  getPrivateMemoryDocument(id: string): Promise<PrivateMemoryDocument>;
  updatePrivateMemoryDocument(revision: number, id: string, text: string): Promise<PrivateMemorySnapshot>;
  commitChatImport(token: string, ids: string[]): Promise<ChatImportResult>;
  cancelChatImport(token: string): Promise<void>;
  /** What "@" can bring into a message: earlier conversations and meetings, newest first. */
  listMentions(): Promise<MentionItem[]>;
  /** A fresh conversation, in a project if one is given; the current one stays in the list. */
  newSession(projectId?: string): Promise<SessionList>;
  /** The user picks a folder for a new project; null when they cancel. Starts a conversation in it. */
  addProject(): Promise<SessionList | null>;
  /** Forgets a project; its folder and conversations stay. */
  removeProject(id: string): Promise<SessionList>;
  /** Shows the project's folder in Finder. */
  revealProject(id: string): Promise<void>;
  /** Continues a kept conversation; its events rebuild the timeline. */
  openSession(id: string): Promise<SessionList & { events: AgentEvent[] }>;
  listAttention():Promise<AttentionSnapshot>;
  /** Takes tasks off the Needs attention list only; the tasks themselves are unchanged. */
  dismissAttention(items:readonly Pick<AttentionItem,'sessionId'|'taskId'|'updatedAt'>[]):Promise<AttentionSnapshot>;
  openAttentionTask(target:AttentionTarget):Promise<{sessions:SessionList;target:AttentionTarget;events?:AgentEvent[]}>;
  deleteSession(id: string): Promise<SessionList>;
  rateRun(sessionId: string, runId: string, target: import("@vunemi/agent-core").FeedbackTarget, vote: import("@vunemi/agent-core").Vote): Promise<void>;
  renameSession(id: string, title: string): Promise<SessionList>;
  /** Picks up the current conversation's cut-short task; every step beyond reading asks. */
  resumeInterrupted(model: string, sessionId: string): Promise<void>;
  /** Lets the cut-short task go; the conversation stays. */
  dismissInterrupted(sessionId: string): Promise<SessionList>;
  onSessions(listener: (list: SessionList) => void): () => void;
  listMemory(): Promise<MemoryNoteView[]>;
  updateMemory(id: string, text: string): Promise<MemoryNoteView[]>;
  deleteMemory(id: string): Promise<MemoryNoteView[]>;
  forgetMemory(): Promise<MemoryNoteView[]>;
  /** The personality file: how the user wants Vunemi to write to them, and how long it may be. */
  getSoul(): Promise<{ text: string; max: number }>;
  /** Saves it and returns it as kept; an empty text removes it. Only the window calls this. */
  setSoul(text: string): Promise<string>;
  listWorkNotes(scope: { projectId?: string; conversationId?: string }): Promise<WorkNoteView[]>;
  deleteWorkNote(id: string, scope: { projectId?: string; conversationId?: string }): Promise<WorkNoteView[]>;
  /** What the local models hold now (models/manager.ts); measured on each call. */
  modelsMemory(): Promise<ModelsMemoryView>;
  /** The user's answer to a note proposed under a reply; `text` when they edited it. */
  resolveMemory(runId: string, proposalId: string, decision: "saved" | "skipped", text?: string): Promise<void>;
  /** The user's answer to "Shall I keep this conversation in …?" */
  /** `name`: for "kept", the name the user typed for the temporary topic. */
  resolveTopic(runId: string, decision: "linked" | "skipped" | "kept" | "deleted", name?: string): Promise<void>;
  /** Puts the open conversation in a topic, by name, or takes it out (null). */
  setTopic(name: string | null): Promise<SessionList>;
  /** The Memory page (main/topics/page.ts). */
  topicsTree(): Promise<TopicTreeView>;
  topicsNote(topic: string, title: string): Promise<TopicNoteView | null>;
  topicsSource(topic: string, name: string): Promise<TopicSourceView | null>;
  topicsSearch(query: string, topic: string | null): Promise<TopicSearchView>;
  /** The user's own note, new or edited; `was` is the title and stamp it had when opened. */
  topicsSaveNote(topic: string, note: { title: string; text: string }, was: { title: string; stamp: number } | null): Promise<TopicNoteView>;
  topicsDeleteNote(topic: string, title: string): Promise<void>;
  topicsDeleteSource(topic: string, name: string): Promise<void>;
  topicsCreate(name: string, about: string): Promise<void>;
  topicsSetAbout(topic: string, about: string): Promise<void>;
  /** Asks for files or folders: files are added as sources, folders linked; null when the user cancels. */
  topicsAddSources(topic: string): Promise<TopicAddedView | null>;
  topicsUnlink(topic: string, folder: string): Promise<void>;
  /** Search by meaning on or off for one subfolder of a linked folder. */
  topicsSetMeaning(topic: string, folder: string, subfolder: string, on: boolean): Promise<void>;
  /** Moves the sources that copy files of a linked folder to the Trash; how many. */
  topicsRemoveCopies(topic: string): Promise<number>;
  topicsFile(topic: string, name: string): Promise<TopicFileView | null>;
  topicsRevealFile(topic: string, name: string): Promise<void>;
  /** Shows the topic, or one of its notes or sources, in Finder. */
  topicsReveal(topic: string, item: { kind: "note" | "source"; name: string } | null): Promise<void>;
  topicsRevealOriginal(topic: string, name: string): Promise<void>;
  /** The topic's folder to the Trash; its conversations leave it. */
  topicsDelete(topic: string): Promise<void>;
  /** A temporary topic becomes the user's (topics/page.ts keepTopic). */
  topicsKeep(topic: string): Promise<void>;
  onTopicsChanged(listener: () => void): () => void;
  memorySearch(): Promise<MemorySearchStatus>;
  memorySearchDownload(): Promise<MemorySearchStatus>;
  memorySearchCancel(): Promise<void>;
  onMemorySearch(listener: (status: MemorySearchStatus) => void): () => void;
  /** Newest first; with a query, only the meetings whose title, summary or words match. */
  meetingsList(query?: string): Promise<MeetingSummaryView[]>;
  meetingsGet(id: string): Promise<MeetingView | null>;
  meetingsStatus(): Promise<MeetingStatusView>;
  /** Only ever from the user's button. */
  meetingsStart(microphone?: string): Promise<MeetingStatusView>;
  /** A break in the meeting: the microphone and the Mac's sound are let go of until resumed. */
  meetingsPause(): Promise<void>;
  meetingsResume(): Promise<void>;
  /** Stops recording; `model` writes the summary. Resolves when the meeting is finished. */
  meetingsStop(model: string | null): Promise<void>;
  meetingsRetry(id: string, model: string | null): Promise<void>;
  /** Finishes meetings Vunemi quit during; the window calls it once it knows the model. */
  meetingsRecover(model: string | null): Promise<void>;
  meetingsRename(id: string, title: string): Promise<MeetingSummaryView[]>;
  /** To the Trash. */
  meetingsDelete(id: string): Promise<MeetingSummaryView[]>;
  meetingsExport(id: string): Promise<boolean>;
  meetingsLevels(): Promise<{ me: number; others: number }>;
  meetingsDevices(): Promise<MicrophoneView[]>;
  /** Corrections to who said what; each gives the meeting back as it now is. */
  meetingsNameSpeaker(id: string, speaker: number, name: string): Promise<MeetingView | null>;
  meetingsMergeSpeakers(id: string, from: number, into: number): Promise<MeetingView | null>;
  meetingsMoveLine(id: string, start: number, speaker: number): Promise<MeetingView | null>;
  addons(): Promise<AddonView[]>;
  installAddon(id: AddonId): Promise<AddonView[]>;
  cancelAddon(id: AddonId): Promise<void>;
  removeAddon(id: AddonId): Promise<AddonView[]>;
  onAddons(listener: (list: AddonView[]) => void): () => void;
  meetingSpeakers(): Promise<SpeakersView>;
  setMeetingSpeakers(on: boolean): Promise<SpeakersView>;
  downloadMeetingSpeakers(): Promise<SpeakersView>;
  cancelMeetingSpeakers(): Promise<void>;
  onMeetingSpeakers(listener: (view: SpeakersView) => void): () => void;
  /** Null where this build has no program for it. */
  meetingsShared(): Promise<MeetingsSharedView | null>;
  setMeetingsShared(on: boolean): Promise<MeetingsSharedView | null>;
  onMeetings(listener: (status: MeetingStatusView) => void): () => void;
  onMeetingLine(listener: (id: string, line: MeetingLine) => void): () => void;
  forgetEverything(): Promise<void>;
  /** This copy's version, shown so the user knows which one runs. */
  appVersion(): Promise<string>;
  copyAnswer(text: string): Promise<void>;
  reportProblem(): Promise<void>;
  updatesStatus(): Promise<UpdateStatus>;
  checkUpdates(): Promise<UpdateStatus>;
  downloadUpdate(): Promise<UpdateStatus>;
  installUpdate(): Promise<UpdateStatus>;
  getUpdatesAuto(): Promise<boolean>;
  setUpdatesAuto(on: boolean): Promise<boolean>;
  onUpdates(listener: (status: UpdateStatus) => void): () => void;
  /** Opens the download page in the browser, where the app doesn't update itself. */
  openDownloadPage(): Promise<void>;
  /** Which system this is and what it offers, so the window can say what is not available here. */
  platformInfo(): Promise<PlatformInfo>;
  getAppearance(): Promise<Appearance>;
  setAppearance(appearance: Appearance): Promise<Appearance>;
  /** The language Vunemi speaks; main keeps it, the window follows. */
  searchLocation(): Promise<SearchLocation>;
  setSearchLocation(profile: SearchLocation): Promise<SearchLocation>;
  getLanguage(): Promise<Locale>;
  setLanguage(locale: Locale): Promise<Locale>;
  onLanguage(listener: (locale: Locale) => void): () => void;
  /**
   * The optional app lock. `enabled` is the setting; `locked` is whether the
   * window may be used right now. Unlocking and switching the setting both
   * show macOS's own Touch ID / password dialog.
   */
  getLock(): Promise<LockState>;
  unlock(): Promise<LockAttempt>;
  setAppLock(on: boolean): Promise<LockAttempt>;
  /**
   * Private-network sites the browser may open, added only here by the
   * user. Adding says why a host was refused rather than throwing.
   */
  getTrustedSites(): Promise<string[]>;
  addTrustedSite(raw: string): Promise<TrustedSiteResult>;
  removeTrustedSite(host: string): Promise<string[]>;
  onLock(listener: (state: LockState) => void): () => void;
  getPolicy(): Promise<PermissionSettings>;
  setPolicy(settings: PermissionSettings): Promise<PermissionSettings>;
  onEvent(listener: (event: AgentEvent) => void): () => void;

  /** Everything Vunemi can reach, and whether the user has it switched on. */
  listConnections(): Promise<ConnectorView[]>;
  /** Ids of the connections switched on. Cheap: asks nothing of them, unlike listConnections. */
  connectionsOn(): Promise<string[]>;
  setConnection(id: string, on: boolean): Promise<ConnectorView[]>;
  /** Switches one part of a connection — reading without writing, say. */
  setConnectionPart(id: string, partId: string, on: boolean): Promise<ConnectorView[]>;
  /** Runs that connection's own permission prompt or sign-in. */
  connectConnection(id: string): Promise<ConnectorView[]>;
  /** Opens System Settings at the Privacy & Security pane that grants it. */
  openPrivacySettings(pane: PrivacyPane): Promise<void>;
  disconnectConnection(id: string): Promise<ConnectorView[]>;
  /** Adds an account to a connection that holds several, e.g. a second mailbox. */
  addAccount(id: string, provider: string, input?: MailAccountInput | { account: string }): Promise<ConnectorView[]>;
  removeAccount(id: string, accountId: string): Promise<ConnectorView[]>;
  /** The accounts the Mac's Mail app has enabled, and whether each is connected already. */
  mailAppAccounts(): Promise<MailAppAccount[]>;
  listOutbox(): Promise<{ pending: Pending[]; uncertain: UncertainSend[]; events: OutboxEvent[] }>;
  cancelOutbox(id: string): Promise<boolean>;
  dismissOutbox(id: string): Promise<boolean>;
  onOutbox(listener: (event: OutboxEvent) => void): () => void;
  /**
   * Adds an MCP server the user configured. Only ever called from the
   * connections screen: there is deliberately no tool for this.
   */
  addMcpServer(server: NewMcpServer): Promise<{ ok: true; rows: ConnectorView[] } | { ok: false; error: string }>;
  removeConnection(id: string): Promise<ConnectorView[]>;

  listActivity(): Promise<ActivityEntry[]>;
  undoActivity(id: string): Promise<void>;
  onActivity(listener: (entries: ActivityEntry[]) => void): () => void;

  listAutomations(): Promise<AutomationView[]>;
  setAutomationEnabled(id: string, enabled: boolean): Promise<AutomationView[]>;
  /** Adds one of Vunemi's suggested tasks; the user pressed its button. */
  addSuggestedAutomation(id: "awaiting-reply" | "morning-brief"): Promise<AutomationView[]>;
  deleteAutomation(id: string): Promise<AutomationView[]>;
  /** False when it can't start now (a task is running, Vunemi is locked, no model yet). */
  runAutomation(id: string): Promise<boolean>;
  /** Takes back one app or file a task was allowed at set-up. */
  revokeAutomation(id: string, what: { bundleId?: string; file?: string }): Promise<AutomationView[]>;
  automationLibrary(): Promise<AutomationLibraryView>;
  /** Sets up one of the library's tasks, at the time and on the weekdays the user chose. */
  installRecipe(id: string, when?: { time?: string; days?: number[] }): Promise<AutomationView[]>;
  /** Builds one of the library's shortcuts and opens it in Shortcuts, which asks the user whether to add it. Answers when they have, or after a few minutes. */
  installShortcut(id: string): Promise<ShortcutInstallView>;
  /** Puts back the task deleted last from the list, if there is one. */
  undoDeleteAutomation(): Promise<AutomationView[]>;
  /** The summary of a task the model asks to set up, from the call's arguments; null while the library is off. */
  summarizeAutomation(args: unknown): Promise<SetupView | null>;
  /** The time and days chosen on that summary; the setup about to be approved is saved with them. */
  adjustAutomation(args: unknown, when: { time?: string; days?: number[] },callId:string,owner:ResolutionOwner): Promise<boolean>;
  onAutomations(listener: (rows: AutomationView[]) => void): () => void;

  listWatches(): Promise<WatchView[]>;
  /** Pause or go on; a check of it that is running ends. */
  setWatchEnabled(id: string, enabled: boolean): Promise<WatchView[]>;
  /** How often: hourly or daily, as automations have; never once. */
  setWatchEvery(id: string, schedule: WatchView["schedule"]): Promise<WatchView[]>;
  deleteWatch(id: string): Promise<WatchView[]>;
  /** Puts back the watch deleted last from the list, if there is one. */
  undoDeleteWatch(): Promise<WatchView[]>;
  /** False when it can't be checked now (another check runs, Vunemi is locked or offline, its connection is off). */
  runWatch(id: string): Promise<boolean>;
  /** The candidate at this address, the one shown; false when it is no longer the one waiting. */
  acceptWatchCandidate(id: string, url: string): Promise<WatchView[] | false>;
  refuseWatchCandidate(id: string, url: string): Promise<WatchView[] | false>;
  /** Takes back the latest move to another seller; false when it can no longer be. */
  undoWatchSwitch(id: string): Promise<WatchView[] | false>;
  onWatches(listener: (rows: WatchView[]) => void): () => void;
  /** A watch's notification was clicked: show it. */
  onWatchOpen(listener: (id: string) => void): () => void;
  /** A watch a notification asked to open before this page could hear it; null when none. Asked once, on mount. */
  takeWatchOpen(): Promise<string | null>;
  /** The battery's level, 0 to 1, from navigator.getBattery(); null when unknown. Model calls wait below 20% on battery. */
  sendBattery(level: number | null): void;

  listArtefacts(): Promise<ArtefactView[]>;
  openArtefact(id: string): Promise<void>;
  /** A page Vunemi made, beside the chat, cut off from the internet. Returns the file's name. */
  previewArtefact(id: string): Promise<string>;
  previewBounds(bounds: PaneBounds | null): void;
  previewClose(): void;
  revealArtefact(id: string): Promise<void>;
  /** Opens a shortcut in the Shortcuts app, so the user can see its steps before approving a run. */
  showShortcut(name: string): Promise<void>;
  undoArtefact(id: string): Promise<void>;
  onArtefacts(listener: (rows: ArtefactView[]) => void): () => void;

  /** Names and notes only — a secret's value never crosses this boundary. */
  vaultStatus(): Promise<VaultStatus>;
  vaultUnlock(): Promise<VaultStatus>;
  vaultSet(name: string, value: string, note?: string): Promise<VaultStatus>;
  vaultDelete(name: string): Promise<VaultStatus>;

  /** A picture a tool attached, as a data URL. Only from Vunemi's own folder. */
  readImage(path: string): Promise<string>;
  /** Microphone and speech. Audio never leaves this Mac. */
  voiceStatus(prepare?: boolean): Promise<VoiceStatus>;
  /** Downloads the speech model; resolves when it is ready to use. */
  voiceDownload(): Promise<VoiceStatus>;
  voiceDownloadCancel(): Promise<void>;
  /** Progress of the speech model download, and its end. */
  onVoiceStatus(listener: (status: VoiceStatus) => void): () => void;
  /** Asks macOS for the microphone, once, on a click the user made. */
  requestMic(prepareCommand?: boolean): Promise<boolean>;
  /** 16 kHz mono WAV bytes in, transcript out. */
  transcribe(wav: ArrayBuffer, finalCommand?: boolean | "preview"): Promise<string>;
  launchSpokenApp(transcript:string):Promise<string|{submit:true}|null>;
  /** A sentence as a WAV for the window to play; empty if the talking was stopped first. */
  synthesize(text: string): Promise<ArrayBuffer>;
  /** Sentences asked for and not yet made are dropped. */
  stopSpeaking(): Promise<void>;

  onBrowserShortcut(listener: (shortcut: BrowserShortcut) => void): () => void;
  browserLibrary(query?: string): Promise<BrowserLibraryView>;
  browserAction(action: BrowserAction): Promise<void>;
  onBrowserLibrary(listener: (view: BrowserLibraryView) => void): () => void;
  getBrowserDownloads(): Promise<BrowserDownload[]>;
  onBrowserDownloads(listener: (downloads: BrowserDownload[]) => void): () => void;
  onBrowserSelection(listener: (selection: BrowserSelectionDraft) => void): () => void;
  getEmbedded(): Promise<EmbeddedState>;
  embeddedOpen(url: string): Promise<void>;
  /** A travel card's offer, in the pane; Google's cookie question there is declined. */
  travelOpen(url: string): Promise<void>;
  embeddedNavigate(id: string, url: string): Promise<void>;
  embeddedHistory(id: string, action: "back" | "forward" | "reload" | "stop"): Promise<void>;
  embeddedActivate(id: string): Promise<void>;
  embeddedClose(id: string): Promise<void>;
  /** Opens the tab's page in the user's own browser, for a passkey. */
  embeddedOpenOutside(id: string): Promise<void>;
  embeddedDismissPasskey(id: string): Promise<void>;
  /** Opens the tab's page in Chrome (Edge, …) with Vunemi's own profile, to sign in there. */
  embeddedSignIn(id: string): Promise<void>;
  /** The sign-in in Chrome is done: its cookies come into the pane and the tab reloads. */
  embeddedSignInDone(): Promise<void>;
  embeddedSignInCancel(): Promise<void>;
  /** Where to draw the page; null hides it (pane closed). */
  embeddedBounds(bounds: PaneBounds | null): void;
  /** Synchronous, host-renderer-only native layout fence. */
  embeddedLayoutBegin(cause?: NativeLayoutCause): number;
  embeddedLayoutDrag(active: boolean): void;
  embeddedLayoutCommit(epoch: number, bounds: PaneBounds | null): boolean;
  onEmbeddedLayoutInvalidated(fn: () => void): () => void;
  onEmbeddedState(listener: (state: EmbeddedState) => void): () => void;

  /** The built-in engine: what it offers, what is downloaded, what runs. */
  getEngine(): Promise<EngineView>;
  onEngine(listener: (view: EngineView) => void): () => void;
  engineSearch(text: string): Promise<SearchHitView[]>;
  /** Asks Hugging Face at most once a day; empty when it cannot be reached. */
  enginePopular(): Promise<PopularView[]>;
  engineInspect(repo: string): Promise<InspectView>;
  /** Resolves when the download (and its tool test) is over: the new spec, or null if cancelled. */
  engineDownload(req: DownloadRequest): Promise<string | null>;
  engineCancel(): Promise<void>;
  engineRemove(id: string): Promise<void>;
  /** Whether this run was started with remote debugging open (a local test build). */
  debugPortOpen(): Promise<boolean>;
  /** Asks for a GGUF file on this Mac and adds it; null when the user cancelled. */
  engineAddLocal(): Promise<string | null>;
  /** Loads a `vunemi:` model in the background; other specs are ignored. */
  engineWarm(spec: string): Promise<void>;
  engineSetContext(id: string, context: number): Promise<void>;
  engineTune(id: string): Promise<void>;
  engineTuneCancel(): Promise<void>;
}

export const CH = {
  listProviders: "providers:list",
  coordinatorStatus: "coordinator:status",
  modelSettingsGet: "providers:settings-get",
  modelSettingsSet: "providers:settings-set",
  modelCheck: "providers:check",
  nativeRecipeTargets:'native-recipes:targets',
  beginNativeRecipeSetup:'native-recipes:begin',
  prepareNativeRecipe:'native-recipes:prepare',
  approveNativeRecipe:'native-recipes:approve',
  cancelNativeRecipeSetup:'native-recipes:cancel',
  listNativeRecipes:'native-recipes:list',
  revokeNativeRecipe:'native-recipes:revoke',
  nativeRecipesChanged:'native-recipes:changed',
  startRun: "run:start",
  pickFiles: "files:pick",
  steerRun: "run:steer",
  dropQueued: "run:drop-queued",
  interruptQueued: "run:interrupt-queued",
  listQueued: "run:list-queued",
  queueChanged: "run:queue-changed",
  stopRun: "run:stop",
  pauseRun: "run:pause",
  resumeRun: "run:resume",
  resolveApproval: "approval:resolve",
  endApproveAll: "approval:end-all",
  resolveTaskApproval: "task-permissions:approve",
  listTaskPermissions: "task-permissions:list",
  revokeTaskPermission: "task-permissions:revoke",
  taskPermissionsChanged: "task-permissions:changed",
  resolveChoice: "choice:resolve",
  openChoiceSource: "choice:open-source",
  resolveHandoff: "handoff:resolve",
  resolvePlan: "plan:resolve",
  resetSession: "session:reset",
  contextGet: "context:get",
  contextCompact: "context:compact",
  sessionsList: "sessions:list",
  chatImportPreview: "chat-import:preview",
  privateMemoryGet: "private-memory:get",
  privateMemorySaveProfile: "private-memory:profile",
  privateMemoryFolder: "private-memory:folder",
  privateMemoryPreview: "private-memory:preview",
  privateMemoryCommit: "private-memory:commit",
  privateMemoryCancel: "private-memory:cancel",
  privateMemoryDocument: "private-memory:document",
  privateMemoryUpdateDocument: "private-memory:update-document",
  chatImportCommit: "chat-import:commit",
  chatImportCancel: "chat-import:cancel",
  mentionsList: "mentions:list",
  sessionsNew: "sessions:new",
  projectsAdd: "projects:add",
  projectsRemove: "projects:remove",
  projectsReveal: "projects:reveal",
  sessionsOpen: "sessions:open",
  attentionList:"attention:list",
  attentionOpen:"attention:open",
  attentionDismiss:"attention:dismiss",
  sessionsDelete: "sessions:delete",
  resetPreference: "sessions:reset-preference",
  sessionsPreferences: "sessions:preferences",
  sessionsRateRun: "sessions:rate-run",
  sessionsRename: "sessions:rename",
  sessionsChanged: "sessions:changed",
  memoryList: "memory:list",
  memoryUpdate: "memory:update",
  memoryDelete: "memory:delete",
  memoryForget: "memory:forget",
  workNotesList: "workNotes:list",
  workNotesDelete: "workNotes:delete",
  modelsMemory: "models:memory",
  memoryResolve: "memory:resolve",
  topicsResolve: "topics:resolve",
  topicsSet: "topics:set",
  topicsTree: "topics:tree",
  topicsNote: "topics:note",
  topicsSource: "topics:source",
  topicsSearch: "topics:search",
  topicsSaveNote: "topics:save-note",
  topicsDeleteNote: "topics:delete-note",
  topicsDeleteSource: "topics:delete-source",
  topicsCreate: "topics:create",
  topicsSetAbout: "topics:set-about",
  topicsAddSources: "topics:add-sources",
  topicsUnlink: "topics:unlink",
  topicsSetMeaning: "topics:set-meaning",
  topicsRemoveCopies: "topics:remove-copies",
  topicsFile: "topics:file",
  topicsRevealFile: "topics:reveal-file",
  topicsReveal: "topics:reveal",
  topicsRevealOriginal: "topics:reveal-original",
  topicsDelete: "topics:delete",
  topicsKeep: "topics:keep",
  topicsChanged: "topics:changed",
  memorySearch: "memory:search",
  memorySearchDownload: "memory:search-download",
  memorySearchCancel: "memory:search-cancel",
  memorySearchChanged: "memory:search-changed",
  meetingsList: "meetings:list",
  meetingsGet: "meetings:get",
  meetingsStatus: "meetings:status",
  meetingsStart: "meetings:start",
  meetingsStop: "meetings:stop",
  meetingsPause: "meetings:pause",
  meetingsResume: "meetings:resume",
  meetingsRetry: "meetings:retry",
  meetingsRecover: "meetings:recover",
  meetingsRename: "meetings:rename",
  meetingsDelete: "meetings:delete",
  meetingsExport: "meetings:export",
  meetingsLevels: "meetings:levels",
  meetingsDevices: "meetings:devices",
  meetingsNameSpeaker: "meetings:name-speaker",
  meetingsMergeSpeakers: "meetings:merge-speakers",
  meetingsMoveLine: "meetings:move-line",
  addons: "addons:list",
  addonsInstall: "addons:install",
  addonsCancel: "addons:cancel",
  addonsRemove: "addons:remove",
  addonsChanged: "addons:changed",
  meetingSpeakers: "meetings:speakers",
  meetingSpeakersSet: "meetings:speakers-set",
  meetingSpeakersDownload: "meetings:speakers-download",
  meetingSpeakersCancel: "meetings:speakers-cancel",
  meetingSpeakersChanged: "meetings:speakers-changed",
  meetingsShared: "meetings:shared",
  meetingsSharedSet: "meetings:shared-set",
  meetingsChanged: "meetings:changed",
  meetingsLine: "meetings:line",
  forgetEverything: "data:forget-everything",
  appVersion: "app:version",
  copyAnswer: "app:copy-answer",
  reportProblem: "app:report-problem",
  updatesStatus: "updates:status",
  updatesCheck: "updates:check",
  updatesDownload: "updates:download",
  updatesInstall: "updates:install",
  updatesAutoGet: "updates:auto-get",
  updatesAutoSet: "updates:auto-set",
  updatesChanged: "updates:changed",
  updatesOpenDownloadPage: "updates:open-download-page",
  platformInfo: "app:platform",
  appearanceGet: "appearance:get",
  appearanceSet: "appearance:set",
  searchLocationGet: "search-location:get",
  searchLocationSet: "search-location:set",
  languageGet: "language:get",
  languageSet: "language:set",
  languageChanged: "language:changed",
  lockGet: "lock:get",
  lockUnlock: "lock:unlock",
  lockSet: "lock:set",
  lockChanged: "lock:changed",
  trustedSitesGet: "trusted-sites:get",
  trustedSitesAdd: "trusted-sites:add",
  trustedSitesRemove: "trusted-sites:remove",
  policyGet: "policy:get",
  policySet: "policy:set",
  event: "agent:event",
  connectionsList: "connections:list",
  connectionsOn: "connections:on",
  connectionsSet: "connections:set",
  connectionsSetPart: "connections:set-part",
  connectionsConnect: "connections:connect",
  connectionsPrivacy: "connections:privacy",
  connectionsDisconnect: "connections:disconnect",
  connectionsAddAccount: "connections:add-account",
  connectionsRemoveAccount: "connections:remove-account",
  mailAppAccounts: "connections:mail-app-accounts",
  outboxList: "outbox:list",
  outboxCancel: "outbox:cancel",
  outboxDismiss: "outbox:dismiss",
  outboxChanged: "outbox:changed",
  connectionsAddMcp: "connections:add-mcp",
  connectionsRemove: "connections:remove",
  activityList: "activity:list",
  activityUndo: "activity:undo",
  activityChanged: "activity:changed",
  artefactsList: "artefacts:list",
  artefactsOpen: "artefacts:open",
  artefactsPreview: "artefacts:preview",
  previewBounds: "preview:bounds",
  previewClose: "preview:close",
  artefactsReveal: "artefacts:reveal",
  shortcutShow: "shortcuts:show",
  sessionsResume: "sessions:resume",
  sessionsDismiss: "sessions:dismiss",
  artefactsUndo: "artefacts:undo",
  artefactsChanged: "artefacts:changed",
  soulGet: "soul:get",
  soulSet: "soul:set",
  automationsList: "automations:list",
  automationsSet: "automations:set",
  automationsSuggest: "automations:suggest",
  automationsDelete: "automations:delete",
  automationsRun: "automations:run",
  automationsRevoke: "automations:revoke",
  automationsLibrary: "automations:library",
  automationsInstall: "automations:install",
  automationsShortcut: "automations:shortcut",
  automationsUndoDelete: "automations:undo-delete",
  automationsSummarize: "automations:summarize",
  automationsAdjust: "automations:adjust",
  automationsChanged: "automations:changed",
  watchesList: "watches:list",
  watchesSet: "watches:set",
  watchesDelete: "watches:delete",
  watchesUndoDelete: "watches:undo-delete",
  watchesRun: "watches:run",
  watchesAccept: "watches:accept",
  watchesRefuse: "watches:refuse",
  watchesUndoSwitch: "watches:undo-switch",
  watchesEvery: "watches:every",
  watchesChanged: "watches:changed",
  watchesOpen: "watches:open",
  watchesTakeOpen: "watches:take-open",
  watchesBattery: "watches:battery",
  readImage: "artifact:image",
  voiceStatus: "voice:status",
  voiceDownload: "voice:download",
  voiceDownloadCancel: "voice:download-cancel",
  voiceChanged: "voice:changed",
  requestMic: "voice:request-mic",
  transcribe: "voice:transcribe",
  launchSpokenApp: "voice:launch-app",
  synthesize: "voice:synthesize",
  stopSpeaking: "voice:stop-speaking",
  vaultStatus: "vault:status",
  vaultUnlock: "vault:unlock",
  vaultSet: "vault:set",
  vaultDelete: "vault:delete",
  browserShortcut: "browser:shortcut",
  browserLibrary: "browser:library",
  browserAction: "browser:action",
  browserLibraryChanged: "browser:library-changed",
  browserDownloads: "browser:downloads",
  browserDownloadsChanged: "browser:downloads-changed",
  browserSelection: "browser:selection",
  embeddedGet: "embedded:get",
  embeddedOpen: "embedded:open",
  travelOpen: "travel:open",
  embeddedNavigate: "embedded:navigate",
  embeddedHistory: "embedded:history",
  embeddedActivate: "embedded:activate",
  embeddedClose: "embedded:close",
  embeddedOpenOutside: "embedded:open-outside",
  embeddedDismissPasskey: "embedded:dismiss-passkey",
  embeddedSignIn: "embedded:sign-in",
  embeddedSignInDone: "embedded:sign-in-done",
  embeddedSignInCancel: "embedded:sign-in-cancel",
  embeddedBounds: "embedded:bounds",
  embeddedLayoutBegin: "embedded:layout-begin",
  embeddedLayoutDrag: "embedded:layout-drag",
  embeddedLayoutCommit: "embedded:layout-commit",
  embeddedLayoutInvalidated: "embedded:layout-invalidated",
  embeddedState: "embedded:state",
  engineGet: "engine:get",
  engineChanged: "engine:changed",
  engineSearch: "engine:search",
  engineInspect: "engine:inspect",
  engineDownload: "engine:download",
  engineCancel: "engine:cancel",
  engineRemove: "engine:remove",
  debugPortOpen: "app:debug-port-open",
  engineAddLocal: "engine:add-local",
  engineWarm: "engine:warm",
  engineSetContext: "engine:set-context",
  engineTune: "engine:tune",
  engineTuneCancel: "engine:tune-cancel",
  enginePopular: "engine:popular",
} as const;
