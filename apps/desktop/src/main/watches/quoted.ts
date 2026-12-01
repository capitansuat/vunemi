/**
 * Whether a page bears out a price a model has quoted from it. The worst outcome is a wrong number, so the number must be
 * the product's by the rule of the saved place (place.ts), with no other price between its name and it, and the words
 * beside it must all be ones known to leave it the price one pays now. Anything else is no answer.
 */

import { finder } from "./finder.js";
import { findPrices, parsePrice, type Price, type PriceSpan } from "./money.js";
import { blockOf, cents, isHeading, isStruck, noAddresses, noMarks, RATED, REVIEWS, tidy, wordList, type Block } from "./place.js";
import * as roles from "./roles.js";
import { foldChars, type Role } from "./roles.js";
import type { Identity, PriceReading } from "./types.js";

export interface Quoted { kind: "price"; words: string; price: number; currency: string; stock: "in" | "out" | "unknown" }
export type Last = { price: number | null; currency: string };

const MAX_LINE = 2_000;
const MAX_OCCURRENCES = 60;
const LABELS = 3; // lines above a number that may say what it is
const AHEAD = 6; // lines below it that may hold the price it was struck out for, or say it is sold out
const SHORT = 40;

/** The text without its addresses, as long as it was: a price or a name in an address is none of the page's. */
export const withoutAddresses = (text: string): string =>
  text.split("\n").map((l) => noAddresses(l).replace(/(?:https?:\/\/|www\.)\S+/gi, (m) => " ".repeat(m.length))).join("\n");

