/**
 * Tool definitions. Every tool declares an action class at registration time;
 * the approval policy (and later the Sentinel) decides on classes, never on
 * tool names, so a new tool can't slip past the gate by being unfamiliar.
 */

/**
 * `app` is the name the card shows, when the approval reaches an app and not
 * only local work. `site` is the host a page action's approval reaches;
 * `trusted` says the user has that host on their trusted list, where one
 * plain approval covers it for the task.
 */
export interface ApproveAllCover { key: string; app?: string; site?: string; trusted?: boolean }

export type ActionClass =
  /** Reads state; no side effects. */
  | "read"
  /** Changes local, recoverable state (a draft, a scratch file). */
  | "write-local"
  /** Changes state in a way that can't be trivially undone. */
  | "destructive"
  /** Sends data off the machine or to another person. */
  | "outbound"
  /** Moves money or commits to a purchase. */
  | "financial";

export const ACTION_CLASSES: readonly ActionClass[] = [
  "read",
  "write-local",
  "destructive",
  "outbound",
  "financial",
];

import type { TaskProgressInput } from "./tasks.js";
import type { Artifact, Produced } from "./events.js";

/** JSON Schema subset accepted by OpenAI-compatible tool calling. */
export interface JsonSchema {
  type: "object";
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}

/** Trusted execution owner for metadata; never read from model arguments. */
export interface ToolMetadataContext { readonly runId: string }

/** Trusted loop identity for preapproval validation; never supplied by model arguments. */
export interface ToolCheckContext {
  runId: string;
  signal: AbortSignal;
  userGoal?: string;
  assertToolActive(): void;
}

/** Internal per-source handoff. Never populated from model arguments. */
export interface PublicRead {
  readonly url:string;
  read?:(signal:AbortSignal)=>Promise<string|undefined>;
}
export interface ToolContext {
  /** Only a verified active browser tab may complete a direct navigation. */
  confirmNavigation?(browser: string, url: string): void;
  /** Host-selected projection for a standalone, read-only files_list call. */
  expectedPageUrl?: string;
  expectedResearchUrl?: string;
  folderQuery?: import("./folder-query.js").FolderQuery;
  /** Set by the host only for window-relative AX button mapping. */
  includeButtonBounds?: boolean;
  publicRead?:PublicRead;
  signal: AbortSignal;
  /** Structured local execution/readback proof from the native desktop tool. */
  /** Completion is awaited before dispatch; the callback value is ignored. */
  recordDesktopAppendIntent?():unknown;
  desktopDocumentState?():{receipts:import('./desktop-progress.js').DesktopEvidence[];uncertain:boolean};
  /** Independent adapter readback only; dropped if the work call fails. */
  recordOutcomeEvidence?(evidence:import('./outcome-evidence.js').OutcomeEvidence):void;
  recordDesktopEvidence?(evidence:import('./desktop-progress.js').DesktopEvidence):void;
  /** Recheck registration/cancellation between steps of a bounded action. */
  assertToolActive?(): void;
  /** Records plan progress only; never authorizes or executes a user action. */
  updateTask?(input: TaskProgressInput): Promise<void>;
  /** Successful work receipts from this run, for progress evidence. */
  taskReceipts?(): { tool: string; callId: string }[];
  /** The current user request and run, for tools that must enforce its scope. */
  userGoal?: string;
  runId?: string;
  /** Engine-assigned identity of this exact tool invocation. */
  callId?:string;
  /** Main-process only. Restricted to authorized source reads of a table task. */
  tableRead?: (version:string, load:()=>Promise<Uint8Array>)=>Promise<Uint8Array>;
  /**
   * Pauses the run until the user has done something only they may do
   * (solve a CAPTCHA, log in). `reason` is shown to them, in their language.
   * Resolves true when they say they're done, false if they cancel.
   */
  handoff(reason: string): Promise<boolean>;
  /**
   * Offers a way to undo what this call just did, for the activity log.
   * `label` is shown to the user, in their language. Call it after the
   * change has been made, with everything needed to reverse it captured.
   */
  offerUndo(label: string, undo: () => Promise<void>): void;
  /** For a tool that makes its card after its check (previewAfterCheck): the card made for this call, which the user approved. */
  approvedPreview?: string;
  /**
   * Hands the UI something to show — a screenshot, say. The model never sees
   * it; this is for the person watching.
   */
  attach(artifact: Artifact): void;
  /**
   * Pictures for the person only, shown as small tiles on the call card:
   * photos a search found, say. Never given to the model, seeing or not.
   */
  gallery?(items: Artifact[]): void;
  /**
   * Announces something the call made that the user may want to find again
   * (see Produced). Call it once per thing. Dropped if the call then fails.
   */
  produced?(item: Produced): void;
  /**
   * Shows the model a group of on-demand tools (see ToolDef.onDemand) from
   * the next step on, for the rest of the conversation.
   */
  openTools?(group: string): void;
}

