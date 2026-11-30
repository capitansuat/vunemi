// Price parsing for watches. A silent wrong number is the worst outcome, so anything that is not plainly one price is "doubt".
//
// parsePrice takes a price CELL, not a sentence: one number, its currency mark and punctuation, and at most a few
// neutral words from the allowlist below ("Price:", "now", "incl. VAT", "KDV dahil"). Any other word ("was", "save",
// "delivery", "per week", "from", "only 3 left"), a "/", "+", "~" or a second number makes it "doubt".
// null = no price at all: no digit, a minus sign, a digit run over 12 digits or an amount of a billion or more.
// A bare number with words ("Only 3 left", "Item 12345", "Rated 4.5") is "doubt", also with opts.currency.
//
// findPrices lists the price-shaped spans (a number touching a currency mark) of running text, for callers that
// already know which span they want (a saved place, a quoted sentence). It does not judge what the words around a
// span mean ("was £349 now £299" gives two definite spans); it only refuses a span that is structurally unsafe.

export type Price = { amount: number; currency: string };
export type PriceOptions = {
  /** The watch's known currency: settles an ambiguous sign ($, ¥, kr) or a bare number. A currency the text states wins. */
  currency?: string;
  /** The watch's decimal mark: settles separators. */
  decimal?: "." | ",";
};

// Every regex below runs on at most this many characters, so none can backtrack badly.
const MAX_TEXT = 200;
const MAX_SCAN = 20000;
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

// The only words a price cell may hold besides its number and mark (lower case). Everything else is doubt.
const NEUTRAL_WORDS = new Set([
  // en
  "price", "now", "total", "our", "sale", "current", "vat", "tax", "inc", "incl", "including", "included", "includes",
  // de
  "preis", "jetzt", "gesamt", "gesamtpreis", "aktuell", "aktueller", "inkl", "inklusive", "mwst", "ust", "steuer", "steuern", "mehrwertsteuer", "enthalten",
  // fr
  "prix", "maintenant", "actuel", "ttc", "tva", "inclus", "incluse", "compris", "comprise", "comprises", "taxes", "toutes",
  // es
  "precio", "ahora", "actual", "iva", "incluido", "incluye", "impuestos",
  // it
  "prezzo", "ora", "adesso", "totale", "attuale", "inclusa", "incluso", "compresa", "compreso",
  // pt
  "preço", "preco", "agora", "atual", "impostos", "incluído", "incluido", "incluídos", "incluso", "incluindo",
  // tr
  "fiyat", "fiyatı", "fiyati", "şimdi", "simdi", "toplam", "güncel", "kdv", "dahil",
  // ru
  "цена", "сейчас", "итого", "текущая", "ндс", "включен", "включена", "включая", "с",
  // ja
  "価格", "税込", "税込み", "税込価格", "現在", "現在価格", "合計", "今", "販売価格",
  // ko
  "가격", "현재", "합계", "포함", "부가세", "부가세포함", "세금포함",
  // zh
  "价格", "价钱", "现价", "现在", "合计", "总计", "含税", "售价", "税",
].flatMap((row) => row.split(", ")));

const countOf = (s: string, ch: string) => s.split(ch).length - 1;