/** Text as a quote is compared: case, accents, spacing, quote marks, bold and invisible characters aside; with where each character stood. */
export function comparable(text: string): { text: string; at: number[] } {
  const folded = foldChars(text);
  const at: number[] = [];
  let out = "";
  let last = "";
  for (let i = 0; i < folded.length; i++) {
    let ch = folded[i] as string;
    if (/\s/.test(ch)) ch = " ";
    else if (/[*`]|\p{Cf}/u.test(ch) || (ch === "~" && (folded[i - 1] === "~" || folded[i + 1] === "~"))) continue;
    else if (/[‘’ʼ]/.test(ch)) ch = "'";
    else if (/[“”„]/.test(ch)) ch = '"';
    else if (ch === "<") ch = "‹"; // as the model was shown it
    if ((ch === " " || ch === "]") && last === ch) continue;
    last = ch;
    out += ch;
    at.push(i);
  }
  return { text: out, at };
}

/** A line's words alone, in folded form. */
const folded = (s: string) => tidy(foldChars(noMarks(s)).replace(/[^\p{L}\p{M}\p{N}]+/gu, " "));
const RATING_WORDS = new RegExp(`(?<!\\p{L})(?:${foldChars(REVIEWS)}|${foldChars(RATED)}|k)(?!\\p{L})`, "gu");
/** Whether words are of ratings and reviews only. */
const isRating = (l: string) => /\p{N}|\p{L}/u.test(l) && !/\p{L}/u.test(l.replace(roles.REVIEW_LINK, " ").replace(RATING_WORDS, " ").replace(/(?<=\p{N})k(?!\p{L})/gu, ""));

interface Row { start: number; text: string; spans: PriceSpan[] }

/** The quoted price as a reading, with its place; null where the page does not bear it out. `sent`: what of the page the model was shown. */
export function priceOnPage(a: Quoted, q: { identity: Identity; last?: Last | undefined; text: string }, sent: string): { reading: PriceReading; place: string } | null {
  const known = (q.identity.currency || q.last?.currency || "").toUpperCase() || undefined;
  const currency = currencyOf(a.currency, known);
  if (currency === undefined || (known !== undefined && currency !== known)) return null;
  const quote = comparable(a.words).text.trim();
  if (quote.length < 2 || quote.length > 300 || !comparable(sent).text.includes(quote)) return null;

  const view = withoutAddresses(q.text);
  const page = comparable(view);
  const look = new Look(q.text, view, q.identity, known);
  const isIt = (p: Price | "doubt") => p !== "doubt" && p.currency === currency && cents(p.amount) === cents(a.price);

  let best: { block: Block; stock: "in" | "unknown" } | undefined;
  let seen = 0;
  for (let i = page.text.indexOf(quote); i >= 0 && ++seen <= MAX_OCCURRENCES; i = page.text.indexOf(quote, i + 1)) {
    const [start, end] = [page.at[i] as number, (page.at[i + quote.length - 1] as number) + 1];
    const [hit, ...more] = look.within(start, end).filter(({ r, k }) => isIt(look.span(r, k).price));
    if (!hit || more.length > 0) continue;
    const block = look.judge(hit.r, hit.k);
    // Of several the one after the product's name, and nearest to it.
    const rank = (b: Block) => (b.up >= 0 ? b.up : 1_000 - b.up);
    if (block && (!best || rank(block) < rank(best.block))) best = { block, stock: look.inStock(hit.r, block) ? "in" : "unknown" };
    if (best && rank(best.block) <= 1) break;
  }
  if (!best) return null;
  return { reading: { price: cents(a.price) / 100, currency, stock: a.stock === "in" ? best.stock : "unknown" }, place: best.block.place };
}

/** "GBP", "gbp" or "£" as a code; `known` settles a sign that several currencies share. */
function currencyOf(x: string, known: string | undefined): string | undefined {
  if (x.length > 8 || !/[\p{L}\p{Sc}]/u.test(x)) return undefined;
  const p = parsePrice(`1 ${/^[a-z]{3}$/.test(x) ? x.toUpperCase() : x}`, known === undefined ? {} : { currency: known });
  return p && p !== "doubt" ? p.currency : undefined;
}

const SUFFIX = "(?:€|₺|₽|TL|円|원|元|zł|kr)";
/**
 * A line as findPrices tells its numbers apart, as long as it was: "499,00 € 349,00 €" where every mark follows its
 * number; "£349.00 + £4.95 delivery", whose "+" adds another cost; and a price written against its label ("Цена 34 900 ₽",
 * "税込34,900円") or the next one ("£349.00Current price"). What the words say is judged elsewhere, on the line itself.
 */
function plainMarks(line: string): string {
  let out = line.replace(/\+(?=\s*(?:free\s|[^\p{L}\p{Nd}]{0,3}\p{Nd}[\p{Nd}.,]*\s?(?:€|TL|₽)?\s*)(?:delivery|shipping|postage|versand|livraison|env[ií]o|spedizione|frete|kargo)(?!\p{L}))/giu, " ");
  out = out.replace(/(?<=(?:price|preis|prix|precio|prezzo|preço|fiyatı?|цена)) (?=\p{Nd})/giu, ":").replace(/(?:(?<=税)込|(?<=[価价])格|(?<=特)価|(?<=[售现])价)(?=\p{Nd})/gu, " ");
  out = out.replace(/(?<=[£$€₺]\s?\p{Nd}[\p{Nd}.,]{0,12}[.,]\p{Nd}{2})\p{Lu}(?=\p{Ll})/gu, " ");
  if (!new RegExp(`${SUFFIX}\\s?\\p{Nd}`, "u").test(out.replace(new RegExp(`\\p{Nd}\\s?${SUFFIX}`, "gu"), "0"))) out = out.replace(new RegExp(`(?<=\\p{Nd}\\s?${SUFFIX})\\s(?=\\p{Nd})`, "gu"), ";");
  return out;
}

/** A page's lines, and what a number on one of them is. */
class Look {
  private rows: Row[] = [];
  private names: RegExp[];

  constructor(private text: string, private view: string, private id: Identity, private currency: string | undefined) {
    let start = 0;
    for (const raw of text.split("\n")) {
      if (tidy(raw) !== "") this.rows.push({ start, text: view.slice(start, start + raw.length), spans: [] });
      start += raw.length + 1;
    }
    this.names = [...(id.brand ? [finder(`${id.brand} ${id.name}`)] : []), finder(id.name)].filter((f) => f !== null);
  }

  private read = new Set<number>();
  /** The prices of a line; of one too long to be a line of a page, undefined. */
  private spans(r: number): PriceSpan[] | undefined {
    const row = this.rows[r] as Row;
    if (row.text.length > MAX_LINE) return undefined;
    if (!this.read.has(r)) { this.read.add(r); if (/\p{Nd}/u.test(row.text)) row.spans = findPrices(plainMarks(row.text), this.currency === undefined ? {} : { currency: this.currency }); }
    return row.spans;
  }
  span = (r: number, k: number): PriceSpan => (this.rows[r] as Row).spans[k] as PriceSpan;

  /** The prices that stand whole between two places. Each is read with its whole line: "£49" of "£499" or of "12 x £49" is none. */
  within(start: number, end: number): { r: number; k: number }[] {
    let [lo, hi] = [0, this.rows.length];
    while (lo < hi) { const mid = (lo + hi) >> 1; if ((this.rows[mid] as Row).start + (this.rows[mid] as Row).text.length <= start) lo = mid + 1; else hi = mid; }
    const out: { r: number; k: number }[] = [];
    for (let r = lo; r < this.rows.length && (this.rows[r] as Row).start < end; r++) {
      const at = (this.rows[r] as Row).start;
      const text = (this.rows[r] as Row).text;
      (this.spans(r) ?? []).forEach((s, k) => {
        // All of its digits, and a mark of its currency: "$349.00 USD" is quoted as "$349.00" too.
        const [from, to] = [Math.max(at + s.start, start) - at, Math.min(at + s.end, end) - at];
        const rest = text.slice(s.start, from) + text.slice(to, s.end);
        if (from < to && !/\p{Nd}/u.test(rest) && /[^\p{Nd}\s.,'’–—-]/u.test(text.slice(from, to))) out.push({ r, k });
      });
    }
    return out;
  }

  // ---- Words ----

  /** Words in folded form, without the product's name, a percentage off and punctuation. */
  private clean(s: string): string {
    let out = foldChars(noMarks(s));
    for (const n of this.names) out = out.replace(n, " ");
    return tidy(out.replace(roles.PERCENT_OFF, " ").replace(/[^\p{L}\p{M}\p{N}\p{Sc}%]+/gu, " "));
  }
  /** Words that leave a number the price, and nothing else. */
  private neutral(before: string, after = ""): boolean {
    const p = parsePrice(`${before.replace(roles.BEFORE_PRICE, " ")} £5 ${after.replace(roles.AFTER_PRICE, " ")}`);
    return p !== null && p !== "doubt";
  }
  private neutralLine = (l: string) => this.neutral(l) || this.neutral("", l);
  /** A number's own words: from the line's start, the price before it or a "|", to the next. `next`: the words after end at a price. */
  private clause(r: number, k: number): { before: string; after: string; next: boolean } {
    const row = this.rows[r] as Row;
    const [own, prev, next] = [row.spans[k] as PriceSpan, row.spans[k - 1], row.spans[k + 1]];
    let before = row.text.slice(prev?.end ?? 0, own.start);
    const after = row.text.slice(own.end, next?.start ?? row.text.length);
    const bar = after.indexOf("|");
    if (before.includes("|")) {
      // In a table the cell before is the label.
      const cells = before.split("|");
      const own = cells.pop() as string;
      before = own.trim() !== "" ? own : (cells.slice(prev ? 1 : 0).findLast((c) => c.trim() !== "") ?? "");
    }
    return { before, after: bar < 0 ? after : after.slice(0, bar), next: next !== undefined && bar < 0 };
  }
  private line = (r: number) => this.clean((this.rows[r] as Row).text);

  /** What a number is by its own words, or by a label above it; "words" where that cannot be told. */
  private kind(r: number, k: number, top: number): Role | "neutral" | "words" {
    const { before, after, next } = this.clause(r, k);
    const row = this.rows[r] as Row;
    if (isStruck(row.text, (row.spans[k] as PriceSpan).start)) return "old";
    if (/\d\s*[x×]\s*$/iu.test(before) || /^\s*\/\s*[\p{L}\d]/u.test(after)) return "part";
    const [b, a] = [this.clean(before), this.clean(after)];
    const own = roles.roleBefore(b);
    if (own) return own;
    // Free of charge is no cost of its own.
    const tail = roles.roleAfter(tidy(a.replace(roles.AFTER_PRICE, (m) => (/\p{L}/u.test(m) ? " . " : " "))));
    if (tail && !(next && tail === "old")) return tail;
    if (!this.neutral(b, next ? a.replace(roles.NEXT_LABEL, " ") : a)) return "words";
    if (k === 0 && b === "") for (let up = r - 1; up > top && up >= r - LABELS; up--) {
      if (this.spans(up)?.length !== 0) break;
      const l = this.line(up);
      if (this.neutralLine(l)) continue;
      return roles.isRoleLine(l) ? (roles.roleBefore(l) ?? "words") : "neutral";
    }
    return "neutral";
  }
  /** Whether a number in another role is as it should be beside the price: an old one higher, a saving or a part lower, another cost much lower. */
  private fits(role: Role, r: number, k: number, price: number): boolean {
    const s = this.span(r, k);
    if (s.price === "doubt") return true;
    const [its, own] = [cents(s.price.amount), cents(price)];
    if (role === "old") return its > own;
    if (role === "total") return its >= own;
    if (role === "aside") return its * 10 <= own * 3 || roles.isThreshold(this.clean(this.clause(r, k).before));
    return its < own;
  }
  private equal = (s: PriceSpan, price: number) => s.price !== "doubt" && cents(s.price.amount) === cents(price);

  // ---- The price ----

  /** The block of the product that this number is the price of, or null. */
  judge(r: number, k: number): Block | null {
    const row = this.rows[r] as Row;
    const span = this.span(r, k);
    if (span.price === "doubt") return null;
    const price = span.price.amount;

    if (isStruck(row.text, span.start)) return null;
    const { before, after, next } = this.clause(r, k);
    const [b, a] = [this.clean(before), this.clean(after)];
    if (!this.neutral(b, next ? a.replace(roles.NEXT_LABEL, " ") : a)) return null;
    if (next) { const kind = this.kind(r, k + 1, r); if (kind === "neutral" ? !this.equal(this.span(r, k + 1), price) : kind === "words" || !this.fits(kind, r, k + 1, price)) return null; }
    // Pounds on this line and pence on the next.
    const rest = this.view.slice(row.start + span.end, row.start + span.end + 60);
    if (!/[.,]\d{2}\D*$/.test(row.text.slice(span.start, span.end)) && /^[^\S\n]*\n\s*(?:[.,]\s*)?\d{2,3}[^\S\n]*(?:\n|$)/.test(rest)) return null;
    if (after.trim() === "" && r + 1 < this.rows.length) {
      const other = this.spans(r + 1)?.[0]; // its label comes before it
      const below = this.clean((this.rows[r + 1] as Row).text.slice(0, other?.start ?? SHORT));
      if (roles.isTailOfOther(below) || (!other && roles.isSuffixLine(below))) return null;
    }

    const block = blockOf(this.text, row.start + span.start, this.id);
    // A heading of some of the name's words is as likely its brand or its range, unless the brand is all it lacks.
    if (!block || (block.by === "part" && !this.allButBrand((this.rows[r - block.up] as Row).text))) return null;
    const anchor = r - block.up;
    if (block.up < 0 ? !this.beforeName(r, k, anchor) : !this.clear(r, k, anchor, price)) return null;
    return this.laterPrice(r, k, price, anchor) ? null : block;
  }

  private allButBrand(heading: string): boolean {
    const [its, name] = [[...wordList(this.id.brand ?? ""), ...wordList(noMarks(heading))], wordList(this.id.name)];
    return this.id.brand !== undefined && its.length === name.length && name.every((w) => its.includes(w));
  }

  /** Whether the number stands right above the name, as a price that is no other product's. */
  private beforeName(r: number, k: number, anchor: number): boolean {
    if (anchor !== r + 1 || k > 0) return false;
    if (r > 0 && (this.spans(r - 1)?.length !== 0 || !this.neutralLine(this.line(r - 1)))) return false;
    for (let i = r; i <= r + AHEAD && i < this.rows.length; i++) if (this.spans(i)?.length !== (i === r ? 1 : 0)) return false;
    return true;
  }

  /** Whether nothing between the name's line and the number says the number is another's, or another thing. */
  private clear(r: number, k: number, anchor: number, price: number): boolean {
    let top = r; // the first line with another price
    for (let i = anchor; i < r; i++) {
      const spans = this.spans(i);
      if (spans === undefined) return false;
      if (spans.length > 0) top = Math.min(top, i);
      if (i > anchor && this.begins(i)) return false;
    }
    if (this.inOther(anchor, r, k)) return false;
    // Other prices stand right before it, as its old price or the saving; with no other words between.
    const old = this.oldAmounts(top, r);
    const pix = r + 1 < this.rows.length && this.spans(r + 1)?.length === 0 && /^(?:a vista )?no pix$/.test(this.line(r + 1));
    for (let i = top; i <= r; i++) {
      const spans = this.spans(i) as PriceSpan[];
      if (spans.length === 0) { const l = this.line(i); if (!this.neutralLine(l) && !roles.isRoleLine(l)) return false; }
      for (let j = 0; j < (i === r ? k : spans.length); j++) {
        const [s, kind] = [spans[j] as PriceSpan, this.kind(i, j, anchor)];
        if (kind === "neutral" ? !this.equal(s, price) && !(s.price !== "doubt" && s.price.amount > price && (pix || old.has(cents(s.price.amount)))) : (kind !== "old" && kind !== "save") || !this.fits(kind, i, j, price)) return false;
      }
    }
    if (k === 0) for (let up = r - 1; up > anchor && up >= r - LABELS && this.spans(up)?.length === 0; up--) {
      const l = this.line(up);
      if (roles.isRoleLine(l) || roles.ROLE_PHRASE.test(l)) return false;
      if (up === r - 1 && tidy((this.rows[up] as Row).text).length <= SHORT && roles.isLabelOfOther(l)) return false;
    }
    const name = this.rows[anchor] as Row;
    return anchor === 0 || isHeading(name.text) || this.spans(anchor - 1)?.length !== 0 || !roles.isRoleLine(this.line(anchor - 1));
  }

  /** The amounts a label calls old, on these lines: the same amount without one is old too. */
  private oldAmounts(from: number, to: number): Set<number> {
    const out = new Set<number>();
    for (let i = from; i <= to && i < this.rows.length; i++) (this.spans(i) ?? []).forEach((s, j) => { if (s.price !== "doubt" && this.kind(i, j, from - 1) === "old") out.add(cents(s.price.amount)); });
    return out;
  }

  private raw = (r: number) => { const row = this.rows[r] as Row; return this.text.slice(row.start, row.start + row.text.length); };
  /** Words of their own: no label, no rating, not the product's name or brand. */
  private ownWords(s: string): boolean {
    const l = this.clean(s);
    return /\p{L}/u.test(l) && !this.neutralLine(l) && !roles.isRoleLine(l) && !this.isBrand(l) && !isRating(l);
  }
  private isBrand(l: string): boolean {
    const words = wordList(l).join(" ");
    return words !== "" && (words === wordList(this.id.brand ?? "").join(" ") || words === wordList(this.id.name)[0]);
  }

  /** Whether the number is inside a link that holds more than it, or a list item of its own words, after the name's line. */
  private inOther(anchor: number, r: number, k: number): boolean {
    const row = this.rows[r] as Row;
    let open = 0;
    const scan = (s: string) => { for (const ch of s) open = ch === "[" ? open + 1 : ch === "]" ? open - 1 : open; };
    for (let i = anchor; i < r; i++) {
      const raw = this.raw(i);
      open = Math.max(0, open);
      scan(raw.replace(/\]\([^()\s]*(?:\([^()\s]*\)[^()\s]*)?\)/g, "]"));
      if (i > anchor && open < 0) return true; // a link ends that began nowhere
    }
    const at = this.span(r, k).start;
    const raw = this.raw(r);
    scan(raw.slice(0, at).replace(/\]\([^()\s]*(?:\([^()\s]*\)[^()\s]*)?\)/g, "]"));
    if (open !== 0) return true;
    scan(raw.slice(at).replace(/\]\([^()\s]*(?:\([^()\s]*\)[^()\s]*)?\)/g, "]"));
    if (open < 0) return true;
    const item = /^\s*(?:[-*+]|\d+\.)\s/;
    if (item.test(row.text) || /^\s{2,}/.test(row.text)) for (let i = anchor + 1; i < r; i++) if (item.test((this.rows[i] as Row).text) && this.ownWords((this.rows[i] as Row).text)) return true;
    return false;
  }

  /** Whether a line is where something else begins, or says the product is sold out or has no price. */
  private begins(r: number): boolean {
    const text = (this.rows[r] as Row).text;
    if (this.stops(r) || this.isBuyLine(r)) return true;
    if (/^\s*(?:[-*+]\s+)?\*\*[^*]+\*\*\s*$/.test(text) && this.ownWords(text)) return true;
    const l = folded(text);
    return roles.SOLD_OUT.test(l) || roles.NO_PRICE.test(l);
  }
  private isBuyLine = (r: number) => roles.isBuyLine(folded((this.rows[r] as Row).text));
  /** Where other products begin. */
  private stops(r: number): boolean {
    const text = (this.rows[r] as Row).text;
    const l = folded(text);
    if (/(?:^|\[)\s*#{1,6}\s/.test(text.replace(/^\s*[-*+]\s+/, "")) && !(l !== "" && this.neutralLine(this.line(r)) && !text.includes("["))) return true;
    return roles.OTHERS.test(l) || this.isLinkLine(r);
  }
  /** Nothing but links to other things: not within the page, to a picture, the brand, its shop or reviews. Pictures aside. */
  private isLinkLine(r: number): boolean {
    const raw = this.raw(r);
    if (raw.length > MAX_LINE) return true;
    const links = [...raw.matchAll(/(?<!!)\[((?:!?\[[^\]]*\]\([^()\s]*\)|[^\][])*)\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)?)\)/g)];
    if (links.length === 0) return false;
    let rest = raw;
    for (const l of links) rest = rest.replace(l[0], " ");
    if (/[\p{L}\p{N}]/u.test(rest.replace(/!\[[^\]]*\]\([^()\s]*\)/g, " "))) return false;
    return links.some(([, words = "", to = ""]) => {
      const l = this.clean(words.replace(/\]\([^()\s]*\)/g, "]"));
      return !(to.includes("#") || /\.(?:jpe?g|png|webp|gif|avif|svg)(?:\?.*)?$/i.test(to) || this.isBrand(l) || roles.VISIT_STORE.test(folded(words)) || isRating(l));
    });
  }

  /** Whether a number soon after could be the price this one was struck out for, or is another variant's. */
  private laterPrice(r: number, k: number, price: number, anchor: number): boolean {
    const end = (i: number) => Math.min(i + AHEAD, this.rows.length - 1);
    let last = end(r);
    const old = this.oldAmounts(r, last);
    // After a buy button it is another product's or an extra's, but for variants and sellers: each has a line of its own above, or a button.
    const variant = r - 1 > anchor && this.spans(r - 1)?.length === 0 && this.ownWords((this.rows[r - 1] as Row).text);
    let bought = false;
    for (let i = r; i <= last; i++) {
      if (i > r && this.stops(i)) return false;
      if (i > r && !bought && this.isBuyLine(i)) { bought = true; last = end(i); }
      const spans = this.spans(i) ?? [];
      for (let j = i === r ? k + 1 : 0; j < spans.length; j++) {
        const s = spans[j] as PriceSpan;
        const kind = this.kind(i, j, r);
        if (this.equal(s, price)) continue;
        if (kind === "words" && s.price === "doubt") continue;
        if (kind === "neutral" && s.price !== "doubt" && s.price.amount > price && old.has(cents(s.price.amount))) continue;
        if (bought) {
          if (kind !== "neutral") continue;
          if (variant) return true;
          for (let b = i + 1; b <= end(i) && !this.stops(b); b++) if (this.isBuyLine(b)) return true;
          continue;
        }
        if (kind === "words" || kind === "neutral" || !this.fits(kind, i, j, price)) return true;
      }
    }
    return false;
  }

  /** Whether the block says the product can be bought, and nothing that it cannot. */
  inStock(r: number, block: Block): boolean {
    const [from, to] = [Math.max(0, Math.min(r, r - block.up)), Math.min(this.rows.length - 1, Math.max(r + 1, r - block.up))];
    const pieces = (i: number) => {
      const row = this.rows[i] as Row;
      let text = row.text;
      for (const s of [...(this.spans(i) ?? [])].reverse()) text = `${text.slice(0, s.start)}|${text.slice(s.end)}`;
      return text.split("|").map(folded);
    };
    let says = false;
    for (let i = from; i <= to; i++) if (pieces(i).some(roles.isInStock)) says = true;
    for (let i = from; i <= Math.min(to + AHEAD, this.rows.length - 1); i++) if (roles.NOT_IN.test(folded((this.rows[i] as Row).text))) return false;
    return says;
  }
}
