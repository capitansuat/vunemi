// A text page: lines compared as sets, with what moves by itself (a clock, a count) learnt as noise and ignored.

import { t } from "@vunemi/i18n";
import { cleanText, foldWords } from "./list.js";
import type { Watch } from "./types.js";

const MAX_RAW = 2_000; // characters of a raw line looked at
const MAX_KEPT = 500; // characters of a line kept
const MAX_LINES = 2_000;
const MAX_TEXT = 50_000; // characters of a page kept: twenty watches stay a small file
const MAX_NOISE = 500;
const MIN_LINES = 3; // fewer in either reading is too little to watch
const MAX_CHANGED = 40;
const MAX_SHOWN = 300;

/** The index of the bracket closing the one at `open`, nested pairs counted, or -1. */
function closer(s: string, open: number, a: string, b: string): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === a) depth++;
    else if (s[i] === b && --depth === 0) return i;
  }
  return -1;
}

/** Markdown links reduced to their words, images dropped. One pass; a line is cut short before, so it stays cheap. */
function unlink(s: string): string {
  let out = "";
  let i = 0;
  while (i < s.length) {
    const image = s[i] === "!" && s[i + 1] === "[";
    if (image || s[i] === "[") {
      const open = image ? i + 1 : i;
      const close = closer(s, open, "[", "]");
      if (close > 0 && s[close + 1] === "(") {
        const end = closer(s, close + 1, "(", ")");
        if (end > 0) {
          if (!image) out += unlink(s.slice(open + 1, close));
          i = end + 1;
          continue;
        }
      }
    }
    out += s[i++];
  }
  return out;
}

/** The lines of a page's text: links reduced to their words, images dropped, white space folded, each line once. */
export function textLines(text: string): string[] {
  const seen = new Set<string>();
  let room = MAX_TEXT;
  for (const raw of text.split("\n")) {
    const chars = [...cleanText(unlink(raw.slice(0, MAX_RAW)))].slice(0, MAX_KEPT);
    if (chars.length < 2) continue;
    const s = chars.join("");
    if (seen.has(s)) continue;
    // Whole lines from the top, the same cut every reading: what is past it is not watched.
    if ((room -= chars.length) < 0) break;
    seen.add(s);
    if (seen.size >= MAX_LINES) break;
  }
  return [...seen];
}

// Words that only say when: units next to a number, and the names of days and months. They are one token in a shape, so
// "17 minutes ago" and "2 days ago" are one kind of line, as are "Mon 30 Nov" and "Tue 1 Dec". The words come from the
// runtime's own locale data for the 11 languages, in long, short and narrow forms; a short hand list adds what it lacks.
const LOCALES = ["en", "de", "fr", "es", "it", "pt", "pt-BR", "tr", "ru", "ja", "ko", "zh"];
const WORD = /^[\p{Script=Latin}\p{Script=Cyrillic}]+$/u; // CJK is read by the patterns below, not by words
const add = (set: Set<string>, raw: string) => {
  for (const w of raw.trim().replace(/\.$/, "").split(/[\s-]+/)) if (WORD.test(w)) set.add(foldWords(w)); // "segunda-feira"
};
const hand = (list: string) => new Set(list.split(/\s+/).filter(Boolean).map(foldWords));

function localeUnits(): Set<string> {
  const set = hand(`sn dk dakika saat gun hafta ay yil minuten tagen sek std annee annees секунду секунды секунд минуту минуты минут час часа часов день дня дней неделю недели недель месяц месяца месяцев год года лет`);
  for (const locale of LOCALES) for (const unit of ["second", "minute", "hour", "day", "week", "month", "year"]) for (const unitDisplay of ["long", "short", "narrow"] as const) {
    let f: Intl.NumberFormat;
    try { f = new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay }); } catch { continue; }
    for (const n of [0, 1, 2, 3, 5, 11, 17, 21, 22]) for (const part of f.formatToParts(n)) if (part.type === "unit") add(set, part.value);
  }
  return set;
}

