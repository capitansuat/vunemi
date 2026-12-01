/**
 * Whether a page bears out a price a model has quoted from it. The worst outcome is a wrong number, so the number must be
 * the product's by the rule of the saved place (place.ts), with no other price between its name and it, and the words
 * beside it must all be ones known to leave it the price one pays now. Anything else is no answer.
 */

import { finder } from "./finder.js";
import { findPrices, parsePrice, type Price, type PriceSpan } from "./money.js";
import { blockOf, cents, isHeading, noAddresses, noMarks, tidy, wordList, type Block } from "./place.js";
import * as roles from "./roles.js";
import { foldChars, type Role } from "./roles.js";
import type { Identity, PriceReading } from "./types.js";

export interface Quoted { kind: "price"; words: string; price: number; currency: string; stock: "in" | "out" | "unknown" }
export type Last = { price: number | null; currency: string };

const MAX_LINE = 2_000;
const MAX_OCCURRENCES = 60;
const LABELS = 3; // lines above a number that may say what it is
const AHEAD = 6; // lines below it that may hold the price it was struck out for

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
    else if (/[*`]|\p{Cf}/u.test(ch)) continue;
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
    if (!this.read.has(r)) { this.read.add(r); if (/\p{Nd}/u.test(row.text)) row.spans = findPrices(row.text, this.currency === undefined ? {} : { currency: this.currency }); }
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
      (this.spans(r) ?? []).forEach((s, k) => { if (at + s.start >= start && at + s.end <= end) out.push({ r, k }); });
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
    const before = row.text.slice(prev?.end ?? 0, own.start);
    const after = row.text.slice(own.end, next?.start ?? row.text.length);
    const bar = after.indexOf("|");
    return { before: before.slice(before.lastIndexOf("|") + 1), after: bar < 0 ? after : after.slice(0, bar), next: next !== undefined && bar < 0 };
  }
  private line = (r: number) => this.clean((this.rows[r] as Row).text);

  /** What a number is by its own words, or by a label above it; "words" where that cannot be told. */
  private kind(r: number, k: number, top: number): Role | "neutral" | "words" {
    const { before, after, next } = this.clause(r, k);
    if ((/~~\s*$/.test(before) && /^\s*~~/.test(after)) || /\d\s*[x×]\s*$/iu.test(before) || /^\s*\/\s*[\p{L}\d]/u.test(after)) return /~~/.test(before) ? "old" : "part";
    const [b, a] = [this.clean(before), this.clean(after)];
    const role = roles.roleBefore(b) ?? (next && roles.roleAfter(a) !== "part" ? undefined : roles.roleAfter(a));
    if (role) return role;
    if (!this.neutral(b, next ? a.replace(roles.NEXT_LABEL, " ") : a)) return "words";
    if (k === 0 && b === "") for (let up = r - 1; up > top && up >= r - LABELS; up--) {
      if (this.spans(up)?.length !== 0) break;
      const l = this.line(up);
      if (this.neutralLine(l)) continue;
      return roles.isRoleLine(l) ? (roles.roleBefore(l) ?? "words") : "neutral";
    }
    return "neutral";
  }
  /** Whether a number in another role is as it should be beside the price: an old one higher, a saving or a part lower. */
  private fits(role: Role, s: PriceSpan, price: number): boolean {
    return s.price === "doubt" || (role === "old" ? cents(s.price.amount) > cents(price) : cents(s.price.amount) < cents(price));
  }
  private equal = (s: PriceSpan, price: number) => s.price !== "doubt" && cents(s.price.amount) === cents(price);

  // ---- The price ----

  /** The block of the product that this number is the price of, or null. */
  judge(r: number, k: number): Block | null {
    const row = this.rows[r] as Row;
    const span = this.span(r, k);
    if (span.price === "doubt") return null;
    const price = span.price.amount;

    const { before, after, next } = this.clause(r, k);
    const [b, a] = [this.clean(before), this.clean(after)];
    if (!this.neutral(b, next ? a.replace(roles.NEXT_LABEL, " ") : a)) return null;
    if (next) { const kind = this.kind(r, k + 1, r); if (kind === "neutral" ? !this.equal(this.span(r, k + 1), price) : kind === "words" || !this.fits(kind, this.span(r, k + 1), price)) return null; }
    // Pounds on this line and pence on the next.
    const rest = this.view.slice(row.start + span.end, row.start + span.end + 60);
    if (!/[.,]\d{2}\D*$/.test(row.text.slice(span.start, span.end)) && /^[^\S\n]*\n\s*(?:[.,]\s*)?\d{2,3}[^\S\n]*(?:\n|$)/.test(rest)) return null;
    if (r + 1 < this.rows.length && this.spans(r + 1)?.length === 0 && roles.isSuffixLine(this.line(r + 1))) return null;

    const block = blockOf(this.text, row.start + span.start, this.id);
    // A heading of one of the name's words is the brand as likely as the product.
    if (!block || (block.by === "part" && wordList(noMarks((this.rows[r - block.up] as Row).text)).length < 2)) return null;
    const anchor = r - block.up;
    if (block.up < 0 ? !this.beforeName(r, k, anchor) : !this.clear(r, k, anchor, price)) return null;
    return this.laterPrice(r, k, price) ? null : block;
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
    // Other prices stand right before it, as its old price or the saving; with no other words between.
    for (let i = top; i <= r; i++) {
      const spans = this.spans(i) as PriceSpan[];
      if (spans.length === 0) { const l = this.line(i); if (!this.neutralLine(l) && !roles.isRoleLine(l)) return false; }
      for (let j = 0; j < (i === r ? k : spans.length); j++) {
        const [s, kind] = [spans[j] as PriceSpan, this.kind(i, j, anchor)];
        if (kind === "neutral" ? !this.equal(s, price) : kind === "words" || kind === "part" || !this.fits(kind, s, price)) return false;
      }
    }
    if (k === 0) for (let up = r - 1; up > anchor && up >= r - LABELS && this.spans(up)?.length === 0; up--) {
      const l = this.line(up);
      if (roles.isRoleLine(l) || roles.ROLE_PHRASE.test(l)) return false;
    }
    const name = this.rows[anchor] as Row;
    return anchor === 0 || isHeading(name.text) || this.spans(anchor - 1)?.length !== 0 || !roles.isRoleLine(this.line(anchor - 1));
  }

  /** Whether a line is where something else begins, or says the product is sold out. */
  private begins(r: number): boolean {
    const text = (this.rows[r] as Row).text;
    if (/^\s*#{1,6}\s/.test(text)) return true;
    // Nothing but links, pictures aside; links within the page are no other thing. (Addresses are blank here.)
    const raw = this.text.slice((this.rows[r] as Row).start, (this.rows[r] as Row).start + text.length);
    if (raw.length <= MAX_LINE && /(?<!!)\[[^\]]*\]\((?!#)|\]\((?!#)[^)]*\)\s*\]\(/.test(raw) && !/[\p{L}\p{N}]/u.test(raw.replace(/\[?!?\[[^\]]*\]\([^)]*\)(?:\]\([^)]*\))?/g, " "))) return true;
    const folded = tidy(foldChars(noMarks(text)).replace(/[^\p{L}\p{M}\p{N}]+/gu, " "));
    return roles.SOLD_OUT.test(folded) || roles.OTHERS.test(folded);
  }

  /** Whether a number soon after could be the price this one was struck out for. */
  private laterPrice(r: number, k: number, price: number): boolean {
    for (let i = r; i <= r + AHEAD && i < this.rows.length; i++) {
      const spans = this.spans(i);
      if (spans === undefined) return false;
      if (spans.length === 0 && i > r) { const l = this.line(i); if (!this.neutralLine(l) && !roles.isRoleLine(l)) return false; }
      for (let j = i === r ? k + 1 : 0; j < spans.length; j++) {
        const [s, kind] = [spans[j] as PriceSpan, this.kind(i, j, r)];
        if (kind === "words") return false;
        if (kind === "neutral" ? !this.equal(s, price) : kind === "old" && !this.fits(kind, s, price)) return true;
      }
    }
    return false;
  }

  /** Whether the block says the product can be bought, and nothing that it cannot. */
  inStock(r: number, block: Block): boolean {
    const [from, to] = [Math.max(0, Math.min(r, r - block.up)), Math.min(this.rows.length - 1, Math.max(r + 1, r - block.up))];
    const text = this.rows.slice(from, to + 1).map((x) => tidy(foldChars(noMarks(x.text)).replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")));
    return text.some((l) => roles.IN_STOCK.test(l)) && !text.some((l) => roles.NOT_IN.test(l));
  }
}
