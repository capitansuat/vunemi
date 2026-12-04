/**
 * Vunemi while you're looking elsewhere: a run keeps going with the window
 * closed, so approvals can't be modal dialogs. Instead the menu bar shows
 * what's happening and how many decisions are waiting, the Dock carries the
 * same count, and a notification brings you back to the right card.
 *
 * Nothing here decides anything: it reports the run and opens the window.
 */

import { app, Menu, Notification, Tray, type BrowserWindow, type NativeImage } from "electron";
import { nativeImage } from "electron";
import { join } from "node:path";
import type { AgentEvent } from "@vunemi/agent-core";
import { onLocaleChange, t } from "@vunemi/i18n";
import { emergencyStopAccelerator } from "../shared/ipc.js";
import { cutText } from "./toast-xml.js";

export interface RunControls {
  show(): void;
  pause(): void;
  resume(): void;
  stop(): void;
  emergencyStop(): void;
  /** Opens the support form on vunemi.com. */
  reportProblem(): void;
  /** While Vunemi is locked, a notification says that something happened, not what. */
  locked?(): boolean;
  /** On Windows, the toast's own XML, so a click on it later in Action Center still opens Vunemi. */
  toastXml?(title: string, body: string): string | undefined;
}

/** A meeting being recorded, as the menu bar offers it. */
export interface RecordingControls {
  paused: boolean;
  stop(): void;
  pause(): void;
  resume(): void;
}

export interface PresenceState {
  running: boolean;
  paused: boolean;
  /** Approval cards and handoffs the user hasn't answered. */
  waiting: number;
  goal: string;
}

export class Presence {
  private tray: Tray | null = null;
  private state: PresenceState = { running: false, paused: false, waiting: 0, goal: "" };
  private readonly pending = new Set<string>();
  /** While a meeting records: how to pause, resume or stop it from the menu bar. */
  private meeting: RecordingControls | null = null;

  constructor(
    private readonly controls: RunControls,
    private readonly window: () => BrowserWindow | null,
    private readonly iconDir: string,
  ) {}

  start(): void {
    if (this.tray) return;
    this.tray = new Tray(this.icon());
    this.tray.setToolTip("Vunemi");
    this.render();
    // The menu is built from words; rebuild it when they change.
    onLocaleChange(() => this.render());
  }

  dispose(): void {
    this.tray?.destroy();
    this.tray = null;
  }

  /** Watches the same event stream as the UI. */
  record(event: AgentEvent): void {
    switch (event.type) {
      case "run.started":
        this.pending.clear();
        this.set({ running: true, paused: false, waiting: 0, goal: event.goal });
        return;
      case "run.paused":
        this.set({ ...this.state, paused: true });
        return;
      case "run.resumed":
        this.set({ ...this.state, paused: false });
        return;
      case "approval.required":
        this.pending.add(event.callId);
        this.set({ ...this.state, waiting: this.pending.size });
        this.notify(t("presence.approval"), event.preview ?? event.tool, this.state.goal);
        return;
      case "handoff.required":
        this.pending.add(event.callId);
        this.set({ ...this.state, waiting: this.pending.size });
        this.notify(t("call.yourTurn"), event.reason, this.state.goal);
        return;
      case "plan.proposed":
        this.pending.add(`plan:${event.runId}`);
        this.set({ ...this.state, waiting: this.pending.size });
        this.notify(t("plan.approveTitle"), event.steps.join(" · "), this.state.goal);
        return;
      case "plan.resolved":
        this.pending.delete(`plan:${event.runId}`);
        this.set({ ...this.state, waiting: this.pending.size });
        return;
      case "approval.resolved":
      case "handoff.resolved":
        this.pending.delete(event.callId);
        this.set({ ...this.state, waiting: this.pending.size });
        return;
      case "run.finished": {
        this.pending.clear();
        const goal = this.state.goal;
        this.set({ running: false, paused: false, waiting: 0, goal: "" });
        if (event.status === "done") this.notify(t("presence.done"), firstLine(event.detail), goal);
        else if (event.status !== "stopped") this.notify(t("presence.unfinished"), firstLine(event.detail), goal);
        return;
      }
    }
  }

