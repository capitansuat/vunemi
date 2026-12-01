// Finding a name, a code or a number in text.

import { foldChars } from "./roles.js";

const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;

/** Finds words in folded text whatever stands between them, but no part of a longer word, number or model name; null for nothing to look for. */
export function finder(words: string): RegExp | null {
  const parts = foldChars(words.slice(0, 500).normalize("NFC").replace(/[™®©℠]/g, " ")).match(/\p{N}+|[\p{L}\p{M}]+|[+#]/gu);
  if (!parts || !parts.some((p) => /[\p{L}\p{N}]/u.test(p))) return null;
  const [first, end] = [parts[0] as string, parts.at(-1) as string];
  let source = UNSPACED.test(first) ? "" : /^\p{N}/u.test(first) ? "(?<![\\p{L}\\p{N}]|\\p{N}[.,/])" : "(?<![\\p{L}\\p{N}])";
  parts.forEach((p, i) => {
    const number = /^\p{N}/u.test(p) && /\p{N}$/u.test(parts[i - 1] ?? "");
    source += (i === 0 ? "" : `[^\\p{L}\\p{N}+#]{${number ? 1 : 0},4}`) + (p === "+" ? "\\+" : p);
  });
  source += UNSPACED.test(end) ? "" : /\p{N}$/u.test(end) ? "(?![\\p{L}\\p{N}+#]|[.,/]\\p{N})" : "(?![\\p{L}\\p{N}+#])";
  return new RegExp(source, "gu");
}
