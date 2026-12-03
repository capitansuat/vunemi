/**
 * Setting a watch up from chat. The model proposes one; code reads the page
 * (or searches the mailbox) first and makes the card from that reading, and
 * only the user's approval creates it. What the model wrote never reaches the
 * card except the title, and the tools grant nothing beyond reading.
 */

import { ownWords, pageQuote, type ToolDef } from "@vunemi/agent-core";
import { checkNavigation } from "@vunemi/browser";
import { t } from "@vunemi/i18n";
import { describeSchedule, IN_SCHEDULED_RUN, validSchedule, type Schedule } from "../automations.js";
import { currencyOf } from "./check.js";
import { judgePrice } from "./conditions.js";
import { ADDRESS } from "./first.js";
import { priceText, readingText, shown, unreadText } from "./say.js";
import type { FirstReading, WatchService } from "./service.js";
import { MAX_WATCHES, type WatchStore } from "./store.js";
import type { PageCondition, PriceCondition, Watch, WatchSpec } from "./types.js";

export interface WatchToolDeps {
  store: WatchStore;
  service: WatchService;
  now?: () => number;
  /** Hosts closed to the agent, as Sentinel matches them. */
  blocked?(host: string): boolean;
  /** The mailbox a mail watch names, by id or label; the only one when none is named. Null when there is no such. */
  mailbox?(name: string | undefined): { id: string; label: string } | null;
  /** What Sentinel says to page_goto opening this address: a watch reads only where the agent may. */
  gate?(url: string): { kind: "allow" } | { kind: "ask" | "deny"; reason: string };
}

/** A reading is shown on the card and used by the approval for this long; after it the page is read again. */
const FRESH_MS = 10 * 60_000;
const KEPT = 8;
const TITLE = 80;
const WORDS = 10;
const WORD = 60;
const SENTENCE = 200;
const MAIL_WORDS = 100;
const FROM = 254; // characters of an address
const ACCOUNT = 200;
const SOURCE = 60; // characters of an address on the card

type Proposal = { title: string; spec: WatchSpec; schedule: Schedule; label?: string };
type Read = Extract<FirstReading, { ok: true }>;

const PRICE_WHEN = ["below", "above", "change", "drop", "back"];
const PAGE_WHEN = ["any", "words", "sentence"];

/** The same proposal, whatever order the model wrote it in and whatever else it added. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

function priceCondition(raw: unknown): PriceCondition {
  const c = raw as Record<string, unknown> | undefined;
  if (!c || typeof c !== "object" || !PRICE_WHEN.includes(String(c.when))) throw new Error('condition of a price watch must be {"when":"below"|"above","target":number} or {"when":"change"|"drop"|"back"}.');
  if (c.when === "below" || c.when === "above") {
    const target = Number(c.target);
    if (typeof c.target !== "number" || !Number.isFinite(target) || target <= 0) throw new Error("condition.target must be the price the user named, a number above 0. Never invent one: ask the user.");
    return { when: c.when, target };
  }
  return { when: c.when as "change" | "drop" | "back" };
}

function pageCondition(raw: unknown): PageCondition {
  if (raw === undefined) return { when: "any" };
  const c = raw as Record<string, unknown>;
  if (!c || typeof c !== "object" || !PAGE_WHEN.includes(String(c.when))) throw new Error('condition of a list or text watch must be {"when":"any"}, {"when":"words","words":["..."]} or {"when":"sentence","sentence":"..."}.');
  if (c.when === "words") {
    const words = c.words;
    if (!Array.isArray(words) || words.length < 1 || words.length > WORDS || !words.every((w) => typeof w === "string" && w.trim() !== "" && w.trim().length <= WORD)) {
      throw new Error(`condition.words must be 1 to ${WORDS} words or short phrases, each at most ${WORD} characters.`);
    }
    return { when: "words", words: words.map((w: string) => w.trim()) };
  }
  if (c.when === "sentence") {
    const sentence = typeof c.sentence === "string" ? c.sentence.trim() : "";
    if (!sentence || sentence.length > SENTENCE) throw new Error(`condition.sentence must be 1 to ${SENTENCE} characters: what the page should say, in the user's words.`);
    return { when: "sentence", sentence };
  }
  return { when: "any" };
}

function conditionOf(kind: Exclude<WatchSpec["kind"], "mail">, raw: unknown): PriceCondition | PageCondition {
  return kind === "price" ? priceCondition(raw) : pageCondition(raw);
}

/** How often; a watch has no "once". Throws a plain reason. */
function scheduleOf(raw: unknown): Schedule {
  const schedule = validSchedule(raw);
  if (schedule.kind === "once") throw new Error(t("watches.refuse.once"));
  return schedule;
}

