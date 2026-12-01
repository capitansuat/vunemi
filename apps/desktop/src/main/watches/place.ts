// The saved place of a price in a page's text, and whose name and code stand there.

import { foldName, gtinKey, labelledCode, mpnKey, sameName, skuKey } from "./codes.js";
import { findPrices, parsePrice, type Price } from "./money.js";
import { mainText } from "./reading.js";
import type { PageData } from "./structured.js";
import type { Identity } from "./types.js";

export const cents = (n: number) => Math.round(n * 100);
export const hostOf = (url: unknown) => { try { return new URL(String(url)).hostname.replace(/^www\./, ""); } catch { return undefined; } };

/** Two prices that are not one; a word in the place of either is no price. */
export function differ(a: Price | string, b: Price | string): boolean {
  if (typeof a === "string" || typeof b === "string") return false;
  return cents(a.amount) !== cents(b.amount) || (a.currency !== "" && b.currency !== "" && a.currency !== b.currency);
}

const MAX_PLACE = 1_200; // characters
const MAX_LINES = 60;
export const tidy = (s: string) => s.replace(/[\u200b-\u200d\ufeff]/g, "").replace(/\s+/g, " ").trim();
export const spansOf = (line: string, currency?: string) => (/\p{Nd}/u.test(line) ? findPrices(line, { currency }) : []);