function localeNames(): Set<string> {
  const set = new Set<string>();
  const days = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2026, 10, 1 + i)));
  const months = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2026, i, 15)));
  for (const locale of LOCALES) for (const width of ["long", "short"] as const) {
    // With a day beside it, a month may take another form (Russian "ноября").
    for (const [kind, dates, options] of [
      ["weekday", days, { weekday: width }], ["month", months, { month: width }], ["month", months, { day: "numeric", month: width }],
    ] as const) {
      const f = new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
      for (const d of dates) for (const part of f.formatToParts(d)) if (part.type === kind) add(set, part.value);
    }
  }
  return set;
}
const UNITS = localeUnits();
const NAMES = localeNames();
const CJK_UNIT = /(?<=#\s?)(?:秒|分钟|分鐘|分|時間|时间|小时|小時|時|日|天|週間|週|周|ヶ月|か月|ケ月|カ月|个月|個月|月|年|초|분|시간|일|주|개월|달|년)(?:前|后|後|전)?/gu;
const CJK_DAY = /[月火水木金土日]曜日?|星期[一二三四五六日天]|周[一二三四五六日]|[월화수목금토일]요일|(?<=[(（])[月火水木金土日월화수목금토일](?=[)）])/gu;

/** A line with its numbers and web addresses left out, and its time words made one: what stays when only a count, a clock or a link moved. */
export function shape(line: string): string {
  const s = line.replace(/https?:\/\/\S+/gi, "").replace(/\p{Nd}+/gu, "#").replace(CJK_DAY, "¤").replace(CJK_UNIT, "§");
  // A name or unit takes its trailing dot with it ("Nov." is "Nov"); a two-letter Latin name only with the dot ("Mo.", not "so").
  return s.replace(/(\p{L}+)(\.?)/gu, (all, w: string, dot: string, at: number) => {
    const f = foldWords(w);
    const near = /#\s?$/.test(s.slice(Math.max(0, at - 2), at)); // a number just before
    if (UNITS.has(f) && near) return "§";
    // "ago" is also a month's short name: one only beside a number.
    if (NAMES.has(f) && (f !== "ago" || near || /^\s?#/.test(s.slice(at + all.length, at + all.length + 2))) && (f.length >= 3 || dot !== "" || /\p{Script=Cyrillic}/u.test(f))) return "¤";
    return all;
  }).replace(/\s+/g, " ").trim();
}

/** What a line counts as for noise: its shape; a shape with no letters ("#") only together with the line before it. */
function noiseKeys(lines: string[]): string[] {
  return lines.map((l, i) => {
    const s = shape(l);
    return /\p{L}/u.test(s) ? s : `${i > 0 ? shape(lines[i - 1]!) : ""}\u0001${s}`;
  });
}

const cut = (s: string) => ([...s].length > MAX_SHOWN ? [...s].slice(0, MAX_SHOWN - 1).join("") + "…" : s);

/** Two readings a minute apart: the lines that differ are moving, and so is every line of their shape. */
export function calibrate(a: string, b: string): { lines: string[]; noise: string[] } {
  const la = textLines(a), lb = textLines(b);
  if (la.length < MIN_LINES || lb.length < MIN_LINES) throw new Error(t("watches.refuse.empty"));
  const ka = noiseKeys(la), kb = noiseKeys(lb);
  const sa = new Set(la), sb = new Set(lb);
  const noise = new Set<string>();
  la.forEach((l, i) => { if (!sb.has(l)) noise.add(ka[i]!); });
  lb.forEach((l, i) => { if (!sa.has(l)) noise.add(kb[i]!); });
  const covered = (k: string[]) => k.filter((x) => noise.has(x)).length;
  if (covered(ka) * 2 > la.length || covered(kb) * 2 > lb.length) throw new Error(t("watches.refuse.restless"));
  return { lines: lb.filter((_, i) => !noise.has(kb[i]!)), noise: [...noise].slice(0, MAX_NOISE) };
}

/** The lines of a text that count: all but the noise. */
export function keptLines(text: string, noise: string[] | undefined): string[] {
  const n = new Set(noise ?? []);
  const lines = textLines(text);
  const keys = noiseKeys(lines);
  return lines.filter((_, i) => !n.has(keys[i]!));
}

/** What changed since the watch's lines: those gone and those new, noise aside, capped. */
export function changedLines(text: string, w: Pick<Watch, "lines" | "noise">): { was: string[]; now: string[] } {
  const all = new Set(textLines(text));
  const now = keptLines(text, w.noise);
  const before = new Set(w.lines ?? []);
  return {
    was: (w.lines ?? []).filter((l) => !all.has(l)).slice(0, MAX_CHANGED).map(cut),
    now: now.filter((l) => !before.has(l)).slice(0, MAX_CHANGED).map(cut),
  };
}
