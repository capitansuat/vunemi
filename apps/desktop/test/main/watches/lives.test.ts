// Watches that live through everything at once, by seeded chance: pages that move, walls, no network, locks, pauses, sleep,
// restarts, a model that fails one call in five, saves that fail. Whatever happened, what is told and kept is right.
// More of them: SEEDS=200 FROM=1 (the seed is in every message).

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatModel } from "@vunemi/agent-core";
import { setLocale } from "@vunemi/i18n";
import type { MailAccount, MessageSummary } from "@vunemi/mail";
import type { PageData } from "../../../src/main/watches/product.js";
import type { Unread } from "../../../src/main/watches/reader.js";
import { WatchService } from "../../../src/main/watches/service.js";
import { WatchStore } from "../../../src/main/watches/store.js";
import type { Watch, WatchEvent, WatchSpec } from "../../../src/main/watches/types.js";

const HOUR = 3_600_000;
const T0 = new Date(2026, 10, 30, 8, 0).getTime();
const GTIN = "2000000000015";
const URL_ = "https://shop.example/p/lamp";
const usage = { promptTokens: null, completionTokens: null, ttftMs: null, tokensPerSec: null };
const SEEDS = Number(process.env["SEEDS"] ?? 2);
const FROM = Number(process.env["FROM"] ?? 1);
const STEPS = 700;

const page = (more: Partial<PageData>): PageData => ({ url: URL_, title: "Lumo Desk Lamp | Shop", status: 200, markdown: "", whole: "", ld: [], micro: [], meta: {}, links: [], hasPassword: false, ...more });
const linkPage = (names: string[]) => page({ url: "https://jobs.example/list", links: names.map((n) => ({ href: `https://jobs.example/job/${n}`, text: `${n}, a vacancy in Elmford`, main: true })) });
const prose = (lines: string[]) => page({ url: "https://news.example/a", markdown: ["The first line stays.", "The second line stays.", "The third line stays.", "The fourth line stays.", "The fifth line stays.", ...lines].join("\n") });
const ld = (price: number, stock: string) => [JSON.stringify({ "@context": "https://schema.org", "@type": "Product", name: "Lumo Desk Lamp", gtin13: GTIN, offers: { "@type": "Offer", price, priceCurrency: "GBP", availability: `https://schema.org/${stock}` } })];
const word = (n: number) => [...String(n)].map((d) => "abcdefghij"[Number(d)]).join("");

function chance(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KINDS = ["below", "change", "drop", "back", "list", "list sentence", "text", "text sentence", "mail"] as const;
type Kind = (typeof KINDS)[number];

let dir: string;
beforeEach(() => { setLocale("en"); dir = mkdtempSync(join(tmpdir(), "vunemi-lives-")); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); setLocale("tr"); });