export function createWatchTools(d: WatchToolDeps): ToolDef[] {
  const now = d.now ?? Date.now;
  /** By proposal: its first reading, which a card is made from. */
  const kept = new Map<string, { at: number; reading: Read }>();
  const fresh = (k: { at: number }): boolean => now() - k.at <= FRESH_MS && now() >= k.at;

  /** Readings of the last ten minutes, only a few. */
  function prune(): void {
    for (const [key, k] of kept) if (!fresh(k)) kept.delete(key);
    while (kept.size > KEPT) kept.delete(kept.keys().next().value as string);
  }

  /** A watch with this source, condition and schedule, if there is one already. */
  function twin(spec: WatchSpec, schedule: Schedule): Watch | undefined {
    const same = canonical({ spec, schedule });
    return d.store.list().find((w) => canonical({ spec: w.spec, schedule: w.schedule }) === same);
  }

  /** An address the watch may read: public http(s) only, and no host closed to the agent. */
  function address(raw: unknown): string {
    const text = typeof raw === "string" ? raw.trim() : "";
    let url: URL;
    try { url = new URL(text); } catch { throw new Error("url must be the page's full http or https address, as the user gave it or as you read it."); }
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("url must be the page's full http or https address.");
    if (checkNavigation(url.href) !== null || d.blocked?.(url.hostname.toLowerCase())) throw new Error(unreadText("refused"));
    return url.href;
  }

  function mailSpec(a: Record<string, unknown>): { spec: WatchSpec; label: string } {
    const from = typeof a.from === "string" ? a.from.trim() : "";
    const words = typeof a.words === "string" ? a.words.trim() : "";
    if ((a.from !== undefined && typeof a.from !== "string") || (a.words !== undefined && typeof a.words !== "string")) throw new Error("from and words must be text.");
    if (from === "" && words === "") throw new Error(t("watches.refuse.mail"));
    if (from !== "" && (from.length > FROM || !ADDRESS.test(from))) throw new Error(t("watches.refuse.mail"));
    if (words.length > MAIL_WORDS) throw new Error(`words must be at most ${MAIL_WORDS} characters.`);
    const named = typeof a.account === "string" && a.account.trim() !== "" ? a.account.trim() : undefined;
    if (named !== undefined && named.length > ACCOUNT) throw new Error(`account must be at most ${ACCOUNT} characters.`);
    let box: { id: string; label: string } | null;
    if (d.mailbox) box = d.mailbox(named);
    else box = named === undefined ? null : { id: named, label: named };
    if (!box) throw new Error(unreadText("mail"));
    return { spec: { kind: "mail", account: box.id, ...(from && { from }), ...(words && { words }) }, label: box.label };
  }

  /** What the call proposes, checked in code; throws a plain reason. */
  function proposal(a: Record<string, unknown>): Proposal {
    const title = typeof a.title === "string" ? a.title.trim() : "";
    if (!title || title.length > TITLE) throw new Error(`title must be 1 to ${TITLE} characters.`);
    const kind = a.kind;
    if (kind !== "price" && kind !== "list" && kind !== "text" && kind !== "mail") throw new Error('kind must be "price", "list", "text" or "mail".');
    const schedule = scheduleOf(a.schedule);
    if (kind === "mail") {
      const { spec, label } = mailSpec(a);
      return { title, spec, schedule, label };
    }
    if (kind === "price") return { title, spec: { kind, url: address(a.url), condition: priceCondition(a.condition) }, schedule };
    return { title, spec: { kind, url: address(a.url), condition: pageCondition(a.condition) }, schedule };
  }

  /** Why this proposal can't become a watch whatever the page says, or null. */
  function refused(p: Proposal): string | null {
    if (d.store.list().length >= MAX_WATCHES) return t("watches.full", { max: MAX_WATCHES });
    const other = twin(p.spec, p.schedule);
    return other ? t("watches.refuse.same", { title: pageQuote(shown(other.title, TITLE)) }) : null;
  }

  /** Why the page may not be read now, as page_goto would be told; null when it may. Nobody can be asked before the card, so "ask" is a no. */
  function closed(spec: WatchSpec): string | null {
    if (spec.kind === "mail" || !d.gate) return null;
    const verdict = d.gate(spec.url);
    if (verdict.kind === "allow") return null;
    return verdict.kind === "deny" ? verdict.reason : t("watches.refuse.askRead");
  }

  /** A first reading taken now. A refusal is the plain reason. */
  async function read(p: Proposal, signal: AbortSignal): Promise<Read | string> {
    const why = refused(p) ?? closed(p.spec);
    if (why !== null) return why;
    const r = await d.service.first(p.spec, signal, p.schedule);
    if (!r.ok) return r.reason;
    // Its address may have led to one already watched.
    const other = twin({ ...p.spec, ...r.patch.spec } as WatchSpec, p.schedule);
    return other ? t("watches.refuse.same", { title: pageQuote(shown(other.title, TITLE)) }) : r;
  }

  /** The reading a card will be made from: a fresh one kept, or one taken now. */
  async function reading(p: Proposal, signal: AbortSignal): Promise<Read | string> {
    prune();
    const key = canonical(p);
    const have = kept.get(key);
    if (have && fresh(have)) return have.reading;
    const r = await read(p, signal);
    if (typeof r === "string") return r;
    kept.set(key, { at: now(), reading: r });
    prune();
    return r;
  }

  /** The card, line by line, from the reading and the condition. */
  function card(p: Proposal, r: Read): string {
    const spec = { ...p.spec, ...(r.patch.spec ?? {}) } as WatchSpec;
    const currency = r.patch.identity?.currency || r.patch.last?.currency || r.patch.known?.currency || "";
    return [
      t("watches.card.title", { title: shown(p.title, TITLE) }),
      t("watches.card.source", { source: sourceOf(spec, p.label) }),
      t("watches.card.when", { when: describeSchedule(p.schedule) }),
      t("watches.card.tell", { condition: conditionText(spec, currency) }),
      ...(spec.kind === "mail" ? [t("watches.card.fromNow")] : r.lines),
      // A watch for stock never switches seller: an exact match elsewhere is only told.
      ...(spec.kind === "price" ? [t("watches.card.sellers"), t(spec.condition.when === "back" ? "watches.card.exactBack" : "watches.card.exact")] : []),
    ].join("\n");
  }

  function known(id: unknown): Watch {
    const w = typeof id === "string" ? d.store.get(id) : undefined;
    if (!w) throw new Error("No watch has that id; watch_list shows them. Nothing was changed.");
    return w;
  }

  /** What watch_set is asked to change, checked against the watch; throws a plain reason. */
  function change(a: Record<string, unknown>): { w: Watch; enabled?: boolean; schedule?: Schedule; condition?: PriceCondition | PageCondition } {
    const w = known(a.id);
    if (a.enabled !== undefined && typeof a.enabled !== "boolean") throw new Error("enabled must be true or false.");
    const enabled = a.enabled as boolean | undefined;
    const schedule = a.schedule === undefined ? undefined : scheduleOf(a.schedule);
    let condition: PriceCondition | PageCondition | undefined;
    if (a.condition !== undefined) {
      if (w.spec.kind === "mail") throw new Error("A mail watch's sender and words can't be changed; delete it and set up a new one if the user wants that.");
      condition = conditionOf(w.spec.kind, a.condition);
      if (condition.when === "back" && w.last?.stock === "unknown") throw new Error(t("watches.refuse.stock"));
    }
    if (enabled === undefined && !schedule && !condition) throw new Error("Give enabled, schedule or condition to change. Nothing was changed.");
    return { w, ...(enabled !== undefined && { enabled }), ...(schedule && { schedule }), ...(condition && { condition }) };
  }

  const tryCheck = async (f: () => unknown): Promise<string | null> => {
    try { await f(); return null; } catch (e) { return (e as Error).message; }
  };

  return [
    {
      name: "watch_create",
      avoidFor: IN_SCHEDULED_RUN,
      description: "Tell the user when a price, stock, page or mail changes.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          kind: { type: "string", enum: ["price", "list", "text", "mail"] },
          url: { type: "string" },
          account: { type: "string" },
          from: { type: "string", description: "mail: one sender address" },
          words: { type: "string", description: "mail" },
          condition: { type: "object", description: 'price: {"when":"below"|"above","target":N}|{"when":"change"|"drop"|"back"}. list, text: {"when":"any"|"words"|"sentence","words":[],"sentence":""}' },
          schedule: { type: "object", description: "As in automation_create; never once" },
        },
        required: ["title", "kind", "schedule"],
      },
      actionClass: "write-local",
      alwaysAsk: true,
      // The first reading is taken here: what can't be read is refused before the user is asked anything.
      check: async (a, context) => {
        let p: Proposal;
        // Refusals are Vunemi's own words; what came from a page is marked in them, and only that is fenced.
        try { p = proposal(a); } catch (e) { return ownWords((e as Error).message); }
        const r = await reading(p, context?.signal ?? new AbortController().signal);
        return typeof r === "string" ? ownWords(r) : null;
      },
      // Made after the check (agent-core waits for it), only from the reading it kept: what was read, never what the model said.
      previewAfterCheck: true,
      // Its refusals quote the page (variant names, addresses, a new card): fenced as untrusted, as page text is.
      untrustedRefusals: true,
      preview: async (a) => {
        const p = proposal(a);
        prune();
        const k = kept.get(canonical(p));
        if (!k || !fresh(k)) throw new Error("No reading.");
        return card(p, k.reading);
      },
      // Only the card approved for this call is set up: without one nothing is, and a page that changed since is shown again first.
      async run(a, ctx) {
        const p = proposal(a);
        const shownCard = ctx.approvedPreview;
        if (!shownCard) throw new Error(ownWords("No card was shown for this watch, so nothing was set up. Call watch_create again."));
        const key = canonical(p);
        prune();
        const k = kept.get(key);
        let r: Read;
        if (k && card(p, k.reading) === shownCard) r = k.reading;
        else {
          const again = await read(p, ctx.signal);
          if (typeof again === "string") throw new Error(ownWords(again));
          const newCard = card(p, again);
          if (newCard !== shownCard) {
            // Kept for the next card; this approval was for the old one.
            kept.set(key, { at: now(), reading: again });
            throw new Error(ownWords(`The page changed since the card was shown. Nothing was set up. Now it reads:\n${pageQuote(newCard)}\nCall watch_create again so the user sees this card.`));
          }
          r = again;
        }
        const other = twin({ ...p.spec, ...r.patch.spec } as WatchSpec, p.schedule);
        const why = refused(p) ?? (other ? t("watches.refuse.same", { title: pageQuote(shown(other.title, TITLE)) }) : null);
        if (why !== null) throw new Error(ownWords(why));
        const w = d.store.add({ title: p.title, spec: p.spec, schedule: p.schedule, ...r.patch }, now());
        kept.delete(key);
        return `Watching "${w.title}" (${w.spec.kind}). Now: ${r.now}. Checked ${JSON.stringify(w.schedule)} while Vunemi is open; the user is told by a notification only when the condition is met, and finds it on the Automations page. It only reads. Setting it up was the whole request: don't check anything now, just tell the user.`;
      },
    },
    {
      name: "watch_list",
      avoidFor: IN_SCHEDULED_RUN,
      description: "List the watches, with ids.",
      parameters: { type: "object", properties: {} },
      actionClass: "read",
      // Addresses and values come from the pages read.
      untrustedOutput: true,
      async run() {
        const items = d.store.list();
        if (items.length === 0) return "No watches.";
        return items.map((w) => {
          const source = w.spec.kind === "mail" ? [w.spec.account, w.spec.from && `from ${w.spec.from}`, w.spec.words && `words "${w.spec.words}"`].filter(Boolean).join(", ") : w.spec.url;
          const condition = w.spec.kind === "mail" ? "" : `; condition ${JSON.stringify(w.spec.condition)}`;
          const value = w.spec.kind === "price" && w.last ? `; now ${readingText(w.last)}` : "";
          const checked = w.lastCheckAt ? `; last checked ${new Date(w.lastCheckAt).toString()}` : "";
          const problem = w.unreadable ? `; problem: ${unreadText(w.unreadable)}` : "";
          return `- ${w.title} (${w.spec.kind}): ${source}${condition}; ${JSON.stringify(w.schedule)}; ${w.enabled ? "on" : "off"}${value}${checked}${problem}\n  id: ${w.id}`;
        }).join("\n");
      },
    },
    {
      name: "watch_set",
      avoidFor: IN_SCHEDULED_RUN,
      description: "Switch a watch off or on, or change how often or its condition. Approved on a card; can be undone.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "From watch_list" },
          enabled: { type: "boolean" },
          schedule: { type: "object", description: "As in watch_create" },
          condition: { type: "object", description: "As in watch_create; not for mail" },
        },
        required: ["id"],
      },
      actionClass: "write-local",
      alwaysAsk: true,
      check: (a) => tryCheck(() => change(a)),
      preview: async (a) => {
        const c = change(a);
        const title = shown(c.w.title, TITLE);
        const head = c.enabled === false ? t("watches.preview.off", { title }) : c.enabled === true ? t("watches.preview.on", { title }) : t("watches.preview.set", { title });
        return [
          head,
          ...(c.schedule ? [t("watches.card.when", { when: describeSchedule(c.schedule) })] : []),
          ...(c.condition && c.w.spec.kind !== "mail" ? [t("watches.card.tell", { condition: conditionText({ ...c.w.spec, condition: c.condition } as WatchSpec, currencyOf(c.w)) })] : []),
        ].join("\n");
      },
      async run(a, ctx) {
        const { w, enabled, schedule, condition } = change(a);
        if (!schedule && !condition && enabled === w.enabled) return `"${w.title}" is already ${enabled ? "on" : "off"}. Nothing was changed.`;
        const was = { enabled: w.enabled, schedule: w.schedule, spec: w.spec, met: w.met };
        const done = d.store.change(w.id, (s) => {
          if (enabled !== undefined) s.enabled = enabled;
          if (schedule) s.schedule = schedule;
          if (condition && s.spec.kind !== "mail") {
            s.spec = { ...s.spec, condition } as WatchSpec;
            // What holds now under the new condition is not news, as at set-up.
            if (s.spec.kind === "price") s.met = s.last ? judgePrice(s.spec.condition, s.last, {}).met : false;
          }
        });
        if (!done) throw new Error("No watch has that id; watch_list shows them. Nothing was changed.");
        const label = !schedule && !condition ? t(enabled ? "watches.undo.on" : "watches.undo.off", { title: w.title }) : t("watches.undo.set", { title: w.title });
        // Only what this call changed goes back: a switch to another seller since then stays.
        ctx.offerUndo(label, async () => {
          d.store.change(w.id, (s) => {
            if (enabled !== undefined) s.enabled = was.enabled;
            if (schedule) s.schedule = was.schedule;
            if (condition && s.spec.kind !== "mail" && was.spec.kind !== "mail") {
              s.spec = { ...s.spec, condition: was.spec.condition } as WatchSpec;
              if (was.met === undefined) delete s.met; else s.met = was.met;
            }
          });
        });
        const parts = [enabled !== undefined && `switched ${enabled ? "on" : "off"}`, schedule && `checked ${JSON.stringify(schedule)}`, condition && `condition ${JSON.stringify(condition)}`].filter(Boolean).join(", ");
        return `"${w.title}": ${parts}. The user can undo it from the activity log.`;
      },
    },
    {
      name: "watch_delete",
      avoidFor: IN_SCHEDULED_RUN,
      description: "Delete a watch. Approved on a card; can be undone.",
      parameters: {
        type: "object",
        properties: { id: { type: "string", description: "From watch_list" } },
        required: ["id"],
      },
      actionClass: "write-local",
      alwaysAsk: true,
      check: (a) => tryCheck(() => known(a.id)),
      preview: async (a) => {
        const w = known(a.id);
        return t("watches.preview.delete", { title: shown(w.title, TITLE), when: describeSchedule(w.schedule) });
      },
      async run(a, ctx) {
        const w = known(a.id);
        const removed = d.store.remove(w.id);
        if (!removed) throw new Error("No watch has that id; watch_list shows them. Nothing was changed.");
        ctx.offerUndo(t("watches.undo.delete", { title: w.title }), async () => {
          if (d.store.list().length >= MAX_WATCHES) throw new Error(t("watches.full", { max: MAX_WATCHES }));
          d.store.restore(removed);
        });
        return `Deleted the watch "${w.title}". The user can put it back from the activity log.`;
      },
    },
  ];
}

