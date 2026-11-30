// A text page: lines compared as sets, with what moves by itself (a clock, a count) learnt as noise and ignored.

import { t } from "@vunemi/i18n";
import { cleanText } from "./list.js";
import type { Watch } from "./types.js";

const MAX_LINE = 300;
const MAX_CHANGED = 40;
const LINK = /\]\((?:[^()]|\([^()]*\))*\)/; // the address part of a Markdown link, up to one pair of brackets inside

/** The lines of a page's text: links reduced to their words, images dropped, white space folded, each line once. */
export function textLines(text: string): string[] {
  const seen = new Set<string>();
  for (const raw of text.split("\n")) {
    let s = raw;
    s = s.replace(new RegExp(`!\\[[^\\]]*${LINK.source}`, "g"), "");
    s = s.replace(new RegExp(`\\[([^\\]]*)${LINK.source}`, "g"), "$1");
    s = cleanText(s);
    if ([...s].length >= 2) seen.add(s);
  }
  return [...seen];
}

/** A line with its numbers and web addresses left out: what stays when only a count, a time or a link moved. */
export function shape(line: string): string {
  return line.replace(/https?:\/\/\S+/gi, "").replace(/\p{Nd}+/gu, "#").replace(/\s+/g, " ").trim();
}

const cut = (s: string) => ([...s].length > MAX_LINE ? [...s].slice(0, MAX_LINE - 1).join("") + "…" : s);

/** Two readings a minute apart: the lines that differ are moving, and so is every line of their shape. */
export function calibrate(a: string, b: string): { lines: string[]; noise: string[] } {
  const la = textLines(a), lb = textLines(b);
  const sa = new Set(la), sb = new Set(lb);
  const noise = new Set<string>();
  for (const l of la) if (!sb.has(l)) noise.add(shape(l));
  for (const l of lb) if (!sa.has(l)) noise.add(shape(l));
  const covered = (ls: string[]) => ls.filter((l) => noise.has(shape(l))).length;
  if (covered(la) * 2 > la.length || covered(lb) * 2 > lb.length) throw new Error(t("watches.refuse.restless"));
  return { lines: lb.filter((l) => !noise.has(shape(l))), noise: [...noise] };
}

/** The lines of a text that count: all but the noise. */
export function keptLines(text: string, noise: string[] | undefined): string[] {
  const n = new Set(noise ?? []);
  return textLines(text).filter((l) => !n.has(shape(l)));
}

/** What changed since the watch's lines: those gone and those new, noise aside, capped. */
export function changedLines(text: string, w: Pick<Watch, "lines" | "noise">): { was: string[]; now: string[] } {
  const now = keptLines(text, w.noise);
  const before = new Set(w.lines ?? []);
  const after = new Set(now);
  const n = new Set(w.noise ?? []);
  return {
    was: (w.lines ?? []).filter((l) => !after.has(l) && !n.has(shape(l))).slice(0, MAX_CHANGED).map(cut),
    now: now.filter((l) => !before.has(l)).slice(0, MAX_CHANGED).map(cut),
  };
}