async function live(kind: Kind, seed: number): Promise<string[]> {
  const R = chance(seed * 7919 + KINDS.indexOf(kind));
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(R() * xs.length)] as T;
  const problems: string[] = [];
  let now = T0;
  const problem = (m: string) => void problems.push(`${kind}, seed ${seed}, ${((now - T0) / HOUR).toFixed(2)}h: ${m}`);

  // ---- The world ----
  let [online, locked, idle, low, model, off] = [true, false, true, false, R() < 0.7, null as string | null];
  let wall: Unread | null = null;
  let vague = false; // the page states nothing, only shows it
  let price = 549;
  let stock: "InStock" | "OutOfStock" = "InStock";
  let names = ["Baker", "Waiter", "Porter", "Driver", "Guard", "Cleaner"];
  let lines: string[] = [];
  const messages: MessageSummary[] = [];
  let made = 0;
  let during: (() => void) | null = null;
  let saving = false; // saves may fail now
  let steady = false; // and in the end they don't
  let reads: number[] = [];
  const calls: { at: number; sentence: boolean }[] = [];
  const notices: WatchEvent[] = [];
  let logged = 0;

  const open = () => {
    const s = new WatchStore(join(dir, `${kind}-${seed}.json`));
    const inner = s as unknown as { write(items: Watch[]): void };
    const write = inner.write.bind(s);
    inner.write = (items) => { if (saving && !steady && R() < 0.03) throw new Error("EPERM"); write(items); };
    return s;
  };
  let store = open();

  const chat: ChatModel = {
    id: "fake:lives",
    async chat(req) {
      const u = String(req.messages[1]?.content);
      calls.push({ at: now, sentence: u.includes("<wanted>") });
      if (!idle || low) problem("the model was asked while busy or low on battery");
      if (locked) problem("the model was asked while locked");
      now += 3_000;
      const fail = R();
      if (fail < 0.1) throw new Error("connection refused");
      if (fail < 0.2) return { text: "dunno", toolCalls: [], usage };
      let a: unknown = { same: true };
      if (u.includes("<wanted>")) {
        const hit = /Cook\w*|reopens \d+/.exec(u.slice(u.indexOf("<now>")));
        a = hit ? { words: hit[0], answer: "yes" } : { words: "", answer: "no" };
      } else if (u.includes("<page_text>")) a = stock === "OutOfStock" ? { kind: "out", words: "" } : { words: `£${price.toFixed(2)}`, kind: "price", price, currency: "GBP", stock: "in" };
      return { text: JSON.stringify(a), toolCalls: [], usage };
    },
  };
  let reading = 0;
  let generation = 0;
  const build = () => {
    const [g, st] = [++generation, store];
    return new WatchService({
      store: st,
      reader: {
        async read(_url, signal) {
          if (++reading > 1) problem("two pages read at once");
          now += 2_000;
          during?.();
          during = null;
          await new Promise((r) => setImmediate(r));
          reading--;
          if (signal.aborted) return { unread: "load" };
          if (!online) return { unread: "offline" };
          reads.push(now);
          if (wall) return { unread: wall };
          if (kind.startsWith("list")) return { page: linkPage(names) };
          if (kind.startsWith("text")) return { page: prose(lines) };
          const whole = `Shop\nLumo Desk Lamp\nEAN: ${GTIN}\n${stock === "OutOfStock" ? "Sold out" : `£${price.toFixed(2)}`}\nAdd to basket\nDelivery\n`;
          return { page: vague ? page({ whole }) : page({ whole, ld: ld(price, stock) }) };
        },
      },
      mail: () => ({ label: "x", async search() { now += 1_000; during?.(); during = null; if (wall) throw new Error("401"); reads.push(now); return [...messages].reverse().slice(0, 50); } }) as unknown as MailAccount,
      model: async () => (model ? chat : null),
      idle: () => idle, lowBattery: () => low, locked: () => locked, online: () => online, allowed: () => off,
      notify: (x, e) => {
        if (g !== generation) return;
        if (!st.get(x.id)?.enabled) problem("told of a watch that is deleted or paused");
        if (!st.get(x.id)?.events.some((k) => k.at === e.at && k.text === e.text)) problem("told what is not stored");
        if (locked || off) problem("told while locked or switched off");
        notices.push(e);
      },
      log: () => { if (g === generation) logged++; },
      now: () => now,
      wait: async () => {},
    });
  };
  let service = build();

  const target = 500;
  const spec: WatchSpec = kind === "mail" ? { kind: "mail", account: "a", from: "a@b.example" }
    : kind.startsWith("list") ? { kind: "list", url: "https://jobs.example/list", condition: kind === "list" ? { when: "any" } : { when: "sentence", sentence: "a cook is wanted" } }
      : kind.startsWith("text") ? { kind: "text", url: "https://news.example/a", condition: kind === "text" ? { when: "any" } : { when: "sentence", sentence: "the pool is open" } }
        : { kind: "price", url: URL_, condition: kind === "below" ? { when: "below", target } : { when: kind as "change" | "drop" | "back" } };
  const first = await service.first(spec, new AbortController().signal);
  if (!first.ok) throw new Error(first.reason);
  const { id } = store.add({ title: "T", spec, schedule: { kind: "hourly", every: 1 }, ...first.patch }, now);

  const tick = async () => {
    saving = true;
    service.tick();
    for (let i = 0; service.busy; i++) {
      if (i > 500) throw new Error(`${kind} ${seed}: still busy`);
      await new Promise((r) => setImmediate(r));
    }
    saving = false;
  };
  const toggle = (on: boolean) => void store.change(id, (w) => { w.enabled = on; });
  // Without the saves failing: what the user does is not what is tried here.
  const calmly = (f: () => void) => () => { const s = saving; saving = false; f(); saving = s; };

  const happen = async () => {
    const back = R(); // things come right again by themselves
    if (back < 0.25) online = true; else if (back < 0.45) locked = false; else if (back < 0.6) idle = true; else if (back < 0.7) low = false;
    else if (back < 0.8) off = null; else if (back < 0.85) wall = null; else if (back < 0.88) vague = false; else if (back < 0.9) toggle(true);
    const x = R();
    if (x < 0.03) online = false; else if (x < 0.05) locked = true; else if (x < 0.09) idle = !idle; else if (x < 0.1) low = true;
    else if (x < 0.11) model = !model; else if (x < 0.12) off = "off";
    else if (x < 0.14) wall = pick(["load", "challenge", "timeout", "http", "empty"] as const);
    else if (x < 0.16) vague = !vague;
    else if (x < 0.18) { now += HOUR * (1 + R() * 12); service.woke(); }
    else if (x < 0.19) { store = open(); service = build(); }
    else if (x < 0.2) toggle(false);
    else if (x < 0.205) { const w = store.remove(id); await tick(); if (w) store.restore(w); }
    else if (x < 0.22) during = calmly(pick([() => { locked = true; }, () => { online = false; }, () => { off = "off"; }, () => toggle(false), () => service.woke(), () => { idle = false; }]));
    else if (x < 0.26) { price = Math.round(price * (R() < 0.15 ? 0.3 + R() * 1.5 : 0.8 + R() * 0.4) * 100) / 100; if (price < 50 || price > 3_000) price = 549; }
    else if (x < 0.28) stock = stock === "InStock" ? "OutOfStock" : "InStock";
    else if (x < 0.31) names = [`${R() < 0.3 ? "Cook" : "Job"}${++made}`, ...names].slice(0, 30);
    else if (x < 0.312) names = Array.from({ length: 8 }, () => `Fresh${++made}`);
    else if (x < 0.33) lines = [...lines, R() < 0.5 ? `The pool reopens ${++made} for all of you` : `Some other news item called ${word(++made)}`].slice(-6);
    else if (x < 0.36) messages.push({ id: `m${++made}`, from: { name: "N", address: "a@b.example" }, subject: `S${made}`, date: new Date(now).toISOString(), mailbox: "INBOX", unread: true, hasAttachments: false, snippet: "" });
  };

  for (let i = 0; i < STEPS; i++) {
    now += 30_000 * (1 + Math.floor(R() * 10));
    await happen();
    await tick();
  }

  // ---- All is well again: everything settles, and then nothing is told or asked ----
  [online, locked, idle, low, off, wall, vague, model, during, steady] = [true, false, true, false, null, null, false, true, null, true];
  toggle(true);
  const calm = async (hours: number) => { for (const end = now + hours * HOUR; now < end;) { now += 5 * 60_000; await tick(); } };
  await calm(40);
  const [told, asked] = [notices.length, calls.length];
  reads = [];
  await calm(12);
  if (notices.length !== told) problem(`told on a day without news: ${notices.slice(told).map((e) => e.text).join(" / ")}`);
  if (calls.length !== asked) problem("the model was asked on a day without news");
  if (Math.abs(reads.length - 12) > 2) problem(`${reads.length} reads in 12 hours`);

  // ---- What was told and kept ----
  const w = store.get(id) as Watch;
  if (w.failures || w.unreadable || w.unjudged || w.doubtful || w.paused) problem(`left over: ${JSON.stringify([w.failures, w.unreadable, w.unjudged, w.doubtful, w.paused])}`);
  if (notices.length !== logged) problem("notifications and log lines differ");
  for (const e of w.events) if (!notices.some((n) => n.at === e.at && n.text === e.text)) problem(`kept but never told: ${e.text}`);
  const looks = calls.filter((c) => !c.sentence);
  looks.forEach((c, i) => { if (i > 0 && c.at - (looks[i - 1]?.at ?? 0) < 6 * HOUR - 10_000) problem("asked twice in six hours"); });
  const days = new Map<string, number>();
  for (const c of calls) if (c.sentence) days.set(new Date(c.at).toDateString(), (days.get(new Date(c.at).toDateString()) ?? 0) + 1);
  for (const [d, n] of days) if (n > 4) problem(`${n} sentence calls on ${d}`);

  const reports = notices.filter((e) => e.kind === "report");
  if (kind === "below" || kind === "change" || kind === "drop") {
    const amount = (s: string | undefined) => Number((/£([\d,.]+)/.exec(s ?? "")?.[1] ?? "").replace(/,/g, ""));
    const checked = reports.filter((e) => !e.text.includes("Not checked"));
    checked.forEach((e, i) => { if (i > 0 && amount(e.now) === amount(checked[i - 1]?.now)) problem(`told twice: ${e.now}`); });
    for (const e of checked) {
      if (kind === "drop" && !(amount(e.now) < amount(e.was))) problem(`told as a drop: ${e.was} to ${e.now}`);
      if (kind === "below" && !(amount(e.now) <= target)) problem(`told as below: ${e.now}`);
    }
    const doubts = reports.filter((e) => e.text.includes("Not checked")).map((e) => e.text);
    if (new Set(doubts).size !== doubts.length) problem("one doubtful price told twice");
    if (stock === "InStock") {
      if (w.last?.price !== price) problem(`kept ${w.last?.price}, it is ${price}`);
      if (kind === "change" && w.lastReported?.price !== price) problem(`told ${w.lastReported?.price}, it is ${price}`);
      if (kind === "drop" && !((w.lastReported?.price ?? Infinity) <= price)) problem(`told ${w.lastReported?.price}, it is ${price}`);
      if (kind === "below" && w.met !== price <= target) problem(`met ${w.met} at ${price}`);
    }
  }
  if (kind === "back" && (stock === "InStock") !== (w.met === true)) problem(`met ${w.met}, it is ${stock}`);
  if (kind === "mail") {
    const n = reports.reduce((sum, e) => sum + Number(/^\d+/.exec(e.text)?.[0]), 0);
    if (n !== messages.length) problem(`${n} messages told of ${messages.length}`);
  }
  if (kind.startsWith("list")) for (const n of names) if (!w.seen?.some((k) => k.endsWith(`/${n}`))) problem(`${n} was never seen`);
  if (kind.startsWith("text")) for (const l of lines) if (!w.lines?.includes(l)) problem(`"${l}" was never read`);
  if (kind.endsWith("sentence")) { const said = reports.map((e) => e.now); if (new Set(said).size !== said.length) problem(`told twice: ${said.join(" / ")}`); }
  return problems;
}

describe("a watch's life", () => {
  for (const kind of KINDS) it(`${kind}: whatever happens, it is right`, async () => {
    for (let seed = FROM; seed < FROM + SEEDS; seed++) expect(await live(kind, seed)).toEqual([]);
  }, 600_000);
});