  /**
   * A meeting started, paused, resumed or stopped: the menu bar stays red
   * until it ends, and offers Pause or Resume, and Stop, meanwhile.
   */
  setRecording(meeting: RecordingControls | null): void {
    const was = this.meeting;
    if (was === null && meeting === null) return;
    if (was && meeting && was.paused === meeting.paused) {
      this.meeting = meeting;
      return;
    }
    this.meeting = meeting;
    if ((was === null) !== (meeting === null)) this.tray?.setImage(this.icon());
    this.render();
  }

  /** Draws the menu bar again, for when the lock changes what it may show. */
  refresh(): void {
    this.render();
  }

  // -- internals -------------------------------------------------------------

  private set(next: PresenceState): void {
    this.state = next;
    this.render();
  }

  /** Only when the user isn't already looking at it. */
  private notify(title: string, body: string, subtitle: string): void {
    if (this.window()?.isFocused()) return;
    if (!Notification.isSupported()) return;
    // A locked Vunemi shouldn't read the plan or the answer out on the screen.
    const hidden = this.controls.locked?.() === true;
    const shownBody = hidden ? t("lock.notification") : cutText(body, 220);
    const xml = this.controls.toastXml?.(title, shownBody);
    const n = new Notification({ title, body: shownBody, subtitle: hidden ? "" : cutText(subtitle, 120), silent: false, ...(xml && { toastXml: xml }) });
    n.on("click", () => this.controls.show());
    n.show();
  }

  private render(): void {
    const { running, paused, waiting } = this.state;
    const status = !running ? t("presence.idle") : paused ? t("presence.paused") : t("runStatus.running");

    if (app.dock) app.dock.setBadge(waiting > 0 ? String(waiting) : "");

    const tray = this.tray;
    if (!tray) return;
    tray.setTitle(waiting > 0 ? ` ${waiting}` : "");
    // Locked, the menu bar says what Vunemi is doing, never what about.
    const goal = this.controls.locked?.() === true ? "" : this.state.goal;
    tray.setToolTip(goal ? `Vunemi · ${status} · ${goal}` : `Vunemi · ${status}`);
    const meeting = this.meeting;
    const meetingStatus = meeting?.paused ? t("meetings.tray.paused") : t("meetings.tray.recording");
    if (meeting) tray.setToolTip(`Vunemi · ${meetingStatus}`);
    tray.setContextMenu(
      Menu.buildFromTemplate([
        ...(meeting
          ? ([
              { label: meetingStatus, enabled: false },
              meeting.paused
                ? { label: t("meetings.tray.resume"), click: () => meeting.resume() }
                : { label: t("meetings.tray.pause"), click: () => meeting.pause() },
              { label: t("meetings.tray.stop"), click: () => meeting.stop() },
              { type: "separator" },
            ] as const)
          : []),
        { label: goal ? `${status} · ${ellipsis(goal, 40)}` : status, enabled: false },
        ...(waiting > 0
          ? [{ label: t("presence.waiting", { count: waiting }), click: () => this.controls.show() } as const]
          : []),
        { type: "separator" },
        { label: t("presence.show"), click: () => this.controls.show() },
        {
          label: paused ? t("composer.resume") : t("composer.pause"),
          enabled: running,
          click: () => (paused ? this.controls.resume() : this.controls.pause()),
        },
        { label: t("composer.stop"), enabled: running, click: () => this.controls.stop() },
        { label: t("presence.emergency"), accelerator: emergencyStopAccelerator(process.platform), click: () => this.controls.emergencyStop() },
        { type: "separator" },
        { label: `${t("app.reportProblem")}…`, click: () => this.controls.reportProblem() },
        { label: t("presence.quit"), role: "quit" },
      ]),
    );
  }

  private icon(): NativeImage {
    // Red, in any menu bar, so a recording is never missed.
    if (this.meeting) return nativeImage.createFromPath(join(this.iconDir, "trayRecording.png"));
    const img = nativeImage.createFromPath(join(this.iconDir, "trayTemplate.png"));
    img.setTemplateImage(true); // follows the menu bar's light/dark
    return img;
  }
}

function firstLine(text: string): string {
  return text.split("\n").find((l) => l.trim() !== "")?.trim() ?? "";
}

function ellipsis(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
