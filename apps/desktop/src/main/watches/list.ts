// A list page: the links of its main content, and which of them this watch has never seen.

import type { PageData } from "./product.js";

export interface Item { key: string; text: string; href: string }

const MAIN_TEXT = 12; // characters of link text (a CJK character counts two)
const FALLBACK_TEXT = 25; // where the main content came out empty and every link is a candidate
const MAX_ITEMS = 800; // below the store's 1,000 seen keys
const DOUBT_SHARE = 0.8;
const DOUBT_MIN = 5;

// Parameters that follow the visitor, not the page; compared in lower case.
const TRACKING = /^(?:utm_.*|gclid|fbclid|msclkid|_skw|_trkparms|hash|ref_.*|_ga|mc_cid|mc_eid|igshid|phpsessid|jsessionid)$/;

/** Link text as data: one line, no control characters, no bidi overrides. */
export function cleanText(s: string): string {
  return s.replace(/\s+/g, " ").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "").trim();
}

/** The address as one key: no scheme, no www., no tracking, no fragment, parameters in order; null if not http(s). */
export function itemKey(href: string, base?: string): string | null {
  let u: URL;
  try { u = new URL(href, base); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const path = u.pathname.replace(/;jsessionid=[^/;?]*/gi, "").replace(/%[0-9a-f]{2}/gi, (m) => m.toUpperCase());
  // A hash-routed page ("#/a/1", "#!/a/1") is the address; any other fragment is not.
  const route = /^#!?\//.test(u.hash) ? u.hash : "";
  const params = [...u.searchParams.entries()].filter(([k]) => !TRACKING.test(k.toLowerCase()))
    .sort(([ak, av], [bk, bv]) => (ak < bk ? -1 : ak > bk ? 1 : av < bv ? -1 : av > bv ? 1 : 0));
  const query = params.length ? "?" + params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&") : "";
  return `${host}${u.port ? ":" + u.port : ""}${path}${query}${route}`;
}

/** Characters of text, a CJK character (Han, kana, Hangul) as two: it says what a word does. */
const width = (s: string) => [...s].reduce((n, c) => n + (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(c) ? 2 : 1), 0);

/** The links of the main content (or, where that is empty, the long-worded ones); one item per address. */
export function items(page: PageData): Item[] {
  const links = Array.isArray(page.links) ? page.links : [];
  const main = links.some((l) => l?.main);
  const out = new Map<string, Item>();
  for (const l of links) {
    if (!l || typeof l.href !== "string" || typeof l.text !== "string") continue;
    if (main && !l.main) continue;
    const text = cleanText(l.text);
    if (width(text) < (main ? MAIN_TEXT : FALLBACK_TEXT)) continue;
    const plain = itemKey(l.href, page.url);
    if (plain === null) continue;
    // Another mode's keys never match: a flip between them reads as an all-new list (doubt), not a few new items.
    const key = main ? plain : "~" + plain;
    const had = out.get(key);
    if (had) { if (text.length > had.text.length) had.text = text; } else if (out.size < MAX_ITEMS) out.set(key, { key, text, href: new URL(l.href, page.url).href });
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
  // Marks go only after Latin, Cyrillic and Greek letters: kana's dakuten and Hangul stay.
  return s.replace(/[\u0130Ii\u0131]/g, "i").toLowerCase().normalize("NFKD")
    .replace(/(?<=[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]\p{M}{0,4})\p{M}/gu, "").normalize("NFC").replace(/\s+/g, " ").trim();
}

/** The items whose text holds any of the words (each an alternative, a word or a phrase). No words: all. */
export function withWords(list: Item[], words: string[]): Item[] {
  const w = words.map(foldWords).filter(Boolean);
  if (w.length === 0) return list;
  return list.filter((i) => { const t = foldWords(i.text); return w.some((x) => t.includes(x)); });
}
