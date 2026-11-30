// Price parsing for watches. Works on one short piece of text (a price cell, or a line that holds a price).
// A silent wrong number is the worst outcome, so anything that is not plainly one price is "doubt".
// null = there is no price in the text; "doubt" = there may be one, and code must not guess.

export type Price = { amount: number; currency: string };
export type PriceOptions = {
  /** The watch's known currency: settles an ambiguous sign ($, ¥, kr) or a bare number. A currency the text states wins. */
  currency?: string;
  /** The watch's decimal mark: settles separators. */
  decimal?: "." | ",";
};

// Every regex below runs on at most this many characters, so none can backtrack badly.
const MAX_TEXT = 200;
const MAX_DIGITS = 12;
const MAX_AMOUNT = 1e9;

// Where a currency settles the decimal mark. Currencies written both ways (EUR, CHF, CAD) are left out on purpose.
const COMMA_DECIMAL = new Set(["TRY", "BRL", "RUB", "PLN", "SEK", "NOK", "DKK"]);
const POINT_DECIMAL = new Set(["GBP", "USD", "JPY", "KRW", "CNY", "INR", "AUD"]);
const conventionOf = (currency: string | undefined): "." | "," | undefined =>
  currency === undefined ? undefined : COMMA_DECIMAL.has(currency) ? "," : POINT_DECIMAL.has(currency) ? "." : undefined;

// Most specific first: each match is cut out of the text so "R$" is not also read as "$".
const MARKS: [RegExp, string[]][] = [
  [/(?<![\p{L}])R\$/gu, ["BRL"]],
  [/(?<![\p{L}])US\$/gu, ["USD"]],
  [/(?<![\p{L}])(?:CA\$|C\$)/gu, ["CAD"]],
  [/(?<![\p{L}])(?:AU\$|A\$)/gu, ["AUD"]],
  [/CN¥/gu, ["CNY"]],
  [/(?<![\p{L}])USD(?![\p{L}])/gu, ["USD"]],
  [/(?<![\p{L}])GBP(?![\p{L}])/gu, ["GBP"]],
  [/(?<![\p{L}])EUR(?![\p{L}])/gu, ["EUR"]],
  [/(?<![\p{L}])TRY(?![\p{L}])/gu, ["TRY"]],
  [/(?<![\p{L}])BRL(?![\p{L}])/gu, ["BRL"]],
  [/(?<![\p{L}])JPY(?![\p{L}])/gu, ["JPY"]],
  [/(?<![\p{L}])KRW(?![\p{L}])/gu, ["KRW"]],
  [/(?<![\p{L}])(?:CNY|RMB)(?![\p{L}])/gu, ["CNY"]],
  [/(?<![\p{L}])RUB(?![\p{L}])/gu, ["RUB"]],
  [/(?<![\p{L}])PLN(?![\p{L}])/gu, ["PLN"]],
  [/(?<![\p{L}])SEK(?![\p{L}])/gu, ["SEK"]],
  [/(?<![\p{L}])NOK(?![\p{L}])/gu, ["NOK"]],
  [/(?<![\p{L}])DKK(?![\p{L}])/gu, ["DKK"]],
  [/(?<![\p{L}])CHF(?![\p{L}])/gu, ["CHF"]],
  [/(?<![\p{L}])CAD(?![\p{L}])/gu, ["CAD"]],
  [/(?<![\p{L}])AUD(?![\p{L}])/gu, ["AUD"]],
  [/(?<![\p{L}])INR(?![\p{L}])/gu, ["INR"]],
  [/(?<![\p{L}])TL(?![\p{L}])/giu, ["TRY"]],
  [/(?<![\p{L}])(?:zł|zl)(?![\p{L}])/giu, ["PLN"]],
  [/(?<![\p{L}])руб\.?(?![\p{L}])/giu, ["RUB"]],
  [/(?<![\p{L}])р\.(?![\p{L}])/gu, ["RUB"]],
  [/(?<![\p{L}])Rs\.?(?![\p{L}])/giu, ["INR"]],
  [/£/gu, ["GBP"]],
  [/€/gu, ["EUR"]],
  [/₺/gu, ["TRY"]],
  [/₩|원/gu, ["KRW"]],
  [/₽/gu, ["RUB"]],
  [/₹/gu, ["INR"]],
  [/円/gu, ["JPY"]],
  [/人民币|元/gu, ["CNY"]],
  // Ambiguous signs last: only the watch's currency, or another mark in the text, settles them.
  [/(?<![\p{L}])kr\.?(?![\p{L}])/giu, ["SEK", "NOK", "DKK"]],
  [/¥/gu, ["JPY", "CNY"]],
  [/\$/gu, ["USD", "CAD", "AUD"]],
];

// Instalments, ranges and "from X": the number is not the price of the thing.
const NOT_ONE_PRICE = [
  /\d\s*[x×](?![\p{L}])/iu, // 12 x, 12x
  /(?<![\p{L}])[x×]\s*\d/iu, // x 12
  /\/\s*(?:month|mo|mth|ay|aylık|mes|mois|monat|mese|mês|мес|месяц|月|개월)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:per|a|each|every|pro|par|al|por|ao)\s+(?:month|monat|mois|mes|mese|mês|ay)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:monthly|monatlich|mensual|mensile|mensuel|mensal|aylık|aylik|ayda|ежемесячно)(?![\p{L}])/iu,
  /instal+ments?|taksit|raten|mensualit|cuota|parcel|рассрочк|月額|月々|分割|分期|할부|每月|月付/iu,
  /(?<![\p{L}])(?:from|starting|ab|dès|des|desde|a partir|à partir|da|başlayan|başlangıç|från|fra|od|от|bis|to|up to)(?![\p{L}])/iu,
  /から|부터|起/u,
];

