// A list page: the links of its main content, and which of them this watch has never seen.

import type { PageData } from "./product.js";

export interface Item { key: string; text: string; href: string }

const MAIN_TEXT = 12; // characters of link text
const FALLBACK_TEXT = 25; // where the main content came out empty and every link is a candidate
const MAX_ITEMS = 2_000;
const DOUBT_SHARE = 0.8;
const DOUBT_MIN = 5;

// Parameters that follow the visitor, not the page; compared in lower case.
const TRACKING = /^(?:utm_.*|gclid|fbclid|msclkid|_skw|_trkparms|hash|ref_.*|_ga|mc_cid|mc_eid|igshid|spm|s_cid|sid|phpsessid|jsessionid)$/;

/** Link text as data: one line, no control characters, no bidi overrides. */
export function cleanText(s: string): string {
  return s.replace(/\s+/g, " ").replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, "").trim();
}

/** The address as one key: no scheme, no www., no tracking, no fragment, parameters in order; null if not http(s). */
export function itemKey(href: string, base?: string): string | null {
  let u: URL;
  try { u = new URL(href, base); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const path = u.pathname.replace(/;jsessionid=[^/;?]*/gi, "");
  const params = [...u.searchParams.entries()].filter(([k]) => !TRACKING.test(k.toLowerCase()))
    .sort(([ak, av], [bk, bv]) => (ak < bk ? -1 : ak > bk ? 1 : av < bv ? -1 : av > bv ? 1 : 0));
  const query = params.length ? "?" + params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&") : "";
  return `${host}${u.port ? ":" + u.port : ""}${path}${query}`;
}

/** The links of the main content (or, where that is empty, the long-worded ones); one item per address. */
export function items(page: PageData): Item[] {
  const links = Array.isArray(page.links) ? page.links : [];
  const main = links.some((l) => l?.main);
  const out = new Map<string, Item>();
  for (const l of links) {
    if (!l || typeof l.href !== "string" || typeof l.text !== "string") continue;
    if (main && !l.main) continue;
    const text = cleanText(l.text);
    if ([...text].length < (main ? MAIN_TEXT : FALLBACK_TEXT)) continue;
    const key = itemKey(l.href, page.url);
    if (key === null) continue;
    const had = out.get(key);
    if (!had) { out.set(key, { key, text, href: new URL(l.href, page.url).href }); if (out.size >= MAX_ITEMS) break; } else if (text.length > had.text.length) had.text = text;
  }
  return [...out.values()];
}

/** Items never seen in this watch, in the page's order. */
export function newItems(now: Item[], seen: string[]): Item[] {
  const known = new Set(seen);
  return now.filter((i) => !known.has(i.key));
}

/** Not a reading to trust: the list emptied, or nearly all of it is new at once. The first reading has nothing to compare. */
export function listDoubt(now: Item[], seen: string[]): boolean {
  if (seen.length === 0) return false;
  if (now.length === 0) return true;
  return now.length >= DOUBT_MIN && newItems(now, seen).length / now.length > DOUBT_SHARE;
}

/** Case, accents and Turkish i (İ I ı i all one) folded, for comparing words with text. */
export function foldWords(s: string): string {
  return s.replace(/[İIıi]/g, "i").toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim();
}

/** The items whose text holds any of the words (each an alternative, a word or a phrase). No words: all. */
export function withWords(list: Item[], words: string[]): Item[] {
  const w = words.map(foldWords).filter(Boolean);
  if (w.length === 0) return list;
  return list.filter((i) => { const t = foldWords(i.text); return w.some((x) => t.includes(x)); });
}
