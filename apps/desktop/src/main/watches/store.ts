/**
 * The watches the user has set up, in `watches.json`. Written the way
 * AutomationStore writes: whole to a new file, then renamed over the old, and
 * a file that cannot be read is put aside, never written over.
 *
 * What a watch accumulates is capped on every write, so a long-running one
 * cannot grow the file without end: the newest 20 events, the newest 1,000
 * seen keys, the newest 2 other sellers. All three lists are oldest first.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { t } from "@vunemi/i18n";
import type { NewWatch, Watch, Why } from "./types.js";

export const MAX_WATCHES = 20;
const MAX_EVENTS = 20;
const MAX_SEEN = 1000;
const MAX_SOURCES = 2;

function trim(w: Watch): void {
  if (w.events.length > MAX_EVENTS) w.events = w.events.slice(-MAX_EVENTS);
  if (w.seen && w.seen.length > MAX_SEEN) w.seen = w.seen.slice(-MAX_SEEN);
  if (w.sources.length > MAX_SOURCES) w.sources = w.sources.slice(-MAX_SOURCES);
}

export class WatchStore {
  private items: Watch[];

  constructor(private readonly file: string) {
    const stored = this.read();
    this.items = Array.isArray(stored.items) ? stored.items : [];
    // A candidate kept before its reasons were a list held one.
    for (const w of this.items) if (w.candidate && !Array.isArray(w.candidate.why)) w.candidate.why = [w.candidate.why as unknown as Why];
  }

  list(): Watch[] {
    return this.items.map((w) => structuredClone(w));
  }

  get(id: string): Watch | undefined {
    const found = this.items.find((w) => w.id === id);
    return found && structuredClone(found);
  }

  add(input: NewWatch, now: number): Watch {
    if (this.items.length >= MAX_WATCHES) throw new Error(t("watches.full", { max: MAX_WATCHES }));
    const item: Watch = { failures: 0, outStreak: 0, sources: [], refused: [], events: [], enabled: true, createdAt: now, ...(structuredClone(Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined))) as NewWatch), id: randomUUID() };
    trim(item);
    this.save([...this.items, item]);
    return structuredClone(item);
  }

  /** Edits the stored watch; false, and nothing written, when it is gone (deleted while a check ran). */
  change(id: string, edit: (w: Watch) => void): boolean {
    const item = this.items.find((w) => w.id === id);
    if (!item) return false;
    // Edited as a copy: an edit that throws leaves the stored watch as it was.
    const copy = structuredClone(item);
    edit(copy);
    trim(copy);
    this.save(this.items.map((w) => (w === item ? copy : w)));
    return true;
  }

  remove(id: string): Watch | undefined {
    const found = this.items.find((w) => w.id === id);
    if (!found) return undefined;
    this.save(this.items.filter((w) => w !== found));
    return structuredClone(found);
  }

  /** Undo of a removal: the same watch, same id and history, back in its place. */
  restore(w: Watch): void {
    if (this.items.some((x) => x.id === w.id)) return;
    const item = structuredClone(w);
    trim(item);
    this.save([...this.items, item].sort((a, b) => a.createdAt - b.createdAt));
  }

  clear(): void {
    this.save([]);
  }

  /** Told after every write, whoever made it: the window, a check or a tool. */
  onChange?: () => void;

  private read(): { items?: Watch[] } {
    if (!existsSync(this.file)) return {};
    try {
      const stored: unknown = JSON.parse(readFileSync(this.file, "utf8"));
      if (stored && typeof stored === "object" && !Array.isArray(stored)) return stored;
    } catch {
      // Not JSON: handled below, like JSON that is not ours.
    }
    console.error("[vunemi] watches unreadable; kept as", `${this.file}.unreadable`);
    try {
      renameSync(this.file, `${this.file}.unreadable`);
    } catch {
      // It stays where it is, and is written over at the next change.
    }
    return {};
  }

  /** What is kept is what is on disk: where the write fails, all stays as it was and the caller is told. */
  private save(items: Watch[]): void {
    this.write(items);
    this.items = items;
    try { this.onChange?.(); } catch (error) { console.error("[vunemi] watches, telling of a change:", error instanceof Error ? error.message : String(error)); }
  }

  private write(items: Watch[]): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    // Compact: what pages a watch keeps make up most of it.
    writeFileSync(tmp, JSON.stringify({ items }));
    renameSync(tmp, this.file);
  }
}