/**
 * How an older ephemeral output shortens: its first `lines` lines, stopping
 * after the first one that matches `until` (a pattern's source); only its
 * first line when none does; at most `max` characters. Plain data, as every
 * part of a definition the session process is told about (no functions).
 */
export interface StaleHead {
  lines: number;
  until: string;
  max: number;
}

export function staleHead(output: string, spec: StaleHead): string {
  const until = new RegExp(spec.until);
  const head: string[] = [];
  let found = false;
  for (const line of output.split("\n").slice(0, spec.lines)) {
    head.push(line);
    if (until.test(line)) {
      found = true;
      break;
    }
  }
  const text = (found ? head : head.slice(0, 1)).join("\n");
  return text.length > spec.max ? `${text.slice(0, spec.max - 1)}…` : text;
}

export interface ToolDef<Args = Record<string, unknown>> {
  canReadPublic?:(url:string)=>boolean;
  name: string;
  description: string;
  parameters: JsonSchema;
  actionClass: ActionClass;
  /** May bring an app forward or use the mouse and keyboard: a scheduled run gets it only through a StandingGrant. */
  takesForeground?: true;
  /**
   * The class of this particular call, when it depends on the arguments
   * (e.g. an app command that may be "get" or "delete"). Falls back to
   * `actionClass`. A throw counts as `actionClass`.
   */
  classify?(args: Args, context?: ToolMetadataContext): ActionClass;
  /**
   * Checked before any card: a reason here refuses the call outright, so
   * the user is never asked to approve something that can't be done (a
   * note holding a secret, say). Null lets it through.
   */
  check?(args: Args, context?: ToolCheckContext): string | null | Promise<string | null>;
  /**
   * Ask the user before every call, even when the policy says "auto" or the
   * user chose "always" earlier. A policy of "deny" still refuses.
   */
  taskPermission?: {
    prepare(args:Args,context:ToolCheckContext):Promise<import("./task-permissions.js").TaskPermissionDescriptor|null>;
    revalidate(args:Args,descriptor:import("./task-permissions.js").TaskPermissionDescriptor,context:ToolCheckContext):Promise<boolean>;
  };
  alwaysAsk?: boolean;
  /** Force a fresh card only for explicitly destructive opt-in modes. */
  alwaysAskWhen?(args:Args):boolean;
  /**
   * A grant key shared by matching calls in the current conversation only.
   * Use with alwaysAsk and allowSessionApproval to force the first ask even
   * under an automatic policy. The policy and taint checks run every call.
   */
  approvalScope?(args: Args): string | undefined;
  /** Metadata only, scoped to currently readable, regular files. */
  readRevision?(path:string): string | undefined;
  /** Broker-backed readers still spend their exact prepared handle on a cache hit. */
  consumeRead?(args:Args,revision:string,callId:string,signal:AbortSignal):Promise<void>;
  /** Canonical identity from the file tool, not an access grant; may throw on refused paths. */
  resolveFile?(args: Args): string;
  /** Show the existing "approve for this conversation" choice for this scope. */
  allowSessionApproval?: true;
  /** What "approve all in this task" means for this call; nothing when it needs its own card. */
  approveAll?(args: Args, context?: ToolMetadataContext): ApproveAllCover | null | undefined | Promise<ApproveAllCover | null | undefined>;
  /**
   * The group this tool belongs to when it is shown only on request: its
   * definition reaches the model after a guide tool opens the group, which
   * keeps the request small while the tool is not needed.
   */
  onDemand?: string;
  /**
   * Words in a request that mean this on-demand tool is wanted, such as an
   * app's name or a file extension; the group opens without its guide.
   */
  wantedFor?: RegExp;
  /**
   * Words in a request that mean another tool's job, though this one sounds
   * like it: then this tool isn't offered for that request. Vunemi's own
   * browser tab list, asked for Chrome's tabs, told the user Chrome had none.
   */
  avoidFor?: RegExp;
  /**
   * True when the output contains content the user didn't write (web pages,
   * emails, files from elsewhere). Such output is fenced as untrusted before
   * it reaches the model.
   */
  untrustedOutput?: boolean;
  /**
   * Its check's refusal and its run's error may quote what it read (a page's
   * variant names, a card made from a page): they are fenced as untrusted and
   * taint the conversation, as untrusted output is.
   */
  untrustedRefusals?: true;
  /**
   * Output is a record of the past (an earlier conversation, a meeting):
   * an answer that says "the launch was moved" after reading one repeats
   * the record, and is not taken for a claim that the assistant moved it.
   */
  record?: boolean;
  /**
   * Output describes a moment in time (a page snapshot). Only the latest such
   * output is kept verbatim in the conversation; older ones are replaced by a
   * short note when the context window runs short.
   */
  ephemeral?: boolean;
  /**
   * What an older ephemeral output shortens to, in front of the note: for a
   * page, the action and the address it led to. Without it, only the note.
   */
  stale?: StaleHead;
  /**
   * Output longer than this is kept whole and shown from the start, with a
   * note on reading the rest (see KeptOutputs). Default: the run's limit.
   */
  firstPartChars?: number;
  /** The shown part also stops where this text first appears (page_read: before the whole page text). */
  firstPartEnd?: string;
  /**
   * What the model is given instead of the whole output, when part of it is
   * for the user only (links shown on a card, say). The UI gets all of it.
   */
  forModel?: (raw: string) => string | Promise<string>;
  /**
   * It saves something of Vunemi's own (a work note) though it needs no
   * approval: "I've saved it" after it ran is true, not a claim to check.
   */
  saves?: boolean;
  /**
   * The files it produces are a program's conversion of existing files
   * (MarkItDown turning a .docx into .md), not text the model wrote. Reading
   * one back with checks skips the source review: that review looks for
   * what a model invented, and a converter invents nothing. Given the
   * converted file and no source text, the local reviewer called a correct
   * conversion "fabricated" after 52 s; a second review took 285 s. A later
   * files_write or files_edit to the same file brings the review back.
   */
  convertsFiles?: true;
  /**
   * One line, in the user's language, saying what this call will do — shown
   * on approval cards instead of raw arguments ("Click: button 'Add to cart'").
   */
  preview?(args: Args, context?: ToolMetadataContext): Promise<string>;
  /**
   * The preview depends on what `check` found (a watch's card is made from the
   * page that check read): it is made only after a passing check, and that is
   * the card shown and approved. The proposal then carries none.
   */
  previewAfterCheck?: true;
  run(args: Args, ctx: ToolContext): Promise<string>;
}