const countOf = (s: string, ch: string) => s.split(ch).length - 1;

// One number token ("1.299,00", "1 299", "1'299.50") to a number, or "doubt" / null.
function parseNumber(token: string, decimal: "." | "," | undefined, currency: string): number | "doubt" | null {
  const raw = token.replace(/’/g, "'");
  if (raw.replace(/\D/g, "").length > MAX_DIGITS) return null;
  const dots = countOf(raw, ".");
  const commas = countOf(raw, ",");
  let int = raw;
  let frac = "";
  let mark: "." | "," | undefined; // the decimal mark this number uses
  let group: string | undefined; // the thousands mark it uses

  const spaces = raw.match(/[ ']/g);
  if (spaces) {
    if (new Set(spaces).size > 1 || dots + commas > 1) return "doubt";
    group = spaces[0];
    if (dots + commas === 1) {
      const i = raw.search(/[.,]/);
      mark = raw[i] as "." | ",";
      int = raw.slice(0, i);
      frac = raw.slice(i + 1);
      if (!/^\d{1,2}$/.test(frac)) return "doubt";
    }
  } else if (dots && commas) {
    const i = Math.max(raw.lastIndexOf("."), raw.lastIndexOf(","));
    mark = raw[i] as "." | ",";
    group = mark === "." ? "," : ".";
    int = raw.slice(0, i);
    frac = raw.slice(i + 1);
    if (countOf(raw, mark) !== 1 || !/^\d{1,2}$/.test(frac)) return "doubt";
  } else if (dots + commas > 0) {
    const ch = dots ? "." : ",";
    const i = raw.lastIndexOf(ch);
    const tail = raw.slice(i + 1);
    if (dots + commas > 1) group = ch;
    else if (/^\d{1,2}$/.test(tail)) { mark = ch; int = raw.slice(0, i); frac = tail; }
    else if (tail.length === 3 && /^[1-9]\d{0,2}$/.test(raw.slice(0, i))) {
      // 1.299: a thousands mark only when the watch's own convention says the other mark is the decimal.
      if (decimal === undefined || decimal === ch) return "doubt";
      group = ch;
    } else return "doubt";
  }

  if (decimal && mark && mark !== decimal) return "doubt";
  if (decimal && group === decimal) return "doubt";

  if (group) {
    const g = group.replace(/[.]/g, "\\.");
    const plain = new RegExp(`^[1-9]\\d{0,2}(?:${g}\\d{3})+$`);
    const lakh = currency === "INR" && group === "," ? /^[1-9]\d?(?:,\d{2})*,\d{3}$/ : undefined;
    if (!plain.test(int) && !lakh?.test(int)) return "doubt";
  } else if (!/^(?:0|[1-9]\d*)$/.test(int)) return "doubt";

  const amount = Number(int.replace(/\D/g, "") + (frac ? `.${frac}` : ""));
  if (!Number.isFinite(amount) || amount >= MAX_AMOUNT) return null;
  return amount === 0 ? "doubt" : amount;
}

export function parsePrice(text: string, opts: PriceOptions = {}): Price | "doubt" | null {
  if (typeof text !== "string" || text.length > MAX_TEXT) return null;
  let s = text.normalize("NFKC").replace(/[​-‍﻿]/g, "").replace(/[\s -   ]+/g, " ").trim();
  // "20% off", "%20": a share, not a price. "299,-" and "299.–": the mark for "no decimals".
  // The mark before the dash is the shop's decimal mark, which settles "1.299,-".
  let dashMark: "." | "," | undefined;
  s = s.replace(/%\s*\d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?\s*%/g, " % ").replace(/(\d)([.,])[-–—]+(?!\d)/g, (_m, d: string, mark: "." | ",") => { dashMark = mark; return d; });
  // A minus sign on the number itself (not a hyphen in a name or a dash between two prices).
  if (/(?:^|[\s(:£€$¥₺₩₽₹])[-−][^\d\s]{0,3}\d/u.test(s)) return null;

  const stated: string[][] = [];
  let body = s;
  for (const [re, codes] of MARKS) body = body.replace(re, () => { stated.push(codes); return " ¤ "; });

  const tokens = [...body.matchAll(/\d+(?:[.,'’ ]\d+)*/g)];
  if (tokens.length === 0) return null;
  if (tokens.some((m) => m[0].replace(/\D/g, "").length > MAX_DIGITS)) return null;
  if (tokens.length > 1 || NOT_ONE_PRICE.some((re) => re.test(s))) return "doubt";

  // Currency: what the text states (all marks must agree), else the watch's.
  let candidates = stated[0] ?? [];
  for (const codes of stated.slice(1)) candidates = candidates.filter((c) => codes.includes(c));
  const known = opts.currency?.trim().toUpperCase();
  let currency: string | undefined;
  if (stated.length === 0) currency = known;
  else if (candidates.length === 1) currency = candidates[0];
  else if (candidates.length > 1 && known && candidates.includes(known)) currency = known;
  if (!currency) return "doubt";

  const token = tokens[0];
  if (!token) return null;
  // ".99" or ",99" with nothing before it: part of the number is missing.
  if (/[.,]/.test(body[(token.index ?? 0) - 1] ?? "")) return "doubt";
  const amount = parseNumber(token[0], opts.decimal ?? dashMark ?? conventionOf(currency), currency);
  if (amount === null || amount === "doubt") return amount;
  return { amount, currency };
}
