// Whether what came back for an address is a reading: never a wall, a sign-in page, an error or an empty page.

import { detectChallengeText } from "@vunemi/browser";
import { offers, type PageData } from "./product.js";

const EMPTY_TEXT = 400; // characters; a cookie wall alone has fewer
const SIGN_IN_TEXT = 1_500;
const MAIN_LINES = 5;

export type Judgement = { ok: true } | { ok: false; reason: "http" | "challenge" | "signin" | "empty" | "gone" };

const no = (reason: Extract<Judgement, { ok: false }>["reason"]): Judgement => ({ ok: false, reason });

export function judge(page: PageData): Judgement {
  const wall = detectChallengeText(page.url, "", "") !== null;
  // A bot check's own address is never the product's, so its 404 says nothing of the product.
  if (page.status === 404 || page.status === 410) return no(wall ? "challenge" : "gone");
  if (page.status < 200 || page.status >= 400) return no("http");
  if (wall) return no("challenge");
  // A wall offers nothing, so a page that does is none, however short it is or whatever it is called.
  if (offersSomething(page)) return { ok: true };
  const text = page.whole.replace(/\s+/g, " ").trim();
  if (detectChallengeText(page.url, page.title, text)) return no("challenge");
  if (page.hasPassword && text.length < SIGN_IN_TEXT) return no("signin");
  return text.length < EMPTY_TEXT ? no("empty") : { ok: true };
}

/** What the watch reads: the main content, or the page's text where the main content came out (nearly) empty. */
export function mainText(page: PageData): string {
  return page.markdown.split("\n").filter((line) => line.trim() !== "").length < MAIN_LINES ? page.whole : page.markdown;
}

function offersSomething(page: PageData): boolean {
  return offers(page).some((o) => o.price !== null || o.stock !== "unknown");
}