/** Where it looks: host and a short path, or the mailbox with its sender and words. */
function sourceOf(spec: WatchSpec, label?: string): string {
  if (spec.kind === "mail") {
    return [
      shown(label ?? spec.account, SOURCE),
      ...(spec.from ? [t("watches.card.mailFrom", { from: shown(spec.from, SOURCE) })] : []),
      ...(spec.words ? [t("watches.card.mailWords", { words: shown(spec.words, SOURCE) })] : []),
    ].join(" · ");
  }
  try {
    const url = new URL(spec.url);
    const path = url.pathname === "/" && !url.search ? "" : `${url.pathname}${url.search}`;
    return shown(`${url.host.replace(/^www\./, "")}${path}`, SOURCE);
  } catch {
    return shown(spec.url, SOURCE);
  }
}

/** The condition in the user's words; a price in the page's currency. */
function conditionText(spec: WatchSpec, currency: string): string {
  if (spec.kind === "mail") return t("watches.tell.mail");
  const c = spec.condition;
  switch (c.when) {
    case "below": case "above": return t(`watches.tell.${c.when}`, { target: priceText(c.target, currency) });
    case "change": case "drop": case "back": return t(`watches.tell.${c.when}`);
    case "any": return t(spec.kind === "list" ? "watches.tell.anyList" : "watches.tell.anyText");
    case "words": return t(spec.kind === "list" ? "watches.tell.wordsList" : "watches.tell.wordsText", { words: c.words.map((w) => shown(w, WORD)).join(", ") });
    case "sentence": return t("watches.tell.sentence", { sentence: shown(c.sentence, SENTENCE) });
  }
}

export const WATCH_INSTRUCTIONS = `Watches:
- Only when the user asks to be told of a change, call watch_create once for that request; never on your own initiative. The user approves a card made from Vunemi's own reading.
- url: for a price, the product's own page. Use an address the user gave or you read; never invent one, nor a target price: ask. account: only when several mailboxes are connected.
- Refused with a list of options: ask the user which one, then call it again with its address.
- A watch only reads and tells; it never buys, sends or fills in anything.`;