// One number token ("1.299,00", "1 299", "1'299.50") to a number, or "doubt" / null.
function parseNumber(token: string, decimal: "." | "," | undefined, currency: string): number | "doubt" | null {
  const raw = token.replace(/’/g, "'");
  if (/\d{13,}/.test(raw)) return null;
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

// Characters that look like digits but are not (superscripts, circled digits, fractions): a footnote or raised pence.
// Fullwidth digits are plain digits in Japanese shops and are fine.
const digitLike = (ch: string) => !/[0-9\uff10-\uff19]/.test(ch) && /\d/.test(ch.normalize("NFKC"));

// Same length in, same length out, so spans keep their place in the original text.
function fold(text: string): string {
  let out = "";
  for (const ch of text) {
    if (/[\s\u2000-\u200a\u202f\u205f\u3000]/u.test(ch)) { out += " "; continue; }
    const n = digitLike(ch) ? ch : ch.normalize("NFKC");
    out += n.length === ch.length ? n : ch;
  }
  return out;
}

const isWordChar = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

type Mark = { start: number; end: number; codes: string[] };

// Cuts every currency mark out of the text (same length, so places stay) and says where each was.
function cutMarks(s: string): { body: string; marks: Mark[] } {
  const marks: Mark[] = [];
  let body = s;
  for (const [re, codes] of MARKS) body = body.replace(re, (m: string, at: number) => { marks.push({ start: at, end: at + m.length, codes }); return "¤".repeat(m.length); });
  return { body, marks: marks.sort((x, y) => x.start - y.start) };
}

// The currency the marks state (they must agree), else the watch's. undefined = cannot tell.
function pickCurrency(stated: string[][], known: string | undefined): string | undefined {
  if (stated.length === 0) return known;
  let candidates = stated[0] ?? [];
  for (const codes of stated.slice(1)) candidates = candidates.filter((c) => codes.includes(c));
  if (candidates.length === 1) return candidates[0];
  return candidates.length > 1 && known && candidates.includes(known) ? known : undefined;
}

const knownCurrency = (opts: PriceOptions) => opts.currency?.trim().toUpperCase();
const DASH_TAIL = /([.,])[-–—]+(?!\d)/g;

// A thousands group made with a space or apostrophe must start the text, follow a mark or punctuation: after a word
// or a digit ("XM5 299", "Pack of 2 299") its first digits belong to something else.
const groupAfterWord = (token: string, before: string) => /[ '’]/.test(token) && isWordChar(before.trimEnd().slice(-1) || undefined);

export function parsePrice(text: string, opts: PriceOptions = {}): Price | "doubt" | null {
  if (typeof text !== "string" || text.length > MAX_TEXT) return null;
  const raised = [...text].some(digitLike);
  let s = fold(text.replace(/[\u200b-\u200d\ufeff]/g, "")).replace(/\s+/g, " ").trim();
  // "20% off", "%20": a share, not a price. "299,-" and "299.–": the mark for "no decimals".
  let dashMark: "." | "," | undefined; // the mark before the dash is the shop's decimal mark, which settles "1.299,-"
  s = s.replace(/%\s*\d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?\s*%/g, " % ").replace(/(\d)([.,])[-–—]+(?!\d)/g, (_m, d: string, mark: "." | ",") => { dashMark = mark; return d; });

  const { body, marks } = cutMarks(s);
  const tokens = [...body.matchAll(/\d+(?:[.,'’ ]\d+)*/g)];
  if (tokens.length === 0) return null;
  if (tokens.some((m) => /\d{13,}/.test(m[0]))) return null;
  if (tokens.length > 1) return "doubt";
  // A minus sign on the number itself (not a hyphen in a name or a dash between two prices).
  if (/(?:^|[\s(:£€$¥₺₩₽₹])[-−][^\d\s]{0,3}\d/u.test(s)) return null;
  const token = tokens[0];
  if (!token || raised) return "doubt";
  const at = token.index ?? 0;
  const before = body.slice(0, at);

  // Only the number, marks, light punctuation and allowlisted words may be in the cell.
  const rest = (before + " " + body.slice(at + token[0].length)).replace(/[¤\s:()[\]*.,;!|·•]/g, " ").trim();
  if (rest && !rest.split(" ").filter(Boolean).every((w) => NEUTRAL_WORDS.has(w.toLowerCase()))) return "doubt";
  if (isWordChar(body[at - 1]) || isWordChar(body[at + token[0].length]) || groupAfterWord(token[0], before)) return "doubt";
  // ".99" or ",99" with nothing before it: part of the number is missing.
  if (/[.,]/.test(body[at - 1] ?? "")) return "doubt";

  const known = knownCurrency(opts);
  const currency = pickCurrency(marks.map((m) => m.codes), known);
  if (!currency) return "doubt";
  const amount = parseNumber(token[0], opts.decimal ?? dashMark ?? conventionOf(currency), currency);
  if (amount === null || amount === "doubt") return amount;
  return { amount, currency };
}

export type PriceSpan = { start: number; end: number; price: Price | "doubt" };

/**
 * The price-shaped spans of running text: a number touching a currency mark ("£349", "4,99 €", "R$ 1.299,00"), in order.
 * A number without a mark is not listed. A span that is not plainly one amount is "doubt": ambiguous separators or sign,
 * a group after a word ("XM5 299 GBP"), a raised digit, a range, a "+", "/", "~" or "x 12" beside it, a minus before it.
 * Only the first 20,000 characters are read.
 */
export function findPrices(text: string, opts: PriceOptions = {}): PriceSpan[] {
  if (typeof text !== "string") return [];
  const original = text.slice(0, MAX_SCAN);
  const { body, marks } = cutMarks(fold(original));
  const found = [...body.matchAll(/\d+(?:[.,'’ ]\d+)*(?:[.,][-–—]+(?!\d))?/g)].map((m) => ({ text: m[0], start: m.index ?? 0, end: (m.index ?? 0) + m[0].length }));
  const used = new Set<Mark>();
  const owned = found.map(() => [] as Mark[]);
  // First the marks that touch their number, then, for a number with none, a mark one space away.
  for (const gap of ["", " "]) {
    found.forEach((t, i) => {
      if (gap === " " && (owned[i]?.length ?? 0) > 0) return;
      const left = marks.find((m) => !used.has(m) && m.end <= t.start && body.slice(m.end, t.start) === gap);
      const right = marks.find((m) => !used.has(m) && m.start >= t.end && body.slice(t.end, m.start) === gap);
      for (const m of gap === "" ? [left, right] : [left ?? right]) if (m) { used.add(m); owned[i]?.push(m); }
    });
  }

  const known = knownCurrency(opts);
  const spans: PriceSpan[] = [];
  found.forEach((t, i) => {
    const mine = owned[i] ?? [];
    if (mine.length === 0) return;
    const start = Math.min(t.start, ...mine.map((m) => m.start));
    const end = Math.max(t.end, ...mine.map((m) => m.end));
    const dash = /([.,])[-–—]+$/.exec(t.text);
    const num = dash ? t.text.slice(0, dash.index) : t.text;
    const near = body.slice(Math.max(0, start - 6), start);
    const after = body.slice(end, end + 6);
    const unsafe =
      isWordChar(body[t.start - 1]) || isWordChar(body[t.end]) || groupAfterWord(num, body.slice(0, t.start)) ||
      digitLike(original[t.start - 1] ?? "") || digitLike(original[t.end] ?? "") || digitLike(original[end] ?? "") || digitLike(original[start - 1] ?? "") ||
      /^\s*(?:[\/+~〜]|[-–—]\s*[¤\d]|[x×]\s*\d)/u.test(after) ||
      /(?:[+~〜]|(?<![\p{L}])[x×])\s*$|[-−–—]$|[\d¤]\s*[-–—]\s*$/u.test(near);
    const currency = pickCurrency(mine.map((m) => m.codes), known);
    if (unsafe || !currency) { spans.push({ start, end, price: "doubt" }); return; }
    const amount = parseNumber(num, opts.decimal ?? (dash?.[1] as "." | "," | undefined) ?? conventionOf(currency), currency);
    if (amount !== null) spans.push({ start, end, price: amount === "doubt" ? "doubt" : { amount, currency } });
  });
  return spans;
}
