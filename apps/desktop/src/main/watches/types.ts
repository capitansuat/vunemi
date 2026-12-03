/** What a watch is and what is kept about it. The text and numbers here come from pages, so none of it is trusted as an instruction. */

import type { Schedule } from "../automations.js";
import type { Offer } from "./structured.js";

/**
 * What the watched product is, as far as a page said so; the codes settle sameness, the name only suggests it.
 * `at`: the variant's own address, always a real http(s) one, where nothing else tells it from its siblings; then only
 * what states it is the product.
 * `told`: it stated no such address, and its siblings lacked what told it. Read again only by exactly the same name and
 * codes: "page", which may be those of the product block; "offer", stated by an offer itself. "none": nothing will tell it
 * later, so it is refused at set-up. Shown nowhere, and like `at` kept on later readings and dropped for other sellers.
 */
export interface Identity { name: string; gtin?: string; brand?: string; mpn?: string; sku?: string; currency?: string; at?: string; told?: "page" | "offer" | "none" }

export type PriceCondition = { when: "below" | "above"; target: number } | { when: "change" | "drop" | "back" };
export type PageCondition = { when: "any" } | { when: "words"; words: string[] } | { when: "sentence"; sentence: string };

export type WatchSpec =
  | { kind: "price"; url: string; condition: PriceCondition }
  | { kind: "list" | "text"; url: string; condition: PageCondition }
  | { kind: "mail"; account: string; from?: string; words?: string };

/** `discontinued`: gone because the page says so, not because there is no page. */
export interface PriceReading { price: number | null; currency: string; stock: "in" | "out" | "unknown"; gone?: true; discontinued?: true; place?: string }

/** The model's answer for a text: what it read of a price (nothing, where that was not taken), or whether the list is the same. */
export interface Rung2 { hash: string; read?: PriceReading; same?: boolean }

/** Why another seller's page is asked about rather than switched to. */
export type Why = "used" | "unstated" | "name" | "mpn" | "cheap" | "dear" | "codes" | "recent" | "differs";

/**
 * Another seller's page for the same product, waiting for the user's answer. `why`: every reason that applies (a store
 * written before held one, as a string). `differs`: what the model said differs. `identity`: what its page states, for watching it.
 */
export interface Candidate { url: string; name: string; price: number; currency: string; why: Why[]; differs?: string; identity?: Identity }

/** A seller the watch moved away from: what it was there, for an undo, and how it stands there now, checked once a day. */
export interface Source {
  url: string; seller: string; identity: Identity; last?: PriceReading; checkedAt?: number;
  known?: { price: number; currency: string }; lastReported?: PriceReading; met?: boolean; toldGone?: boolean;
}

/** What a look at other sellers came to. */
export type Found = { switch: Offer & { url: string } } | { candidate: Candidate } | { report: Offer & { url: string } } | { none: true } | { later: true };

export interface WatchEvent { at: number; kind: "report" | "switch" | "candidate" | "unreadable" | "undo"; text: string; was?: string; now?: string; url: string }

export interface Watch {
  id: string; title: string; spec: WatchSpec; schedule: Schedule; enabled: boolean; createdAt: number; lastSlot?: number; lastCheckAt?: number;
  identity?: Identity; place?: string; last?: PriceReading; lastReported?: PriceReading; met?: boolean;
  /** The last price accepted, kept through readings without one. */
  known?: { price: number; currency: string };
  /** `lines`: a text's lines that count; of a list, the titles last seen, for asking whether it is still the same one. */
  seen?: string[]; lines?: string[]; noise?: string[]; failures: number; unreadable?: string; toldUnreadable?: boolean; doubtful?: string;
  /** Why it waits though it is on: its connection was switched off. In the user's words, kept up to date by the tick. */
  paused?: string;
  /** Checks in a row that read the page but came to no judgement, and why; apart from `failures`, which a page that is read ends. */
  unjudged?: { why: string; n: number; told?: boolean };
  /** What the model said of the last few texts, oldest first, for one that is read again. */
  rung2?: Rung2[];
  /** A text it gave no answer to, and how often. */
  rung2Missed?: { hash: string; n: number };
  /** A page that is gone was told, until it reads again. */
  toldGone?: boolean;
  /** A doubtful price was told since the last reading, and whether the condition would hold at it. */
  toldDoubt?: { met: boolean };
  /** A price in doubt for its move, of a variant the model is not asked of: the same again is accepted. */
  moved?: { price: number; currency: string };
  /** Addresses told as having it in stock, newest last. */
  elsewhere?: string[];
  /** Prices told as not checked, "349 GBP": each once. */
  toldDoubts?: string[];
  /** How often the model gave no answer for the watch's sentence, in a row. */
  sentenceTries?: number;
  outStreak: number; rung2At?: number; rung3At?: number; switchedAt?: number; sentenceCalls?: { day: string; n: number };
  /** Today's search for other sellers stopped where the model could not be asked: an idle look makes it once more. */
  rung3Owed?: number;
  /** The address the latest switch moved to, while that switch can be undone. */
  switchedTo?: string;
  sources: Source[]; refused: string[]; candidate?: Candidate; events: WatchEvent[];
}

/** What a caller gives: the three that cannot be guessed, and any of the rest. */
export type NewWatch = Pick<Watch, "title" | "spec" | "schedule"> & Partial<Watch>;