/** A line without its links' addresses, as long as it was: a price in an address is none of the text. */
export const noAddresses = (line: string) => line.replace(/[\u0001\u0002]/g, " ").replace(/\]\([^()\s]{0,4000}(?:\([^()\s]{0,400}\)[^()\s]{0,4000})?(?:\s"[^"]{0,400}")?\)/g, (m) => "]".repeat(m.length));
/** Whether a place in a line is struck out ("~~£499~~"): an old price, whatever it says. */
export const isStruck = (line: string, at: number) => line.slice(0, at).split("~~").length % 2 === 0;
/** Without Markdown's marks. */
export const noMarks = (s: string) => s.replace(/^\s*(?:>\s*)*(?:#{1,6}\s+|[-*+]\s+)?/, "").replace(/!\[/g, "[").replace(/~~|[*_`\\]/g, "").replace(/[[\]|]/g, " ");
export const isHeading = (line: string) => /^\s*#\s/.test(line);

// Words of which the number beside them says how many liked it, and how much: that moves every day.
export const REVIEWS = "reviews?|ratings?|votes?|stars?|bewertung(?:en)?|rezension(?:en)?|sternen?|avis|étoiles?|opini(?:ón|ones)|reseñas?|valoraci(?:ón|ones)|estrellas?|recension[ei]|valutazion[ei]|stell[ae]|avaliaç(?:ão|ões)|estrelas?|yorum|değerlendirme|puan|yıldız|отзыв(?:а|ов)?|оцен(?:ка|ки|ок)|зв[её]зд[аы]?|(?:件の)?(?:レビュー|評価)|件のカスタマーレビュー|개의 ?리뷰|리뷰|평점|별점|条?评[价论]|评分";
export const RATED = "rated|rating|bewertung|valoración|valutazione|avaliação|puan|рейтинг|оценка|評価|평점|별점|评分";
const NUM = "\\p{Nd}+(?:[.,]\\p{Nd}+)*";
const COUNTS: [RegExp, string][] = [
  [new RegExp(`(?<![\\p{L}\\p{Nd}.,])\\p{Nd}[.,]\\p{Nd}\\s+(?:out of|von|sur|de|su|из)\\s+5(?![\\p{Nd}.,])`, "giu"), "/"],
  [new RegExp(`(?<![\\p{L}\\p{Nd}.,/])${NUM}\\s?[kK]?\\+?\\s?(?=(?:${REVIEWS})(?!\\p{L}))`, "giu"), ""],
  [new RegExp(`((?<!\\p{L})(?:${REVIEWS})\\s*[:：]\\s*)${NUM}(?!\\s*/|[\\p{Nd}.,])`, "giu"), "$1"],
  [new RegExp(`((?<!\\p{L})(?:${RATED})\\s*[:：]?\\s*)\\p{Nd}(?:[.,]\\p{Nd}{1,2})?(?=\\s*(?:$|[,;.()·]|by\\s|von\\s|sur\\s|de\\s|su\\s|из\\s))`, "giu"), "$1"],
];
const IN_PARENS = new RegExp(`\\(\\s*${NUM}\\s*[kK]?\\+?\\s*\\)`, "gu");
const OF_FIVE = new RegExp("(?<![\\p{Nd}.,/])(?:[0-5](?:[.,]\\p{Nd}{1,2})?\\s*/\\s*5|\\p{Nd}[.,]\\p{Nd}\\s*/\\s*10)(?![\\p{Nd}/]|[.,]\\p{Nd})", "gu");
const ENDS_RATED = new RegExp(`(?<!\\p{L})(?:${REVIEWS}|${RATED})[^\\p{L}]*$`, "iu");
const BEGINS_RATED = new RegExp(`^[^\\p{L}]*(?:${REVIEWS}|${RATED})(?!\\p{L})`, "iu");
/** "(1,203)" and "4.5/5" are a count and a rating where a rating word is the next word before or after, or the line has no words; a pack or a size else. */
function withoutCounts(s: string): string {
  const rated = (re: RegExp, to: string, alone: (rest: string) => boolean) => (x: string) =>
    x.replace(re, (m: string, at: number) => { const [a, b] = [x.slice(0, at), x.slice(at + m.length)]; return alone(a + b) || ENDS_RATED.test(a) || BEGINS_RATED.test(b) ? to : m; });
  let out = rated(IN_PARENS, "()", (rest) => !/\p{L}/u.test(rest))(s);
  out = rated(OF_FIVE, "/", (rest) => !/[\p{L}\p{Nd}]/u.test(rest))(out);
  for (const [re, to] of COUNTS) out = out.replace(re, to);
  return out;
}

/** A line as a place keeps it: prices as `#` (`marked`: the watched one, `#!`), no marks, no addresses; its counts and ratings without digits, but for the name's own line. */
function kept(line: string, own: boolean, spans: { start: number; end: number }[], marked?: number): string {
  const text = noAddresses(line);
  const plain = (a: number, b: number) => text.slice(a, b);
  let out = "";
  let from = 0;
  spans.forEach((s, i) => {
    out += (i > 0 ? plain(from, s.start).replace(/^!/, "！") : plain(from, s.start)) + (i === marked ? "\u0001" : "\u0002");
    from = s.end;
  });
  out += spans.length > 0 ? plain(from, text.length).replace(/^!/, "！") : text;
  out = noMarks(out).replace(/#/g, "＃");
  if (!own) out = withoutCounts(tidy(out));
  return tidy(out).replace(/\u0001/g, "#!").replace(/\u0002/g, "#");
}

/**
 * Whether a line is the product's. `name`: its own name, as a whole or as a cell beside its price; or the text's first
 * main heading, where that holds the name. `code`: its code under a label. `part`: that heading, where its words are all the name's.
 */
function ownLine(id: Identity, text: string): Record<"name" | "code" | "part", (line: string) => boolean> {
  const names = new Set([id.name, ...(id.brand ? [`${id.brand} ${id.name}`] : [])].map((n) => words(n).text).filter((n) => n !== ""));
  const named = namedIn({ name: "", gtin: id.gtin });
  const codes = [id.mpn, id.sku].filter((c): c is string => c !== undefined && (mpnKey(c) ?? "").length >= (/\p{L}/u.test(c) ? 4 : 6) && skuKey(c) !== undefined).map(words);
  const heading = /^[ \t]*#\s[^\n]*/m.exec(text)?.[0];
  const title = noMarks(noAddresses(heading ?? ""));
  const holdsName = holds(words(title), words(id.name));
  const its = new Set(wordList(id.name));
  const inName = wordList(title).length > 0 && wordList(title).every((w) => its.has(w));
  const isName = (line: string) => {
    if (holdsName && line === heading) return true;
    const bare = noAddresses(line);
    const spans = spansOf(bare);
    let from = 0;
    const cells: string[] = [];
    for (const s of spans) { cells.push(bare.slice(from, s.start)); from = s.end; }
    cells.push(bare.slice(from));
    return cells.flatMap((c) => c.split("|")).some((c) => { const cell = trimEnds(noMarks(c)); return names.has(words(spans.length > 0 ? withoutLabel(cell) : cell).text); });
  };
  const isCode = (line: string) => {
    const bare = noMarks(noAddresses(line));
    if (named(bare)) return true;
    return bare.split(/\s+/).filter(Boolean).length <= 4 && codes.some((c) => holds(words(bare), c));
  };
  return { name: isName, code: isCode, part: (line) => inName && line === heading };
}

/**
 * The place of the price at `offset`: the block from the product's own name line to the line after the price, and, where
 * the name is not the page's heading, the line before it ("New", "Used"). With the price before the name, from the line
 * before the price to the name. "" first or last: the text begins or ends there; empty lines aside.
 * null where no number with a currency mark stands there, or the name (or code) is not in reach.
 */
export const placeOf = (text: string, offset: number, identity: Identity): string | null => blockOf(text, offset, identity)?.place ?? null;

/** The place, and the line it hangs on: `up` full lines above the price's (below it where negative), the product's by `by`. */
export interface Block { place: string; up: number; by: "name" | "code" | "part" }
export function blockOf(text: string, offset: number, identity: Identity): Block | null {
  if (!(offset >= 0 && offset < text.length)) return null;
  const start = text.lastIndexOf("\n", offset - 1) + 1;
  const nextBreak = text.indexOf("\n", start);
  const end = nextBreak < 0 ? text.length : nextBreak;
  const raw = text.slice(start, end);
  const spans = spansOf(noAddresses(raw));
  const marked = spans.findIndex((s) => start + s.start <= offset && offset < start + s.end);
  if (marked < 0) return null;
  // Link addresses count for nothing, so what is looked through is wider than what is kept.
  const reach = MAX_PLACE * 20;
  const full = (l: string) => tidy(l) !== "";
  const above = text.slice(Math.max(0, start - reach), start).split("\n");
  if (start > reach) above.shift(); // cut in two
  const before = above.filter(full).slice(-MAX_LINES);
  const after = text.slice(end, end + reach).split("\n").filter(full).slice(0, MAX_LINES);
  const own = ownLine(identity, text);
  const named = (l: string) => own.name(l) || own.part(l);
  const line = (l: string) => kept(l, named(l), spansOf(noAddresses(l)));
  const price = kept(raw, named(raw), spans, marked);
  const fits = (lines: string[]) => { const place = lines.join("\n"); return place.length <= MAX_PLACE ? place : null; };

  const last = after[0] === undefined ? "" : line(after[0]);
  const kinds = ["name", "code", "part"] as const;
  for (const by of kinds) {
    const is = own[by];
    if (is(raw)) {
      const place = fits([before.length > 0 ? line(before.at(-1) as string) : "", price, last]);
      return place === null ? null : { place, up: 0, by };
    }
    const from = before.findLastIndex(is);
    if (from >= 0) {
      const name = before[from] as string;
      const top = isHeading(name) ? [] : [from > 0 ? line(before[from - 1] as string) : ""];
      const place = fits([...top, ...before.slice(from).map(line), price, last]);
      if (place !== null) return { place, up: before.length - from, by };
    }
  }
  for (const by of kinds) {
    const at = after.findIndex(own[by]);
    const place = at < 0 ? null : fits([before.length > 0 ? line(before.at(-1) as string) : "", price, ...after.slice(0, at + 1).map(line)]);
    if (place !== null) return { place, up: -1 - at, by };
  }
  return null;
}

/** The one price at the place: the same block, whole, of this product. */
export function priceAt(page: PageData, place: string | undefined, id: Identity, currency: string | undefined): Price | "none" | "two" {
  const block = (place ?? "").split("\n");
  const at = block.findIndex((l) => l.includes("#!"));
  if (at < 0 || block.filter((l) => l.includes("#!")).length > 1 || (place as string).length > MAX_PLACE) return "none";
  const fromTop = block[0] === "";
  const toEnd = block.at(-1) === "";
  const wanted = block.slice(fromTop ? 1 : 0, toEnd ? -1 : undefined);
  const price = at - (fromTop ? 1 : 0);
  const text = mainText(page);
  const own = ownLine(id, text);
  const named = (l: string) => own.name(l) || own.part(l);
  const lines = text.split("\n").filter((l) => tidy(l) !== "");
  const seen: string[] = [];
  const line = (i: number) => (seen[i] ??= kept(lines[i] as string, named(lines[i] as string), spansOf(noAddresses(lines[i] as string), currency)));

  const titled = sameName({ name: nameOf(page) }, id);
  let found: Price | undefined;
  const tops = fromTop ? Math.min(1, lines.length) : lines.length - wanted.length + 1;
  for (let i = 0; i < tops; i++) {
    if (i + wanted.length > lines.length || (toEnd && i + wanted.length !== lines.length)) continue;
    if (!wanted.every((l, j) => j === price || line(i + j) === l)) continue;
    const of = lines.slice(i, i + wanted.length);
    // A heading of some of the name's words ("Lumo") is any of its products': only where the title names this one.
    if (!of.some((l) => own.name(l) || own.code(l)) && !(of.some(own.part) && titled)) continue;
    // A block that begins with the name was saved at the page's heading, and is only there.
    if (!fromTop && price > 0 && own.name(of[0] as string) && !isHeading(of[0] as string) && !of.slice(1).some(own.name)) continue;
    const raw = of[price] as string;
    const spans = spansOf(noAddresses(raw), currency);
    const here = spans.filter((_s, k) => kept(raw, named(raw), spans, k) === wanted[price]);
    if (here.length === 0) continue;
    for (const { start, price: p } of here) {
      if (p === "doubt" || isStruck(raw, start)) return "none";
      if (found && differ(found, p)) return "two";
      found = p;
    }
  }
  return found ?? "none";
}

// ---- Whether words are of the product ----

export const wordList = (s: string) => s.replace(/[™®©℠]/g, " ").split(/[^\p{L}\p{M}\p{N}\p{S}#%.,/]+/u).map(foldName).filter((w) => w !== "");
/** Folded words run together, with the places where a word begins or ends: "WH-1000" is "WH 1000", and not part of "WH-10000". */
interface Words { text: string; edges: Set<number> }
function words(s: string): Words {
  const edges = new Set([0]);
  let text = "";
  for (const f of wordList(s)) {
    if (/\d$/.test(text) && /^\d/.test(f)) text += "_"; // "1 299" is not "1299"
    edges.add(text.length);
    text += f;
    edges.add(text.length);
  }
  return { text, edges };
}

// Scripts written without spaces, or with endings that hang on the word.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;
function holds(all: Words, part: Words): boolean {
  const p = part.text;
  if (p === "") return false;
  for (let i = all.text.indexOf(p); i >= 0; i = all.text.indexOf(p, i + 1)) {
    const edge = (at: number, ch: string) => all.edges.has(at) || UNSPACED.test(ch);
    if (edge(i, p[0] as string) && edge(i + p.length, p.at(-1) as string)) return true;
  }
  return false;
}

/** Whether a line holds its name, its GTIN or a manufacturer number long enough to mean something. */
function namedIn(id: Identity): (line: string) => boolean {
  const gtin = gtinKey(id.gtin);
  const mpn = mpnKey(id.mpn);
  const parts = [words(id.name), ...(mpn !== undefined && mpn.length >= (/\p{L}/u.test(mpn) ? 4 : 6) ? [words(id.mpn as string)] : [])];
  const digits = (s: string) => s.replace(/\D/g, "").replace(/^0+/, "");
  return (line) => {
    if (gtin !== undefined && [/\d{8,}/g, /\d(?:[ -]?\d){7,}/g].some((re) => [...line.matchAll(re)].some((m) => digits(m[0]) === gtin))) return true;
    const all = words(line);
    return parts.some((p) => holds(all, p));
  };
}

/** Its name or code stands in the title or the text, and no other product's code. */
export function onPage(id: Identity, page: PageData): boolean {
  const gtin = gtinKey(id.gtin);
  const labelled = gtinKey(labelledCode(page.whole) ?? undefined);
  if (gtin !== undefined && labelled !== undefined && labelled !== gtin) return false;
  return [page.title, nameOf(page), ...mainText(page).split("\n")].some(namedIn(id));
}

// What a title says of the product today, which is not its name.
const TODAY = new RegExp(
  "(?<!\\p{L})(?:in stock|low stock|only \\d+ left|auf lager|lieferbar|en stock|disponible|disponibile|em estoque|disponível|stokta|в наличии|" +
    "sold out|out of stock|unavailable|ausverkauft|vergriffen|épuisée?|indisponible|agotado|esaurito|esgotado|indisponível|tükendi|stokta yok|нет в наличии)(?!\\p{L})|在庫あり|売り切れ|在庫切れ|재고 ?있음|품절|有货|缺货",
  "giu",
);
const PERCENT = "(?:%\\s?\\d+(?:[.,]\\d+)?|\\d+(?:[.,]\\d+)?\\s?%)";
const OFF = new RegExp(
  `(?:save|sale|spare|sparen)\\s+(?:up to\\s+)?${PERCENT}|[-–−]\\s?${PERCENT}(?:\\s*(?:off|rabatt|indirim))?|${PERCENT}\\s*(?:off|rabatt|reduziert|de réduction|de descuento|di sconto|de desconto|indirim(?:li)?|скидк[аиу]|オフ|할인|折扣)(?!\\p{L})`, "giu",
);
const REVIEWED = new RegExp(`^\\((?=.*\\p{Nd})(?=.*(?:${REVIEWS})(?!\\p{L}))(?:[^\\p{L}]|(?<!\\p{L})(?:${REVIEWS}|${RATED})(?!\\p{L}))+\\)$`, "iu"); // "(12 reviews)"
const SEGMENTS = /\s+[|–—·•»-]\s+|\s*\|\s*/;
const trimEnds = (s: string) => tidy(s.replace(/\(\s*\)/g, " ")).replace(/^[\s,:;–-]+|[\s,:;–-]+$/g, "");
/** "Desk Lamp now" → "Desk Lamp": the label went with its price. */
function withoutLabel(s: string): string {
  let left = s;
  for (let m = /^(.+?)\s+(\p{L}+)$/u.exec(left); m; m = /^(.+?)\s+(\p{L}+)$/u.exec(left)) {
    const p = parsePrice(`${m[2]} £5`);
    if (!p || p === "doubt") break;
    left = trimEnds(m[1] as string);
  }
  return left;
}

/** The product's name in the page's title: without a price, its stock, a discount, a count of reviews, and the shop's name at an end. */
export function nameOf(page: PageData): string {
  const host = hostOf(page.url) ?? "";
  const labels = host.split(".");
  const shop = [host, ...(labels.length > 1 ? labels.slice(0, -1) : labels)].map(foldName).filter((l) => l !== "");
  const isShop = (p: string | undefined) => shop.includes(foldName(p));
  const likeShop = (p: string | undefined) => shop.some((l) => { const f = foldName(p); return f.length >= 4 && l.length >= 4 && (l.includes(f) || f.includes(l)); });

  let parts = page.title.slice(0, 1000).replace(/^\s*\(\d+\)/, "").replace(OFF, " ").replace(/\([^()]{1,60}\)/g, (m) => (REVIEWED.test(m) ? " " : m)).split(SEGMENTS).map((part) => {
    let left = part;
    const spans = spansOf(part);
    for (const s of [...spans].reverse()) left = `${left.slice(0, s.start)} ${left.slice(s.end)}`;
    left = trimEnds(left.replace(TODAY, " "));
    return spans.length > 0 ? withoutLabel(left) : left;
  }).filter((p) => foldName(p) !== "");
  if (parts.length > 1) {
    if (isShop(parts.at(-1))) parts = parts.slice(0, -1);
    else if (isShop(parts[0])) parts = parts.slice(1);
    else if (likeShop(parts.at(-1))) parts = parts.slice(0, -1);
  }
  return parts.join(" ");
}
