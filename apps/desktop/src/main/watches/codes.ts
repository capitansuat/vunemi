// Codes and names of products, compared: GTINs, manufacturer numbers, skus, folded names, and the labelled code in a page's text.

import type { Identity } from "./types.js";

export const MAX_NAME = 500;
export const MAX_CODE = 64;
const MAX_TEXT = 2_000_000;

// ---- Comparing words and codes ----

// What shops write where they have no code.
const PLACEHOLDERS = new Set(
  "na none null undefined unknown notapplicable doesnotapply notavailable nil no tbd tba mpn sku gtin ean upc brand default other generic unbranded nobrand noname yok markasız markasiz belirtilmemiş diğer diger".split(" "),
);
export const isPlaceholder = (s: string) => PLACEHOLDERS.has(s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")) || !/[\p{L}1-9]/u.test(s);

const lower = (s: string) => s.toLowerCase().replace(/ı/g, "i").normalize("NFKD").replace(/(?<=\p{Script=Latin}[̀-ͯ]{0,4})[̀-ͯ]/gu, "").normalize("NFC");

// Case, accents, Turkish i/ı, spaces and punctuation aside. What tells two products apart stays: "Q24+" is not "Q24",
// "Watch ♂" is not "Watch ♀", and "1.5 L" is not "15 L".
export function foldName(name: unknown): string {
  if (typeof name !== "string" || name.length > MAX_NAME) return "";
  const s = lower(name.replace(/[™®©℠|`´^~=]/g, " ").replace(/[\ufe0e\ufe0f]/g, "")).replace(/×/g, "x").replace(/(?<=\d)[^\p{L}\p{N}\p{S}]+(?=\d)/gu, (m) => (m === "." || m === "," ? "." : m.trim() === "/" ? "/" : "_"));
  const out = s.replace(/(?<!\d)[./_]|[./_](?!\d)|[^\p{L}\p{M}\p{N}\p{S}#%./_]/gu, "");
  return /[\p{L}\p{N}]/u.test(out) ? out : "";
}

/** A name's words, folded as names are, for telling whether two names have any in common; one letter or digits alone are none. */
export function nameWords(name: unknown): string[] {
  if (typeof name !== "string" || name.length > MAX_NAME) return [];
  return [...new Set(lower(name).split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length >= 2 && /\p{L}/u.test(w)))];
}

export const foldCode = (s: string) => lower(s).replace(/[\s./\p{Pd}]/gu, "");
/** A manufacturer number fit for comparing, or undefined: short ones, zeros and "N/A" are not. */
export function mpnKey(mpn: unknown): string | undefined {
  if (typeof mpn !== "string" || mpn.length > MAX_CODE || isPlaceholder(mpn)) return undefined;
  const key = foldCode(mpn);
  return key.length >= 3 ? key : undefined;
}
export const brandKey = (brand: unknown) => (typeof brand === "string" && !isPlaceholder(brand) ? foldName(brand) || undefined : undefined);
export const skuKey = (sku: unknown) => (typeof sku === "string" && sku.length <= MAX_CODE && !isPlaceholder(sku) ? sku.trim().toLowerCase() : undefined);
export const gtinKey = (gtin: unknown) => (typeof gtin === "string" && validGtin(gtin) ? gtin.replace(/^0+/, "") : undefined);

export const COUNTING = /^(?:12345670|1234567890128|0*12345678905|0*123456789012)$/; // 1234... as an example, checksum and all

/** Digits only, 8, 12, 13 or 14 of them, with the right checksum; not 0000... or another filler. */
export function validGtin(code: string): boolean {
  if (typeof code !== "string" || !/^(?:\d{8}|\d{12,14})$/.test(code) || /^(\d)\1*$/.test(code) || COUNTING.test(code)) return false;
  let sum = 0;
  for (let i = code.length - 2, weight = 3; i >= 0; i--, weight = 4 - weight) sum += Number(code[i]) * weight;
  return (10 - (sum % 10)) % 10 === Number(code[code.length - 1]);
}

// Two codes of one kind that differ: on a page, not the watch's product, whatever else is equal.
export function conflict(a: Identity, b: Identity): boolean {
  const differ = (x: string | undefined, y: string | undefined) => x !== undefined && y !== undefined && x !== y;
  return differ(gtinKey(a.gtin), gtinKey(b.gtin)) || differ(brandKey(a.brand), brandKey(b.brand)) || differ(mpnKey(a.mpn), mpnKey(b.mpn));
}
export const sameGtin = (a: Identity, b: Identity) => gtinKey(a.gtin) !== undefined && gtinKey(a.gtin) === gtinKey(b.gtin);
export const sameMpn = (a: Identity, b: Identity) =>
  brandKey(a.brand) !== undefined && brandKey(a.brand) === brandKey(b.brand) && mpnKey(a.mpn) !== undefined && mpnKey(a.mpn) === mpnKey(b.mpn);
export const sameSku = (a: Identity, b: Identity) => skuKey(a.sku) !== undefined && skuKey(a.sku) === skuKey(b.sku);
export const sameName = (a: Identity, b: Identity) => foldName(a.name) !== "" && foldName(a.name) === foldName(b.name);

// ---- A code in the page's text ----

const LABEL =
  /(?<![\p{L}\p{N}])(?:(?:ean|gtin|upc|isbn)|bar\s?code|barkod(?:u|unuz)?|strichcode|code[\s-]barres|codigo de barras|codice a barre|kod kreskowy|штрих-?код|バーコード|janコード|바코드|条形码|条码|(manufacturer(?:'s)?\s+part))/gu;
// What may stand between a label and its code: "No", "Number (MPN)", "-13", "Code:", "|".
const BETWEEN = /(?:[\s-]?(?:8|12|13|14)(?!\d))?(?:[\s:：.#=*_|/()\p{Pd}]{0,20}(?:numarasi|number|nummer|numero|code|kodu|num|nr|no|№|n°|nº))?(?:\s?\((?:ean|gtin|upc|mpn)\))?[\s:：.#=*_|/()\p{Pd}]{0,40}/uy;
const DIGITS = /\d[\d \t,;|/\p{Pd}]{0,200}/uy;

/** The only distinct checksum-valid GTIN a label directly precedes, on the same line or the line above; two are none. */
export function labelledCode(text: string): string | null {
  const all = labelledCodes(text);
  return all.length === 1 ? (all[0] as string) : null;
}

/** Every distinct checksum-valid GTIN a label directly precedes, as written. */
export function labelledCodes(text: string): string[] {
  if (typeof text !== "string" || text.length > MAX_TEXT) return [];
  const found = new Map<string, string>();
  // The codes at `at`: whole runs of digits, or one code written in groups. `end`: where they stop.
  const codesAt = (line: string, at: number, min: number): number | undefined => {
    DIGITS.lastIndex = at;
    const run = DIGITS.exec(line)?.[0];
    if (run === undefined) return undefined;
    const end = at + run.trimEnd().length;
    const parts = run.split(/\D+/).filter(Boolean);
    // Letters or decimals right after: part of something longer.
    if (/^(?:[\p{L}\p{N}_]|\.\d)/u.test(line.slice(at + run.length, at + run.length + 2)) && /\d$/.test(run)) parts.pop();
    const codes = parts.some((p) => p.length >= 8) ? parts : [parts.join("")];
    for (const c of codes) if (c.length >= min && validGtin(c)) found.set(c.replace(/^0+/, ""), c);
    return end;
  };
  let pending: number | undefined; // the line above ended in a label: the fewest digits its code has
  let gap = false; // one empty line between the two is how a page's text shows two paragraphs
  for (const raw of text.split("\n")) {
    const line = lower(raw.replace(/[⁰¹²³⁴-⁹₀-₉①-⑳]/g, " ")).normalize("NFKC");
    const start = /[^\s|*>·•]/u.exec(line.slice(0, 200))?.index;
    if (start === undefined && pending !== undefined && !gap) { gap = true; continue; }
    gap = false;
    if (pending !== undefined && start !== undefined) {
      const end = codesAt(line, start, pending);
      if (end === undefined || /[^\s|*.,]/u.test(line.slice(end))) pending = undefined; // else more codes may follow below
    } else pending = undefined;
    for (const m of line.matchAll(LABEL)) {
      const min = m[1] ? 12 : 8; // a short part number passes the checksum too easily
      BETWEEN.lastIndex = m.index + m[0].length;
      const at = m.index + m[0].length + (BETWEEN.exec(line)?.[0].length ?? 0);
      if (at >= line.length) pending = min;
      else if (at > m.index + m[0].length) codesAt(line, at, min);
    }
  }
  return [...found.values()];
}
