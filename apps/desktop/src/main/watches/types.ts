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

export interface PriceReading { price: number | null; currency: string; stock: "in" | "out" | "unknown"; gone?: true; place?: string }

/** Another seller's page for the same product, waiting for the user's answer. */
export interface Candidate { url: string; name: string; price: number; currency: string; why: "used" | "unstated" | "name" | "cheap" | "codes" | "recent"; differs?: string }

/** What a look at other sellers came to. */
export type Found = { switch: Offer & { url: string } } | { candidate: Candidate } | { report: Offer & { url: string } } | { none: true };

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
  /** What the model said of the text of `rung2Hash`, for that text read again: the price (or out, or gone), or that the list is the same. */
  rung2Read?: PriceReading; rung2Same?: boolean;
  /** Prices told as not checked, "349 GBP": each once. */
  toldDoubts?: string[];
  /** How often a list's new items could not be judged by the model. */
  sentenceTries?: number;
  outStreak: number; rung2At?: number; rung2Hash?: string; rung3At?: number; switchedAt?: number; sentenceCalls?: { day: string; n: number };
  sources: { url: string; seller: string; identity: Identity; last?: PriceReading; checkedAt?: number }[]; refused: string[]; candidate?: Candidate; events: WatchEvent[];
}

/** What a caller gives: the three that cannot be guessed, and any of the rest. */
export type NewWatch = Pick<Watch, "title" | "spec" | "schedule"> & Partial<Watch>;