/**
 * Tools, grouped by where they came from.
 *
 * A tool belongs to a source — the browser, the files, a connected mail
 * account — and a source can be switched off. Off means gone: it is absent
 * from the list the model is given AND unreachable by name, so a model that
 * remembers a tool from earlier in the conversation cannot call it anyway.
 * That is what makes "default off" in the threat model a real position
 * rather than a UI preference.
 */
export class ToolRegistry {
  private readonly tools = new Map<string, { tool: ToolDef; source: string }>();
  private readonly off = new Set<string>();
  private readonly revisions = new Map<string, number>();

  /** Changes invalidate calls captured before a source was changed or reloaded. */
  revisionOf(source: string): number {
    return this.revisions.get(source) ?? 0;
  }

  private changed(source: string): void {
    this.revisions.set(source, this.revisionOf(source) + 1);
  }

  /** `source` groups a connector's tools so they can be turned off together. */
  register<A>(tool: ToolDef<A>, source = "core"): this {
    if (this.tools.has(tool.name)) {
      throw new Error(`Tool already registered: ${tool.name}`);
    }
    this.tools.set(tool.name, { tool: tool as unknown as ToolDef, source });
    this.changed(source);
    return this;
  }

  /** Forgets a source's tools entirely, for a connector being disconnected. */
  unregister(source: string): void {
    this.changed(source);
    for (const [name, entry] of this.tools) {
      if (entry.source === source) this.tools.delete(name);
    }
    this.off.delete(source);
  }

  /** The source a tool was registered under, switched on or not. */
  sourceOf(name: string): string | undefined {
    return this.tools.get(name)?.source;
  }

  get(name: string): ToolDef | undefined {
    const entry = this.tools.get(name);
    if (!entry || this.off.has(entry.source)) return undefined;
    return entry.tool;
  }

  /** A tool whatever its switch says: only for running one the user just allowed on its card. */
  getAny(name: string): ToolDef | undefined {
    return this.tools.get(name)?.tool;
  }

  /** Known, but its source is switched off: the user can turn it on, the model can't use it. */
  isSwitchedOff(name: string): boolean {
    const entry = this.tools.get(name);
    return entry !== undefined && this.off.has(entry.source);
  }

  /** The tools whose source is switched off. */
  listSwitchedOff(): ToolDef[] {
    return [...this.tools.values()].filter((e) => this.off.has(e.source)).map((e) => e.tool);
  }

  list(): ToolDef[] {
    return [...this.tools.values()].filter((e) => !this.off.has(e.source)).map((e) => e.tool);
  }

  setEnabled(source: string, on: boolean): void {
    this.changed(source);
    if (on) this.off.delete(source);
    else this.off.add(source);
  }

  isEnabled(source: string): boolean {
    return !this.off.has(source);
  }

  /** Every source that has registered something, with how many. */
  sources(): { source: string; tools: number; enabled: boolean }[] {
    const counts = new Map<string, number>();
    for (const entry of this.tools.values()) counts.set(entry.source, (counts.get(entry.source) ?? 0) + 1);
    return [...counts].map(([source, tools]) => ({ source, tools, enabled: !this.off.has(source) }));
  }
}
