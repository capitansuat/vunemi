import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatModel, ChatRequest } from "@vunemi/agent-core";
import { setLocale, t } from "@vunemi/i18n";
import type { MailAccount, MessageSummary } from "@vunemi/mail";
import { seenWith } from "../../../src/main/watches/check-page.js";
import type { PageData } from "../../../src/main/watches/product.js";
import type { ReadResult, Unread } from "../../../src/main/watches/reader.js";
import { pieces, shown } from "../../../src/main/watches/say.js";
import { WatchService, type WatchDeps } from "../../../src/main/watches/service.js";
import { WatchStore } from "../../../src/main/watches/store.js";
import type { Found, NewWatch, PageCondition, PriceCondition, Watch, WatchEvent } from "../../../src/main/watches/types.js";

const HOUR = 3_600_000;
const MIN = 60_000;
const T0 = new Date(2026, 10, 30, 8, 0).getTime();
const GTIN = "2000000000015";
const URL_ = "https://shop.example/p/lamp";
const usage = { promptTokens: null, completionTokens: null, ttftMs: null, tokensPerSec: null };

// ---- Pages ----

const page = (more: Partial<PageData> = {}): PageData => ({ url: URL_, title: "Lumo Desk Lamp | Shop", status: 200, markdown: "", whole: "", ld: [], micro: [], meta: {}, links: [], hasPassword: false, ...more });
/** A page that states its product. */
const stated = (price: number, stock: "InStock" | "OutOfStock" = "InStock", more: Partial<PageData> = {}): PageData => page({
  ld: [JSON.stringify({ "@context": "https://schema.org", "@type": "Product", name: "Lumo Desk Lamp", gtin13: GTIN, offers: { "@type": "Offer", price, priceCurrency: "GBP", availability: `https://schema.org/${stock}` } })], ...more,
});
/** A page that states nothing; its text shows this price. */
const text = (price: string, more = ""): PageData => page({ whole: `Shop\nLumo Desk Lamp\nEAN: ${GTIN}\n${price}\nAdd to basket\nDelivery in two days\n${more}` });
const linkPage = (names: string[]): PageData => page({ url: "https://jobs.example/list", links: names.map((n) => ({ href: `https://jobs.example/job/${encodeURIComponent(n)}`, text: `${n}, a vacancy in Elmford`, main: true })) });
const prose = (lines: string[]): PageData => page({ url: "https://news.example/a", markdown: ["The first line stays.", "The second line stays.", "The third line stays.", "The fourth line stays.", "The fifth line stays.", ...lines].join("\n") });
const unread = (reason: Unread): ReadResult => ({ unread: reason });

// ---- The service with stand-ins ----

type Answer = PageData | ReadResult | ((signal: AbortSignal) => ReadResult | Promise<ReadResult>);

let dir: string;
let store: WatchStore;
let now: number;
let answer: Answer;
let reads: string[];
let asked: ChatRequest[];
let says: unknown;
let notices: WatchEvent[];
let logs: WatchEvent[];
let sellersAsked: number;
let state: { idle: boolean; low: boolean; locked: boolean; online: boolean; off: string | null; model: boolean; found: Found; mail: MailAccount | undefined; gate: "allow" | "ask" | "deny" };
let gated: string[];
let service: WatchService;

const model: ChatModel = {
  id: "fake:watch",
  async chat(req) {
    asked.push(req);
    const said = typeof says === "function" ? await (says as (r: ChatRequest) => unknown)(req) : says;
    return { text: typeof said === "string" ? said : JSON.stringify(said), toolCalls: [], usage };
  },
};

function make(more: Partial<WatchDeps> = {}): WatchService {
  return new WatchService({
    store,
    reader: {
      async read(url, signal) {
        reads.push(url);
        if (typeof answer === "function") return answer(signal);
        return "url" in answer ? { page: answer } : answer;
      },
    },
    mail: () => state.mail,
    model: async () => (state.model ? model : null),
    idle: () => state.idle,
    lowBattery: () => state.low,
    locked: () => state.locked,
    online: () => state.online,
    allowed: () => state.off,
    gate: (url) => { gated.push(url); return state.gate === "allow" ? { kind: "allow" } : { kind: state.gate, reason: "Read actions are disabled in this app." }; },
    notify: (_w, e) => void notices.push(e),
    log: (_w, e) => void logs.push(e),
    now: () => now,
    sellers: async () => { sellersAsked++; return state.found; },
    wait: async () => {},
    ...more,
  });
}

beforeEach(() => {
  setLocale("en");
  dir = mkdtempSync(join(tmpdir(), "vunemi-watching-"));
  store = new WatchStore(join(dir, "watches.json"));
  now = T0;
  answer = stated(549);
  reads = [];
  asked = [];
  says = "";
  notices = [];
  logs = [];
  sellersAsked = 0;
  state = { idle: true, low: false, locked: false, online: true, off: null, model: true, found: { none: true }, mail: undefined, gate: "allow" };
  gated = [];
  service = make();
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); setLocale("tr"); });

/** Until the running check has ended. */
async function quiet(): Promise<void> {
  // A few stand-ins wait on real timers: under a loaded machine that may take a while.
  for (const until = Date.now() + 5_000; Date.now() < until;) {
    for (let i = 0; i < 50; i++) {
      await new Promise((r) => setImmediate(r));
      if (!service.busy) return;
    }
    await new Promise((r) => setTimeout(r, 1));
  }
  throw new Error("still busy");
}
async function tick(): Promise<void> { service.tick(); await quiet(); }
/** Ticks every five minutes, as long as it lasts. */
async function pass(ms: number, step = 5 * MIN): Promise<void> {
  for (const end = now + ms; now < end;) { now += step; await tick(); }
}
/** The next hour's check. */
async function hour(next?: Answer): Promise<void> { if (next !== undefined) answer = next; now += HOUR; await tick(); }

const priced = (condition: PriceCondition = { when: "change" }, more: Partial<Watch> = {}): NewWatch => ({
  title: "Lamp", spec: { kind: "price", url: URL_, condition }, schedule: { kind: "hourly", every: 1 }, createdAt: T0,
  identity: { name: "Lumo Desk Lamp", gtin: GTIN, currency: "GBP" }, last: { price: 549, currency: "GBP", stock: "in" },
  lastReported: { price: 549, currency: "GBP", stock: "in" }, known: { price: 549, currency: "GBP" }, met: false, ...more,
});
const addPrice = (condition?: PriceCondition, more?: Partial<Watch>) => store.add(priced(condition, more), T0).id;
async function addPage(kind: "list" | "text", condition: PageCondition, from: PageData): Promise<string> {
  answer = from;
  const r = await service.first({ kind, url: from.url, condition }, new AbortController().signal);
  if (!r.ok) throw new Error(r.reason);
  reads = [];
  return store.add({ title: "T", spec: { kind, url: from.url, condition }, schedule: { kind: "hourly", every: 1 }, ...r.patch }, T0).id;
}
const w = (id: string): Watch => { const x = store.get(id); if (!x) throw new Error("gone"); return x; };
const stored = () => readFileSync(join(dir, "watches.json"), "utf8");
const priceSaid = (words: string, price: number) => ({ words, kind: "price", price, currency: "GBP", stock: "in" });

// ---- Tests ----

describe("a day without news", () => {
  it("checks every hour, asks no model and says nothing", async () => {
    const id = addPrice();
    await pass(24 * HOUR);
    expect(reads).toHaveLength(24);
    expect([asked.length, notices.length, logs.length]).toEqual([0, 0, 0]);
    expect(w(id)).toMatchObject({ failures: 0, events: [], last: { price: 549 }, lastCheckAt: now });
  });

  it("nor for a list, a text, mail or a page that can't be read", async () => {
    await addPage("list", { when: "sentence", sentence: "a cook is wanted" }, linkPage(["Baker", "Waiter"]));
    await addPage("text", { when: "sentence", sentence: "the pool is open" }, prose([]));
    addPrice({ when: "change" }, { spec: { kind: "price", url: "https://wall.example/", condition: { when: "change" } } });
    answer = linkPage(["Baker", "Waiter"]);
    service = make({ reader: { async read(url) { reads.push(url); return url.includes("wall") ? unread("challenge") : url.includes("jobs") ? { page: linkPage(["Baker", "Waiter"]) } : { page: prose([]) }; } } });
    await pass(24 * HOUR);
    expect(asked).toHaveLength(0);
    expect(notices.map((e) => e.kind)).toEqual(["unreadable"]);
  });
});

describe("a report", () => {
  it("is one event, one notification and one line in the log", async () => {
    const id = addPrice({ when: "below", target: 500 });
    await hour(stated(499));
    const event = { at: now, kind: "report", text: "The price is now £499.00, at or below £500.00.", was: "£549.00 · in stock", now: "£499.00 · in stock", url: URL_ };
    expect(w(id).events).toEqual([event]);
    expect(notices).toEqual([event]);
    expect(logs).toEqual([event]);
    expect(w(id)).toMatchObject({ met: true, lastReported: { price: 499 }, known: { price: 499, currency: "GBP" }, last: { price: 499 } });
    await hour();
    await hour(stated(520));
    await hour(stated(499));
    expect(notices).toHaveLength(1); // the same number is never told twice
  });

  it("is in the user's language, and the rest says what it is", async () => {
    setLocale("tr");
    addPrice({ when: "drop" });
    await hour(stated(500));
    expect(notices[0]?.text).toBe("Fiyat düştü: £549,00 iken £500,00 oldu.");
    setLocale("en");
    const back = addPrice({ when: "back" }, { last: { price: null, currency: "GBP", stock: "out" }, lastReported: { price: null, currency: "GBP", stock: "out" } });
    await service.checkNow(back);
    expect(notices.at(-1)?.text).toBe("Back in stock: £500.00.");
  });

  it("is logged though the notification failed, and the watch goes on", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    service = make({ notify: () => { throw new Error("no notifications"); } });
    const id = addPrice();
    await hour(stated(500));
    expect(logs).toHaveLength(1);
    expect(w(id).failures).toBe(0);
  });

  it("keeps what was known of the product, and adds what was not", async () => {
    const id = addPrice({ when: "change" }, { identity: { name: "Lumo Desk Lamp", gtin: GTIN } });
    await hour(stated(549));
    expect(w(id).identity).toEqual({ name: "Lumo Desk Lamp", gtin: GTIN, currency: "GBP" });
  });

  it("is not made for the first price there is to compare with", async () => {
    const id = addPrice({ when: "change" }, { last: { price: null, currency: "GBP", stock: "out" }, lastReported: { price: null, currency: "GBP", stock: "out" }, known: undefined });
    await hour(stated(500));
    expect(notices).toHaveLength(0);
    expect(w(id).lastReported).toMatchObject({ price: 500 });
    await hour(stated(510));
    expect(notices).toHaveLength(1);
  });
});

describe("a page that can't be read", () => {
  it("is told once after three in a row, and again only after a good reading and three more", async () => {
    const id = addPrice();
    answer = unread("challenge");
    await hour(); await hour();
    expect(notices).toHaveLength(0);
    expect(w(id)).toMatchObject({ failures: 2, unreadable: "challenge" });
    await hour();
    expect(notices.map((e) => [e.kind, e.text])).toEqual([["unreadable", "It couldn't be checked three times in a row. The site wants to check that a person is visiting."]]);
    for (let i = 0; i < 5; i++) await hour();
    expect(notices).toHaveLength(1);
    await hour(stated(549));
    expect(w(id)).toMatchObject({ failures: 0 });
    expect(w(id).unreadable).toBeUndefined();
    await hour(unread("timeout")); await hour();
    expect(notices).toHaveLength(1);
    await hour();
    expect(notices).toHaveLength(2);
    expect(asked).toHaveLength(0);
    expect(w(id).last).toMatchObject({ price: 549 });
  });

  it("is a failure for a list or a text that is gone", async () => {
    const id = await addPage("list", { when: "any" }, linkPage(["Baker", "Waiter"]));
    answer = unread("gone");
    await hour(); await hour(); await hour();
    expect(w(id)).toMatchObject({ failures: 3, unreadable: "gone" });
    expect(notices).toHaveLength(1);
    expect(sellersAsked).toBe(0);
  });

  it("counts for nothing while the network is away, and is tried again a little later", async () => {
    const id = addPrice();
    await hour(unread("offline"));
    expect(w(id)).toMatchObject({ failures: 0 });
    expect(w(id).lastSlot).toBeUndefined();
    now += MIN; await tick();
    expect(reads).toHaveLength(1);
    answer = stated(549);
    now += 5 * MIN; await tick();
    expect(reads).toHaveLength(2);
    expect(w(id).lastSlot).toBe(T0 + HOUR);
    // It went while the page was read.
    await hour(() => { state.online = false; return unread("load"); });
    expect(w(id).failures).toBe(0);
  });

  it("an unexpected error is a failure, not silence", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const id = addPrice();
    answer = () => { throw new Error("boom"); };
    await hour(); await hour(); await hour();
    expect(w(id)).toMatchObject({ failures: 3, unreadable: "failed" });
    expect(notices).toHaveLength(1);
  });
});

describe("gone or out of stock", () => {
  it("asks other sellers the second time, not the first, and once a day", async () => {
    const id = addPrice();
    await hour(unread("gone"));
    expect(sellersAsked).toBe(0);
    expect(w(id)).toMatchObject({ failures: 0, outStreak: 1, last: { price: null, gone: true }, known: { price: 549 } });
    await hour();
    expect(sellersAsked).toBe(1);
    await pass(13 * HOUR, HOUR);
    expect(sellersAsked).toBe(1);
    await pass(2 * HOUR, HOUR); // past midnight
    expect(sellersAsked).toBe(2);
    expect(asked).toHaveLength(0);
  });

  it("starts again with a reading that is not", async () => {
    addPrice();
    await hour(stated(549, "OutOfStock")); await hour(stated(549)); await hour(stated(549, "OutOfStock"));
    expect(sellersAsked).toBe(0);
    await hour();
    expect(sellersAsked).toBe(1);
    expect(notices).toHaveLength(0);
  });

  it("not while one waits for the user's answer", async () => {
    addPrice({ when: "change" }, { candidate: { url: "https://b.example/", name: "Lamp", price: 5, currency: "GBP", why: ["name"] } });
    for (let i = 0; i < 4; i++) await hour(stated(549, "OutOfStock"));
    expect(sellersAsked).toBe(0);
  });

  it("tells in stock elsewhere once", async () => {
    const id = addPrice({ when: "back" });
    state.found = { report: { identity: { name: "Lumo Desk Lamp" }, price: 530, currency: "GBP", stock: "in", condition: "new", source: "ld", url: "https://www.other.example/lamp" } };
    answer = stated(549, "OutOfStock");
    await pass(60 * HOUR, HOUR);
    expect(sellersAsked).toBe(3);
    expect(notices).toEqual([expect.objectContaining({ kind: "report", text: "In stock at other.example: £530.00. Delivery cost is not compared.", url: "https://www.other.example/lamp" })]);
    expect(w(id).spec).toMatchObject({ url: URL_ });
  });

  it("survives a search that fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    service = make({ sellers: async () => { throw new Error("no"); } });
    const id = addPrice();
    await hour(unread("gone")); await hour();
    expect(w(id)).toMatchObject({ failures: 0, outStreak: 2 });
  });

  it("a page that stays gone is told once", async () => {
    const id = addPrice();
    answer = unread("gone");
    for (let i = 0; i < 10; i++) await hour();
    expect(notices.map((e) => [e.kind, e.text])).toEqual([["unreadable", "The product's page no longer exists."]]);
    expect(w(id).last).toMatchObject({ gone: true });
    await hour(stated(549));
    answer = unread("gone");
    for (let i = 0; i < 5; i++) await hour();
    expect(notices).toHaveLength(2);
  });
});

describe("when a check may run", () => {
  it("not while locked, and no slot is spent", async () => {
    const id = addPrice();
    state.locked = true;
    await pass(3 * HOUR);
    expect(reads).toHaveLength(0);
    expect(w(id).lastSlot).toBeUndefined();
    state.locked = false;
    await tick();
    expect(reads).toHaveLength(1);
  });

  it("not with its connection off: it is paused with the reason, and goes on when it is on", async () => {
    const id = addPrice();
    state.off = "Reading pages is off.";
    await hour();
    expect(reads).toHaveLength(0);
    expect(w(id)).toMatchObject({ paused: "Reading pages is off.", enabled: true, failures: 0 });
    expect(await service.checkNow(id)).toBe(false);
    state.off = null;
    await tick();
    expect(reads).toHaveLength(1);
    expect(w(id).paused).toBeUndefined();
  });

  it("reading pages denied (R56): a page watch is held, not read, its row says why, nothing told; ask doesn't hold it; allowed again, it goes on", async () => {
    const id = addPrice();
    state.gate = "deny";
    await hour();
    await hour();
    expect(reads).toEqual([]);
    expect(gated).toContain(URL_);
    expect(w(id)).toMatchObject({ paused: t("watches.off.denied"), enabled: true, failures: 0 });
    expect(w(id).lastCheckAt).toBeUndefined();
    expect([notices.length, logs.length]).toEqual([0, 0]);
    // Run now as well.
    expect(await service.checkNow(id)).toBe(false);
    expect(reads).toEqual([]);
    // Ask was answered when it was set up.
    state.gate = "ask";
    await tick();
    expect(reads).toEqual([URL_]);
    expect(w(id).paused).toBeUndefined();
    state.gate = "deny";
    await tick();
    expect(w(id).paused).toBe(t("watches.off.denied"));
    state.gate = "allow";
    await hour();
    expect(reads).toEqual([URL_, URL_]);
    expect(w(id).paused).toBeUndefined();
  });

  it("reading pages denied (R56): a mail watch isn't held, and its sender is never put to the page gate", async () => {
    const id = store.add({ title: "M", spec: { kind: "mail", account: "a", words: "x" }, schedule: { kind: "hourly", every: 1 }, seen: [] }, T0).id;
    state.gate = "deny";
    await hour();
    expect(w(id).paused).toBeUndefined();
    expect(gated).toEqual([]);
  });

  it("nine hours of sleep and no network yet: one check once there is, and no failure", async () => {
    const id = addPrice();
    now += 9 * HOUR + 20 * MIN;
    state.online = false;
    answer = unread("load");
    service.woke();
    for (let s = 0; s <= 90; s += 30) { await tick(); now += 30_000; }
    expect(reads).toHaveLength(0);
    state.online = true;
    answer = stated(549);
    await tick();
    for (let i = 0; i < 4; i++) { now += 30_000; await tick(); }
    expect(reads).toHaveLength(1);
    expect(w(id)).toMatchObject({ failures: 0, lastSlot: T0 + 9 * HOUR });
    expect(notices).toHaveLength(0);
  });

  it("not in the first minute after waking, online or not; what was running is ended", async () => {
    const id = addPrice();
    let let_go = (_r: ReadResult): void => {};
    answer = () => new Promise((r) => { let_go = r; });
    now += HOUR;
    service.tick();
    now += 8 * HOUR;
    service.woke();
    let_go(unread("timeout"));
    await quiet();
    expect(w(id)).toMatchObject({ failures: 0 });
    expect(w(id).lastSlot).toBeUndefined();
    answer = stated(549);
    now += 59_000; await tick();
    expect(reads).toHaveLength(1);
    now += 5 * MIN; await tick();
    expect(reads).toHaveLength(2);
    // Run now meanwhile is the user's, but what can't be read is not counted.
    service.woke();
    for (const reason of ["load", "gone"] as const) {
      answer = unread(reason);
      await service.checkNow(id);
      expect(w(id)).toMatchObject({ failures: 0, outStreak: 0 });
    }
  });

  it("waking ends the read that slept, and the tick waits a minute", async () => {
    addPrice();
    let aborted = false;
    answer = (signal) => new Promise((resolve) => signal.addEventListener("abort", () => { aborted = true; resolve(unread("load")); }));
    const done = service.checkNow(store.list()[0]!.id);
    service.woke();
    await done;
    expect(aborted).toBe(true);
    answer = stated(549);
    now += HOUR;
    service.woke();
    now += 59_000; await tick();
    expect(reads).toHaveLength(1);
    now += 1_000; await tick();
    expect(reads).toHaveLength(2);
  });

  it("writes the slot before the check; one noticed over twelve hours late is spent without one", async () => {
    const id = store.add(priced({ when: "change" }, { schedule: { kind: "daily", time: "09:00" } }), T0).id;
    answer = () => { expect(w(id).lastSlot).toBe(T0 + HOUR); return { page: stated(549) }; };
    now = T0 + HOUR + 10 * MIN;
    await tick();
    expect(reads).toHaveLength(1);
    now = T0 + HOUR + 24 * HOUR + 12 * HOUR + MIN;
    await tick();
    expect(reads).toHaveLength(1);
    expect(w(id).lastSlot).toBe(T0 + 25 * HOUR);
  });

  it("one at a time, the one that has waited longest first, and none that is off or runs once", async () => {
    const add = (n: string, more: Partial<Watch>) => store.add(priced({ when: "change" }, { spec: { kind: "price", url: `https://${n}.example/`, condition: { when: "change" } }, ...more }), T0);
    add("later", { schedule: { kind: "hourly", every: 2 } });
    add("sooner", { schedule: { kind: "hourly", every: 1 } });
    add("off", { enabled: false });
    add("once", { schedule: { kind: "once", at: "2026-11-30T08:30" } });
    add("off", { enabled: false });
    now = T0 + HOUR; // only "sooner" is due
    store.change(store.list()[1]!.id, (x) => { x.createdAt = T0 - 30 * MIN; });
    now = T0 + 2 * HOUR;
    service.tick(); service.tick();
    await quiet();
    expect(reads).toEqual(["https://sooner.example/"]);
    await tick();
    await tick();
    expect(reads).toEqual(["https://sooner.example/", "https://later.example/"]);
  });

  it("Run now spends no slot, works on a paused watch, and says no to an unknown one or while busy", async () => {
    const id = addPrice({ when: "change" }, { enabled: false });
    now += 10 * MIN;
    answer = stated(500);
    const done = service.checkNow(id);
    expect(service.busy).toBe(true);
    expect(await service.checkNow(id)).toBe(false);
    expect(await done).toBe(true);
    expect(w(id).lastSlot).toBeUndefined();
    expect(notices).toHaveLength(1);
    expect(await service.checkNow("nobody")).toBe(false);
    state.online = false;
    expect(await service.checkNow(id)).toBe(false);
    state.online = true; state.locked = true;
    expect(await service.checkNow(id)).toBe(false);
  });
});

describe("what happens while a page is read", () => {
  /** Runs a due check whose read does this and then shows another price. */
  async function during(does: (id: string, signal: AbortSignal) => void): Promise<{ id: string; before: string }> {
    const id = addPrice();
    let before = "";
    await hour((signal) => { does(id, signal); before = stored(); return { page: stated(500) }; });
    return { id, before };
  }

  it("deleted: nothing told, nothing written", async () => {
    const { id, before } = await during((x) => store.remove(x));
    expect(store.get(id)).toBeUndefined();
    expect([notices.length, logs.length, stored()]).toEqual([0, 0, before]);
  });

  it("paused: nothing told, nothing written", async () => {
    const { id, before } = await during((x) => { store.change(x, (s) => { s.enabled = false; }); });
    expect(w(id).last).toMatchObject({ price: 549 });
    expect([notices.length, logs.length, stored()]).toEqual([0, 0, before]);
    // Run now as well.
    store.change(id, (s) => { s.enabled = true; });
    answer = () => { store.change(id, (s) => { s.enabled = false; }); return { page: stated(500) }; };
    await service.checkNow(id);
    expect([notices.length, w(id).last?.price]).toEqual([0, 549]);
  });

  it.each([
    ["locked", () => { state.locked = true; }],
    ["its connection switched off", () => { state.off = "off"; }],
    ["reading pages denied", () => { state.gate = "deny"; }],
    ["ended from outside", () => service.stop()],
    ["another page", (id: string) => { store.change(id, (s) => { s.spec = { kind: "price", url: "https://b.example/", condition: { when: "change" } }; }); }],
  ])("%s: no check at all, and it is due again", async (_what, does) => {
    const { id } = await during(does);
    expect(notices).toHaveLength(0);
    expect(w(id)).toMatchObject({ failures: 0, last: { price: 549 } });
    expect(w(id).lastCheckAt).toBeUndefined();
    expect(w(id).lastSlot).toBeUndefined();
  });

  it("a tick ends the read of a watch that is gone", async () => {
    const id = addPrice();
    let aborted = false;
    answer = (signal) => new Promise((resolve) => signal.addEventListener("abort", () => { aborted = true; resolve(unread("load")); }));
    now += HOUR;
    service.tick();
    service.tick();
    expect(aborted).toBe(false);
    store.remove(id);
    service.tick();
    expect(aborted).toBe(true);
    await quiet();
    expect(notices).toHaveLength(0);
  });

  it("settle ends the read of a watch paused or deleted meanwhile, at once", async () => {
    for (const change of [(id: string) => store.change(id, (s) => { s.enabled = false; }), (id: string) => store.remove(id)]) {
      const id = addPrice();
      let aborted = false;
      answer = (signal) => new Promise((resolve) => signal.addEventListener("abort", () => { aborted = true; resolve(unread("load")); }));
      now += HOUR;
      service.tick();
      service.settle();
      expect(aborted).toBe(false);
      change(id);
      service.settle();
      expect(aborted).toBe(true);
      await quiet();
      expect(notices).toHaveLength(0);
      store.remove(id);
    }
  });

  it("deleted or paused while the model is asked", async () => {
    const id = addPrice();
    says = () => { store.change(id, (s) => { s.enabled = false; }); return priceSaid("£300.00", 300); };
    await hour(text("£300.00"));
    expect(asked).toHaveLength(1);
    expect([notices.length, w(id).last?.price]).toEqual([0, 549]);
  });
});

describe("a price in doubt", () => {
  it("is asked of the model, kept with its place, judged and told once", async () => {
    const id = addPrice();
    says = priceSaid("£300.00", 300);
    await hour(text("£300.00"));
    expect(asked).toHaveLength(1);
    expect(asked[0]?.tools).toEqual([]);
    expect(notices.map((e) => e.text)).toEqual(["The price changed from £549.00 to £300.00."]);
    expect(w(id)).toMatchObject({ last: { price: 300 }, known: { price: 300, currency: "GBP" }, failures: 0, rung2At: now, identity: { name: "Lumo Desk Lamp", gtin: GTIN } });
    expect(w(id).doubtful).toBeUndefined();
    expect(w(id).place).toContain("#!");
    await hour();
    expect(asked).toHaveLength(1);
    expect(notices).toHaveLength(1);
    expect(w(id).last).toMatchObject({ price: 300 });
  });

  it("is not asked twice in six hours, nor ever of the same text", async () => {
    const id = addPrice();
    says = { kind: "other" };
    await hour(text("£300.00", "a"));
    expect(w(id)).toMatchObject({ failures: 0, unjudged: { why: "price", n: 1 }, last: { price: 549 } });
    for (const x of ["b", "c", "d", "e", "f"]) await hour(text("£300.00", x));
    expect(asked).toHaveLength(1);
    expect(w(id)).toMatchObject({ doubtful: "none", unjudged: { n: 1 } });
    await hour(text("£300.00", "g"));
    expect(asked).toHaveLength(2);
    for (let i = 0; i < 20; i++) await hour();
    expect(asked).toHaveLength(2);
    expect(notices.map((e) => e.kind)).toEqual(["unreadable"]);
  });

  it("counts the digits: another number in the same words is another text", async () => {
    addPrice();
    says = { kind: "other" };
    await hour(text("£300.00"));
    now += 6 * HOUR;
    await hour(text("£301.00"));
    expect(asked).toHaveLength(2);
  });

  it("out of stock and gone count like stock and like a page that is not there, on text read again too", async () => {
    for (const kind of ["out", "gone"] as const) {
      asked = []; sellersAsked = 0;
      const id = addPrice();
      says = { kind };
      await hour(text("no price"));
      expect(w(id)).toMatchObject({ outStreak: 1, last: { price: null, stock: "out" }, failures: 0 });
      await hour();
      expect([asked.length, sellersAsked, w(id).outStreak]).toEqual([1, 1, 2]);
      store.remove(id);
    }
  });

  it("is never asked of a variant only its address or stated codes tell", async () => {
    for (const how of [{ at: URL_ }, { told: "page" as const }]) {
      const id = addPrice({ when: "change" }, { identity: { name: "Lumo Desk Lamp", gtin: GTIN, currency: "GBP", ...how } });
      await hour(text("£300.00")); await hour(); await hour();
      expect(asked).toHaveLength(0);
      expect(w(id)).toMatchObject({ failures: 0, unjudged: { why: "price", n: 3, told: true } });
      store.remove(id);
    }
    expect(notices.map((e) => e.kind)).toEqual(["unreadable", "unreadable"]);
  });

  it("waits while the computer is at work or low on battery, and is looked at when it is not, without reading on every tick", async () => {
    const id = addPrice();
    says = priceSaid("£300.00", 300);
    state.idle = false;
    await hour(text("£300.00"));
    expect(w(id)).toMatchObject({ doubtful: "none", failures: 0 });
    for (let i = 0; i < 20; i++) { now += 30_000; await tick(); }
    state.idle = true; state.low = true;
    for (let i = 0; i < 20; i++) { now += 30_000; await tick(); }
    expect([reads.length, asked.length]).toEqual([1, 0]);
    state.low = false;
    now += 30_000; await tick();
    expect([reads.length, asked.length, notices.length]).toEqual([2, 1, 1]);
    expect(w(id).doubtful).toBeUndefined();
    expect(w(id).lastSlot).toBe(T0 + HOUR);
  });

  it("is read again for that at most once in six hours, and a look that can't read it is no failure", async () => {
    const id = store.add(priced({ when: "change" }, { schedule: { kind: "daily", time: "09:00" } }), T0).id;
    state.idle = false;
    await hour(text("£300.00"));
    state.idle = true;
    answer = unread("timeout");
    await pass(5 * HOUR);
    expect(reads).toHaveLength(2);
    expect(w(id)).toMatchObject({ failures: 0, doubtful: "none" });
    answer = text("£300.00");
    says = priceSaid("£300.00", 300);
    await pass(2 * HOUR);
    expect([reads.length, asked.length, notices.length]).toEqual([3, 1, 1]);
  });

  it("the rules hold across a restart", async () => {
    const id = addPrice();
    says = { kind: "other" };
    await hour(text("£300.00", "a"));
    store = new WatchStore(join(dir, "watches.json"));
    service = make();
    await hour(text("£300.00", "b"));
    expect(asked).toHaveLength(1);
    expect(w(id).doubtful).toBe("none");
  });

  it("a model that never answers leaves it to be looked at after six hours", async () => {
    const id = addPrice();
    let aborted = false;
    says = (r: ChatRequest) => new Promise((resolve) => r.signal?.addEventListener("abort", () => { aborted = true; resolve(""); }));
    answer = text("£300.00");
    now += HOUR;
    service.tick();
    await new Promise((r) => setTimeout(r, 5));
    service.stop();
    await quiet();
    expect(aborted).toBe(true);
    expect(w(id)).toMatchObject({ failures: 0, doubtful: "none", rung2At: now });
    says = priceSaid("£300.00", 300);
    for (let i = 0; i < 5; i++) await hour();
    expect(asked).toHaveLength(1);
    await hour();
    expect(asked).toHaveLength(2);
    expect(notices).toHaveLength(1);
  });
});

describe("without a model", () => {
  beforeEach(() => { state.model = false; });

  it("a doubtful price is told once as not checked, each value once, and never as met", async () => {
    const id = addPrice({ when: "below", target: 400 });
    await hour(text("£300.00"));
    expect(notices.map((e) => [e.kind, e.text, e.now])).toEqual([["report", "The page now shows £300.00. Not checked: Vunemi can't be sure it is this product's price.", "£300.00"]]);
    expect(w(id)).toMatchObject({ met: false, last: { price: 549 }, lastReported: { price: 549 }, known: { price: 549 }, doubtful: "none", failures: 0 });
    for (let i = 0; i < 5; i++) await hour();
    await hour(text("£290.00"));
    await hour(text("£300.00"));
    expect(notices).toHaveLength(1); // the doubt, and that it would meet the condition, are told
    expect(reads).toHaveLength(8); // nothing is read for a model that is not there
  });

  it("the number its stated price moved to counts as well", async () => {
    addPrice();
    await hour(stated(100));
    await hour();
    expect(notices.map((e) => e.now)).toEqual(["£100.00"]);
  });

  it("the price that was known is no news, and a page without one can't be read", async () => {
    const id = addPrice({ when: "change" }, { identity: { name: "Lumo Desk Lamp", gtin: GTIN, currency: "GBP" } });
    await hour(text("£549.00"));
    expect(notices).toHaveLength(0);
    expect(w(id).doubtful).toBe("none");
    await hour(text("no price")); await hour(); await hour();
    expect(notices.map((e) => e.kind)).toEqual(["unreadable"]);
  });

  it("nor is a price known but not worth a report", async () => {
    addPrice({ when: "below", target: 400 }, { known: { price: 520, currency: "GBP" }, last: { price: 520, currency: "GBP", stock: "in" } });
    await hour(text("£520.00"));
    expect(notices).toHaveLength(0);
  });

  it("a struck-out price is not what the page seems to ask", async () => {
    addPrice();
    await hour(text("~~£800.00~~\n£300.00"));
    expect(notices.map((e) => e.now)).toEqual(["£300.00"]);
  });

  it("a doubt is not read again for a model that is not there", async () => {
    state.model = true; state.idle = false;
    addPrice({ when: "change" }, { schedule: { kind: "hourly", every: 12 } });
    now += 11 * HOUR;
    await hour(text("£300.00"));
    expect(reads).toHaveLength(1);
    state.model = false; state.idle = true;
    await pass(10 * HOUR);
    expect(reads).toHaveLength(1);
  });

  it("an idle look that finds no model rests six hours before it asks for one again", async () => {
    state.model = true; state.idle = false;
    addPrice({ when: "change" }, { schedule: { kind: "hourly", every: 12 } });
    now += 11 * HOUR;
    await hour(text("£300.00"));
    let wanted = 0;
    service = make({ model: async () => { wanted++; return null; } });
    state.idle = true;
    for (let i = 0; i < 40; i++) { now += 30_000; await tick(); }
    expect(wanted).toBe(1);
    now += 6 * HOUR; await tick();
    expect(wanted).toBe(2);
  });

  it("numbers, lists and mail go on; a sentence says why it can't", async () => {
    addPrice();
    await hour(stated(500));
    expect(notices).toHaveLength(1);
    store.clear();
    const id = await addPage("text", { when: "sentence", sentence: "the pool is open" }, prose([]));
    service = make({ reader: { read: async () => ({ page: prose(["The pool reopens today."]) }) } });
    await hour(); await hour(); await hour(); await pass(HOUR);
    expect(w(id)).toMatchObject({ unjudged: { why: "model" } });
    expect(notices.at(-1)?.text).toContain("No model is chosen");
  });
});

describe("a list", () => {
  const six = ["Baker", "Waiter", "Gardener", "Painter", "Driver", "Plumber"];

  it("tells what is new, once", async () => {
    const id = await addPage("list", { when: "any" }, linkPage(six));
    await hour(linkPage(["Cook", ...six]));
    expect(notices.map((e) => e.text)).toEqual(["1 new entry\nCook, a vacancy in Elmford"]);
    await hour();
    await hour(linkPage(six));
    await hour(linkPage(["Cook", ...six]));
    expect(notices).toHaveLength(1);
    expect(w(id).seen).toHaveLength(7);
    expect(asked).toHaveLength(0);
  });

  it("with words: only those, and the others are seen", async () => {
    const id = await addPage("list", { when: "words", words: ["cook", "chef"] }, linkPage(six));
    await hour(linkPage(["Cleaner", ...six]));
    expect(notices).toHaveLength(0);
    expect(w(id).seen).toHaveLength(7);
    await hour(linkPage(["Chef", "Porter", "Cleaner", ...six]));
    expect(notices.map((e) => e.now)).toEqual(["Chef, a vacancy in Elmford"]);
  });

  it("empty is an unreadable check, without a model; what was seen stays", async () => {
    const id = await addPage("list", { when: "any" }, linkPage(six));
    await hour(linkPage([])); await hour(); await hour();
    expect(w(id)).toMatchObject({ failures: 0, unjudged: { why: "list", n: 3 } });
    expect(w(id).seen).toHaveLength(6);
    expect([asked.length, notices.length]).toEqual([0, 1]);
  });

  it("nearly all new: asked whether it is the same list, and told only then", async () => {
    const id = await addPage("list", { when: "any" }, linkPage(six));
    const other = linkPage(["Cook", "Chef", "Porter", "Cleaner", "Nurse"]);
    says = { same: false };
    await hour(other);
    expect([asked.length, notices.length]).toEqual([1, 0]);
    expect(asked[0]?.messages.at(-1)?.content).toContain("Baker, a vacancy");
    expect(w(id)).toMatchObject({ unjudged: { why: "list", n: 1 } });
    expect(w(id).seen).toHaveLength(6);
    await hour();
    expect(asked).toHaveLength(1); // the same titles
    const next = linkPage(["Cook", "Chef", "Porter", "Cleaner", "Nurse", "Guard"]);
    await hour(next);
    expect(asked).toHaveLength(1); // not again within six hours
    expect(w(id).doubtful).toBe("list");
    says = { same: true };
    now += 5 * HOUR;
    await hour();
    expect([asked.length, notices.length]).toEqual([2, 1]);
    expect(notices[0]?.text).toMatch(/^6 new entries\n/);
    expect(w(id).seen).toHaveLength(12);
    expect(w(id).doubtful).toBeUndefined();
  });

  it("nearly all new waits for an idle machine, and without a model is unreadable", async () => {
    const id = await addPage("list", { when: "any" }, linkPage(six));
    const other = linkPage(["Cook", "Chef", "Porter", "Cleaner", "Nurse"]);
    state.idle = false;
    await hour(other);
    expect(w(id)).toMatchObject({ doubtful: "list", failures: 0 });
    expect(asked).toHaveLength(0);
    state.idle = true; says = { same: true };
    now += 30_000; await tick();
    expect([asked.length, notices.length]).toEqual([1, 1]);
    state.model = false;
    await hour(linkPage(["A baker", "B baker", "C baker", "D baker", "E baker"]));
    expect(w(id)).toMatchObject({ unjudged: { why: "list", n: 1 } });
  });

  it("with a sentence: only new items are shown, and they are seen once judged", async () => {
    const id = await addPage("list", { when: "sentence", sentence: "a cook is wanted" }, linkPage(six));
    says = { words: "Cook, a vacancy", answer: "yes" };
    state.idle = false;
    await hour(linkPage(["Cook", ...six]));
    expect(w(id)).toMatchObject({ doubtful: "sentence" });
    expect(w(id).seen).toHaveLength(6);
    state.idle = true;
    now += 30_000; await tick();
    expect(asked).toHaveLength(1);
    const shownText = String(asked[0]?.messages.at(-1)?.content);
    expect(shownText).toContain("Cook, a vacancy");
    expect(shownText).not.toContain("Baker");
    expect(notices.map((e) => e.text)).toEqual(["The page now says: “Cook, a vacancy”"]);
    expect(w(id).seen).toHaveLength(7);
    await hour();
    expect(asked).toHaveLength(1);
  });

  it("with a sentence nobody can judge: three tries, told as not judged, then let go", async () => {
    const id = await addPage("list", { when: "sentence", sentence: "a cook is wanted" }, linkPage(six));
    says = "no idea";
    await hour(linkPage(["Cook", ...six])); await hour();
    expect(w(id).seen).toHaveLength(6);
    expect(notices).toHaveLength(0);
    await hour();
    expect(w(id).seen).toHaveLength(7);
    expect(notices.map((e) => [e.kind, e.text])).toEqual([["report", "1 new entry. Not judged: the model gave no answer.\nCook, a vacancy in Elmford"]]);
    for (let i = 0; i < 5; i++) await hour();
    expect([asked.length, notices.length]).toEqual([3, 1]);
  });

  it("what one question can't hold is asked of next", async () => {
    const id = await addPage("list", { when: "sentence", sentence: "a cook is wanted" }, linkPage(Array.from({ length: 60 }, (_, i) => `Old ${i}`)));
    says = { words: "", answer: "no" };
    const fresh = Array.from({ length: 50 }, (_, i) => `New ${i}`);
    await hour(linkPage([...fresh, ...Array.from({ length: 60 }, (_, i) => `Old ${i}`)]));
    expect(w(id)).toMatchObject({ doubtful: "sentence" });
    expect(w(id).seen).toHaveLength(100);
    now += 30_000; await tick();
    expect(asked).toHaveLength(2);
    expect(w(id).seen).toHaveLength(110);
    expect(w(id).doubtful).toBeUndefined();
  });

  it("keeps what stands on the page as the newest of what was seen", () => {
    const item = (key: string) => ({ key, text: key, href: "" });
    expect(seenWith(["a", "b", "c"], [item("d"), item("a")])).toEqual(["b", "c", "d", "a"]);
    expect(seenWith(["a"], [item("b"), item("c")], new Set(["c"]))).toEqual(["a", "b"]);
  });
});

describe("a text", () => {
  it("tells any change, with what was and is", async () => {
    const id = await addPage("text", { when: "any" }, prose(["Applications are closed."]));
    await hour(prose(["Applications are open."]));
    expect(notices.map((e) => [e.text, e.was, e.now])).toEqual([["The page changed.\nApplications are open.", "Applications are closed.", "Applications are open."]]);
    await hour();
    expect(notices).toHaveLength(1);
    await hour(prose([]));
    expect(notices.at(-1)).toMatchObject({ text: "Some text was removed from the page.", was: "Applications are open." });
    expect(w(id).lines).toHaveLength(5);
  });

  it("with words: only where a new line has one", async () => {
    const id = await addPage("text", { when: "words", words: ["open"] }, prose(["The open door."]));
    await hour(prose(["The open door.", "Something else."]));
    expect(notices).toHaveLength(0);
    expect(w(id).lines).toHaveLength(7);
    await hour(prose(["Something else.", "Applications OPEN today."]));
    expect(notices.map((e) => e.now)).toEqual(["Applications OPEN today."]);
  });

  it("with a sentence: at most four calls a day, and nothing is lost meanwhile", async () => {
    const id = await addPage("text", { when: "sentence", sentence: "the pool is open" }, prose([]));
    says = { words: "", answer: "no" };
    for (let i = 1; i <= 4; i++) await hour(prose([`Notice number ${"abcdef"[i]}.`]));
    expect(asked).toHaveLength(4);
    await hour(prose(["The pool reopens today."]));
    expect(asked).toHaveLength(4);
    expect(w(id)).toMatchObject({ doubtful: "sentence", sentenceCalls: { n: 4 } });
    await pass(8 * HOUR);
    expect(asked).toHaveLength(4);
    says = { words: "pool reopens today", answer: "yes" };
    await pass(5 * HOUR); // past midnight
    expect(asked).toHaveLength(5);
    expect(notices.map((e) => e.text)).toEqual(["The page now says: “pool reopens today”"]);
    expect(w(id).lines).toContain("The pool reopens today.");
  });

  it("what one question can't hold is still new, and asked of next", async () => {
    const id = await addPage("text", { when: "sentence", sentence: "the pool is open" }, prose([]));
    says = { words: "", answer: "no" };
    await hour(prose([...Array.from({ length: 45 }, (_, i) => `A notice, ${i}.`), "The pool reopens today."]));
    expect(w(id)).toMatchObject({ doubtful: "sentence" });
    expect(w(id).lines).toHaveLength(45);
    says = { words: "pool reopens today", answer: "yes" };
    now += 30_000; await tick();
    expect(notices).toHaveLength(1);
    expect(w(id).lines).toHaveLength(51);
  });

  it("unsure is not told; a call that failed is tried again", async () => {
    const id = await addPage("text", { when: "sentence", sentence: "the pool is open" }, prose([]));
    says = { words: "", answer: "unsure" };
    await hour(prose(["Perhaps tomorrow."]));
    expect(w(id).lines).toContain("Perhaps tomorrow.");
    says = "nonsense";
    await hour(prose(["Perhaps tomorrow.", "The pool reopens today."]));
    expect(w(id)).toMatchObject({ failures: 0, doubtful: "sentence", sentenceTries: 1 });
    says = { words: "pool reopens today", answer: "yes" };
    await hour();
    expect(notices).toHaveLength(1);
    expect(w(id).failures).toBe(0);
  });

  it("lines that only went away need no question", async () => {
    const id = await addPage("text", { when: "sentence", sentence: "the pool is open" }, prose(["The pool is closed."]));
    await hour(prose([]));
    expect(asked).toHaveLength(0);
    expect(w(id).lines).toHaveLength(5);
  });
});

describe("mail", () => {
  const message = (id: string, at: number, subject = `Subject ${id}`): MessageSummary => ({ id, from: { name: "Ana", address: "ana@x.example" }, subject, date: new Date(at).toISOString(), mailbox: "INBOX", unread: true, hasAttachments: false, snippet: "secret body" });
  const account = (list: () => MessageSummary[] | Error, running?: () => boolean): MailAccount => ({
    label: "x", search: async () => { const r = list(); if (r instanceof Error) throw r; return r; }, ...(running && { running: async () => running() }),
  }) as unknown as MailAccount;

  it("tells new messages in one event, sender and subject only, and needs no page", async () => {
    let list: MessageSummary[] = [message("old", T0 - HOUR)];
    state.mail = account(() => list);
    const spec = { kind: "mail", account: "a", from: "ana@x.example" } as const;
    const r = await service.first(spec, new AbortController().signal);
    expect(r).toEqual({ ok: true, now: "1 matching message", patch: { seen: ["old"], createdAt: T0 }, lines: ["Now: 1 matching message"] });
    // Arrived while the card was open.
    list = [message("m0", T0 + MIN), ...list];
    const id = store.add({ title: "M", spec, schedule: { kind: "hourly", every: 1 }, ...(r.ok && r.patch) }, T0 + 2 * MIN).id;
    now += HOUR; await tick();
    expect(notices.map((e) => [e.text, e.url])).toEqual([["1 new message\nAna: Subject m0", ""]]);
    list = [...Array.from({ length: 7 }, (_, i) => message(`n${i}`, now + i * 1000, `N${i}‮\n`)).reverse(), ...list];
    now += HOUR; await tick();
    expect(notices.at(-1)?.text).toBe("7 new messages\nAna: N6\nAna: N5\nAna: N4\nAna: N3\nAna: N2\n+2");
    await hour();
    expect(notices).toHaveLength(2);
    expect(stored()).not.toContain("secret body");
    expect(reads).toHaveLength(0);
    expect(w(id).seen).toHaveLength(9);
  });

  it("Mail not running is no failure and is asked again soon; a search that fails is one", async () => {
    let running = false;
    let error = false;
    state.mail = account(() => (error ? new Error("401") : []), () => running);
    const id = store.add({ title: "M", spec: { kind: "mail", account: "a", words: "x" }, schedule: { kind: "hourly", every: 12 }, seen: [] }, T0).id;
    await pass(12 * HOUR);
    // Its row says why (R46), with nothing counted, told or checked.
    expect(w(id)).toMatchObject({ failures: 0, unreadable: "closed" });
    expect(w(id).lastCheckAt).toBeUndefined();
    expect([notices.length, logs.length]).toEqual([0, 0]);
    running = true;
    await pass(10 * MIN);
    expect(w(id).lastSlot).toBe(T0 + 12 * HOUR);
    expect(w(id).unreadable).toBeUndefined();
    error = true;
    await pass(12 * HOUR);
    expect(w(id)).toMatchObject({ failures: 1, unreadable: "mail" });
    state.mail = undefined;
    await pass(24 * HOUR);
    expect(w(id).failures).toBe(3);
    expect(notices.map((e) => e.kind)).toEqual(["unreadable"]);
  });
});

describe("the first reading", () => {
  const first = (spec: Parameters<WatchService["first"]>[0], signal = new AbortController().signal) => service.first(spec, signal);
  const price = (condition: PriceCondition = { when: "below", target: 500 }) => first({ kind: "price", url: "https://shop.example/go", condition });

  it("of a price: the patch, and the card's lines in code", async () => {
    answer = stated(549, "InStock", { whole: `Lumo Desk Lamp\n£549.00\nAdd to basket` });
    const r = await price();
    if (!r.ok) throw new Error(r.reason);
    const reading = { price: 549, currency: "GBP", stock: "in" };
    expect(r).toEqual({
      ok: true, now: "£549.00 · in stock",
      patch: {
        spec: { kind: "price", url: URL_, condition: { when: "below", target: 500 } }, identity: { name: "Lumo Desk Lamp", gtin: GTIN, currency: "GBP" },
        last: reading, lastReported: reading, known: { price: 549, currency: "GBP" }, met: false, place: expect.stringContaining("#!"),
      },
      lines: ["Product: Lumo Desk Lamp", "Now: £549.00 · in stock", `Product code: ${GTIN}`],
    });
    // Nothing on the card is told again.
    const id = store.add({ title: "L", spec: { kind: "price", url: URL_, condition: { when: "below", target: 500 } }, schedule: { kind: "hourly", every: 1 }, ...r.patch }, T0).id;
    await hour();
    expect([notices.length, w(id).failures]).toEqual([0, 0]);
  });

  it("says where the condition already holds, and it is not told for that", async () => {
    answer = stated(450);
    const r = await price();
    if (!r.ok) throw new Error(r.reason);
    expect(r.patch.met).toBe(true);
    expect(r.lines.at(-1)).toContain("already holds");
    store.add({ title: "L", spec: { kind: "price", url: URL_, condition: { when: "below", target: 500 } }, schedule: { kind: "hourly", every: 1 }, ...r.patch }, T0);
    await hour(stated(440));
    expect(notices).toHaveLength(0);
  });

  it("out of stock is a reading; no price in stock is none, nor is one without a currency", async () => {
    answer = stated(549, "OutOfStock");
    expect(await price({ when: "back" })).toMatchObject({ ok: true, patch: { met: false, last: { stock: "out" } } });
    for (const p of [page({ whole: "x".repeat(500) }), page({ ld: [JSON.stringify({ "@type": "Product", name: "Lumo Desk Lamp", offers: { "@type": "Offer", availability: "https://schema.org/InStock" } })] }),
      page({ ld: [JSON.stringify({ "@type": "Product", name: "Lumo Desk Lamp", offers: { "@type": "Offer", price: 5 } })] })]) {
      answer = p;
      expect(await price()).toEqual({ ok: false, reason: "The price or stock of the product can't be read for certain on this page." });
    }
  });

  it("names the variants, ten at most, each with its price and address", async () => {
    const colours = Array.from({ length: 12 }, (_, i) => `c${i}`);
    answer = page({ ld: [JSON.stringify({ "@context": "https://schema.org", "@type": "ProductGroup", name: "Lumo Desk Lamp", hasVariant: colours.map((c, i) => ({ "@type": "Product", name: `Lumo Desk Lamp ${c}`, url: `${URL_}?colour=${c}`, offers: { "@type": "Offer", price: 10 + i, priceCurrency: "GBP" } })) })] });
    const r = await price();
    if (r.ok) throw new Error("accepted");
    expect(r.reason.split("\n")).toHaveLength(11);
    expect(r.reason).toContain(`- Lumo Desk Lamp c1: £11.00 (${URL_}?colour=c1)`);
  });

  it("says why a page can't be read", async () => {
    for (const [reason, says_] of [["challenge", "a person is visiting"], ["signin", "sign in"], ["gone", "no longer exists"], ["offline", "internet"], ["refused", "doesn't open"]] as const) {
      answer = unread(reason);
      const r = await price();
      expect(r.ok ? "" : r.reason).toContain(says_);
    }
  });

  it("asks first whether the kind may be read, and takes no schedule of once", async () => {
    state.off = "Reading pages is off.";
    expect(await price()).toEqual({ ok: false, reason: "Reading pages is off." });
    state.off = null;
    expect(await service.first({ kind: "price", url: URL_, condition: { when: "change" } }, new AbortController().signal, { kind: "once", at: "2026-12-01T09:00" })).toMatchObject({ ok: false, reason: expect.stringContaining("once") });
    expect(reads).toHaveLength(0);
  });

  it("of a list: what is there is seen; an empty one is refused", async () => {
    answer = linkPage(["Baker", "Waiter"]);
    const r = await first({ kind: "list", url: "https://jobs.example/l", condition: { when: "any" } });
    expect(r).toMatchObject({ ok: true, now: "2 entries", patch: { spec: { url: "https://jobs.example/list" }, seen: [expect.any(String), expect.any(String)] }, lines: ["Now: 2 entries", "- Baker, a vacancy in Elmford", "- Waiter, a vacancy in Elmford"] });
    answer = linkPage([]);
    expect(await first({ kind: "list", url: "https://jobs.example/l", condition: { when: "any" } })).toMatchObject({ ok: false });
  });

  it("of a text: read again after a minute, what moved is noise", async () => {
    const waits: number[] = [];
    service = make({ wait: async (ms) => void waits.push(ms) });
    let n = 0;
    answer = () => ({ page: prose([`Viewed ${++n} times.`]) });
    const r = await first({ kind: "text", url: "https://news.example/go", condition: { when: "any" } });
    expect(waits).toEqual([60_000]);
    expect(reads).toEqual(["https://news.example/go", "https://news.example/a"]);
    if (!r.ok) throw new Error(r.reason);
    expect(r.patch.lines).toHaveLength(5);
    expect(r.patch.noise).toHaveLength(1);
    const id = store.add({ title: "T", spec: { kind: "text", url: "https://news.example/a", condition: { when: "any" } }, schedule: { kind: "hourly", every: 1 }, ...r.patch }, T0).id;
    await hour();
    expect([notices.length, w(id).failures]).toEqual([0, 0]);
    answer = page({ whole: "one line only" });
    expect(await first({ kind: "text", url: "https://news.example/go", condition: { when: "any" } })).toEqual({ ok: false, reason: "There is too little text on this page to watch." });
  });

  it("the minute ends with the signal", async () => {
    service = make({ wait: undefined });
    answer = prose([]);
    const stop = new AbortController();
    const r = first({ kind: "text", url: "https://news.example/a", condition: { when: "any" } }, stop.signal);
    await new Promise((x) => setTimeout(x, 5));
    expect(service.busy).toBe(true);
    stop.abort();
    expect(await r).toMatchObject({ ok: false });
    expect([service.busy, reads.length]).toEqual([false, 1]);
  });

  it("mail takes one whole address or words", async () => {
    state.mail = { label: "x", search: async () => [] } as unknown as MailAccount;
    for (const spec of [{}, { from: " " }, { from: "x.example" }, { from: "a@x.example, b@x.example" }, { from: "Ana <ana@x.example>" }, { words: "  " }]) expect(await first({ kind: "mail", account: "a", ...spec })).toMatchObject({ ok: false, reason: expect.stringContaining("sender address") });
    expect(await first({ kind: "mail", account: "a", words: "invoice" })).toMatchObject({ ok: true, patch: { seen: [] } });
    state.mail = undefined;
    expect(await first({ kind: "mail", account: "a", words: "invoice" })).toMatchObject({ ok: false });
  });

  it("waits for a check the user started, and goes before the next", async () => {
    const id = addPrice();
    addPrice({ when: "change" }, { spec: { kind: "price", url: "https://b.example/", condition: { when: "change" } } });
    let let_go = (_r: ReadResult): void => {};
    answer = () => new Promise((r) => { let_go = r; });
    now += HOUR;
    void service.checkNow(id);
    const r = price();
    answer = stated(549);
    let_go({ page: stated(549) });
    expect(await r).toMatchObject({ ok: true });
    expect(reads).toEqual([URL_, "https://shop.example/go"]);
    expect(service.busy).toBe(false);
    await tick();
    expect(reads).toHaveLength(3);
  });

  it("stops a check the tick started, which gives its slot back and counts for nothing", async () => {
    const id = addPrice();
    let stopped = false;
    answer = (signal) => new Promise((r) => signal.addEventListener("abort", () => { stopped = true; r(unread("load")); }, { once: true }));
    now += HOUR;
    service.tick();
    expect(service.busy).toBe(true);
    answer = stated(549);
    expect(await price()).toMatchObject({ ok: true });
    expect(stopped).toBe(true);
    await quiet();
    expect(w(id)).toMatchObject({ failures: 0 });
    expect(w(id).lastSlot).toBeUndefined();
    expect(notices).toEqual([]);
  });
});

describe("text from a page", () => {
  it("is one plain line, cut", () => {
    expect(shown("a‮b\u0000c\nd؜")).toBe("abc d");
    expect([...shown("x".repeat(400))]).toHaveLength(300);
    const many = pieces(Array.from({ length: 8 }, () => "y".repeat(200)));
    expect(many.split("\n")).toHaveLength(6);
    expect(many.endsWith("\n+3")).toBe(true);
    expect([...many.slice(0, -3)].length).toBeLessThanOrEqual(300);
  });
});

// ---- What the first review found ----

/** The nth save from now fails. */
function failSave(...nth: number[]): void {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const real = store as unknown as { write: () => void };
  const write = real.write.bind(store);
  let n = 0;
  real.write = (...args: unknown[]) => { if (nth.includes(++n)) throw new Error("EPERM"); (write as (...a: unknown[]) => void)(...args); };
}

describe("a model call that failed", () => {
  beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });
  const refused = () => { throw new Error("connection refused"); };

  it("is no answer: the same text is asked of again, six hours later", async () => {
    const id = addPrice({ when: "below", target: 400 });
    says = refused;
    await hour(text("£300.00"));
    expect(w(id)).toMatchObject({ doubtful: "none", failures: 0 });
    says = priceSaid("£300.00", 300);
    for (let i = 0; i < 5; i++) await hour();
    expect([asked.length, notices.length]).toEqual([1, 0]);
    await hour();
    expect([asked.length, notices.length]).toEqual([2, 1]);
    expect(w(id)).toMatchObject({ met: true, last: { price: 300 } });
  });

  it("nor for a list", async () => {
    await addPage("list", { when: "any" }, linkPage(["A1", "A2", "A3", "A4", "A5", "A6"]));
    says = refused;
    await hour(linkPage(["B1", "B2", "B3", "B4", "B5", "B6"]));
    says = { same: true };
    await pass(7 * HOUR, HOUR);
    expect([asked.length, notices.length]).toEqual([2, 1]);
  });

  it("what is no answer, three times for one text, is asked no more, and told", async () => {
    addPrice();
    says = "I could not say.";
    await hour(text("£300.00"));
    await pass(10 * 24 * HOUR, HOUR);
    expect(asked).toHaveLength(3);
    expect(notices.map((e) => e.kind)).toEqual(["unreadable"]);
  });

  it("a server that is down for days is told once, and asked until it is back", async () => {
    addPrice();
    says = refused;
    answer = text("£300.00");
    await pass(48 * HOUR, HOUR);
    expect(asked.length).toBeGreaterThan(5);
    expect(notices.map((e) => e.kind)).toEqual(["unreadable"]);
    says = priceSaid("£300.00", 300);
    await pass(7 * HOUR, HOUR);
    expect(notices.map((e) => e.kind)).toEqual(["unreadable", "report"]);
  });

  it("two texts by turns are asked of once each", async () => {
    addPrice();
    says = { kind: "unsure", words: "" };
    let k = 0;
    answer = () => ({ page: text(k++ % 2 ? "A price soon" : "B price soon") });
    await pass(72 * HOUR, HOUR);
    expect(asked).toHaveLength(2);
  });

  it("one that was cut off leaves the sentence to be looked at again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const id = await addPage("text", { when: "sentence", sentence: "the pool is open" }, prose([]));
    store.change(id, (s) => { s.schedule = { kind: "daily", time: "09:00" }; });
    answer = prose(["The pool reopens today."]);
    says = () => new Promise(() => {});
    now = T0 + HOUR + 10_000;
    service.tick();
    await new Promise((r) => setTimeout(r, 10));
    service.woke();
    await quiet();
    expect(w(id)).toMatchObject({ doubtful: "sentence", sentenceCalls: { n: 1 } });
    says = { words: "reopens today", answer: "yes" };
    await pass(10 * MIN);
    expect(notices).toHaveLength(1);
  });

  it("of a text's sentence, three times: told as not judged, and not asked of again", async () => {
    const id = await addPage("text", { when: "sentence", sentence: "the pool is open" }, prose([]));
    says = "gibberish";
    answer = prose(["The pool reopens today."]);
    await pass(10 * 24 * HOUR, HOUR);
    expect(asked).toHaveLength(3);
    expect(notices.map((e) => [e.kind, e.text])).toEqual([["report", "The page changed. Not judged: the model gave no answer.\nThe pool reopens today."]]);
    expect(w(id).lines).toContain("The pool reopens today.");
  });

  it("new items are never let go without a word, whatever was told before", async () => {
    const five = ["Baker", "Waiter", "Porter", "Driver", "Guard"];
    await addPage("list", { when: "sentence", sentence: "a cook is wanted" }, linkPage(five));
    answer = unread("load");
    await pass(3 * HOUR, HOUR);
    answer = linkPage([...five, "Cook"]);
    says = "gibberish";
    await pass(4 * HOUR, HOUR);
    expect(notices.map((e) => e.kind)).toEqual(["unreadable", "report"]);
    expect(notices[1]?.text).toContain("Cook, a vacancy");
  });
});

describe("a save that fails", () => {
  it.each([[1], [2], [3]])("number %i: the report is told by a later check, once", async (n) => {
    const id = addPrice({ when: "below", target: 500 });
    answer = stated(499);
    failSave(n);
    now += HOUR; await tick();
    await pass(2 * HOUR);
    expect(notices).toHaveLength(1);
    expect(w(id)).toMatchObject({ met: true, failures: 0 });
    expect(JSON.parse(stored()).items[0].events).toHaveLength(1);
  });

  it("is no failure of the page, and is tried again soon", async () => {
    const id = addPrice({ when: "below", target: 500 });
    answer = stated(499);
    failSave(2);
    now += HOUR; await tick();
    expect(notices).toHaveLength(0);
    expect(w(id)).toMatchObject({ failures: 0, met: false, last: { price: 549 } });
    now += 5 * MIN; await tick();
    expect(notices).toHaveLength(1);
  });

  it("after a save that worked: the check is still tried again soon", async () => {
    await addPage("list", { when: "sentence", sentence: "a cook is wanted" }, linkPage(["Baker", "Waiter", "Porter", "Driver", "Guard"]));
    says = { words: "Cook, a vacancy", answer: "yes" };
    answer = linkPage(["Cook", "Baker", "Waiter", "Porter", "Driver", "Guard"]);
    failSave(3); // after the slot and the call were counted, what it said is not kept
    now += HOUR; await tick();
    expect([asked.length, notices.length]).toEqual([1, 0]);
    now += 5 * MIN; await tick();
    expect([asked.length, notices.length]).toEqual([2, 1]);
  });

  it("mail is told later as well", async () => {
    state.mail = { label: "x", search: async () => [{ id: "m", from: { name: "Ana", address: "ana@x.example" }, subject: "S", date: new Date(T0 + MIN).toISOString(), mailbox: "INBOX", unread: true, hasAttachments: false, snippet: "" }] } as unknown as MailAccount;
    store.add({ title: "M", spec: { kind: "mail", account: "a", from: "ana@x.example" }, schedule: { kind: "hourly", every: 1 }, seen: [] }, T0);
    failSave(2);
    now += HOUR; await tick();
    now += 5 * MIN; await tick();
    await hour();
    expect(notices).toHaveLength(1);
  });
});

describe("three in a row", () => {
  it("is of one kind: a page read in between ends it, with the model's turn still to come", async () => {
    const id = addPrice();
    state.idle = false;
    for (let i = 0; i < 12; i++) await hour(i % 4 === 0 ? unread("load") : text(`£${1000 + i}`));
    expect(notices).toHaveLength(0);
    expect(w(id)).toMatchObject({ failures: 0, doubtful: "none" });
    for (let i = 0; i < 3; i++) await hour(unread("load"));
    expect(notices).toHaveLength(1);
    await hour(text("£1500")); // read again, if in doubt
    expect(w(id).toldUnreadable).toBeUndefined();
    expect(w(id).unreadable).toBeUndefined();
    for (let i = 0; i < 3; i++) await hour(unread("load"));
    expect(notices).toHaveLength(2);
  });

  it("has its own reason", async () => {
    const id = addPrice({ when: "change" }, { identity: { name: "Lumo Desk Lamp", gtin: GTIN, currency: "GBP", at: `${URL_}?v=1` } });
    await hour(unread("challenge")); await hour(unread("challenge"));
    await hour(text("£300.00")); await hour();
    expect(notices).toHaveLength(0);
    await hour();
    expect(notices.map((e) => e.text)).toEqual(["It couldn't be checked three times in a row. The product's price couldn't be read for certain."]);
    expect(w(id)).toMatchObject({ failures: 0, unjudged: { n: 3 } });
  });

  it("an empty list on a second look is not counted", async () => {
    const six = ["A1", "A2", "A3", "A4", "A5", "A6"];
    const id = await addPage("list", { when: "any" }, linkPage(six));
    state.idle = false;
    await hour(linkPage(["B1", "B2", "B3", "B4", "B5", "B6"]));
    state.idle = true;
    answer = linkPage([]);
    now += MIN; await tick();
    expect(reads).toHaveLength(2);
    expect(w(id).unjudged).toBeUndefined();
    expect(w(id).doubtful).toBe("list");
  });
});

describe("without a model, a price that drifts", () => {
  beforeEach(() => { state.model = false; });

  it("is told once for the whole doubt, however it moves", async () => {
    for (const when of ["below", "change", "drop"] as const) {
      notices = [];
      const id = addPrice(when === "below" ? { when, target: 300 } : { when });
      let k = 0;
      service = make({ reader: { async read() { return { page: stated(900 + (k++ % 25)) }; } } });
      await pass(72 * HOUR, HOUR);
      expect([when, notices.length]).toEqual([when, 1]);
      store.remove(id);
    }
  });

  it("is told again where it would meet the condition, and after a reading for another doubt", async () => {
    addPrice({ when: "below", target: 300 });
    await hour(stated(900));
    await hour(stated(910));
    await hour(stated(250));
    await hour(stated(240));
    await hour(stated(900));
    expect(notices.map((e) => e.now)).toEqual(["£900.00", "£250.00"]);
    await hour(stated(549));
    await hour(stated(250)); // told already
    expect(notices).toHaveLength(2);
    await hour(stated(251));
    expect(notices).toHaveLength(3);
  });
});

describe("another seller", () => {
  const B = "https://beta.example/lamp";
  const OLD = "https://old.example/lamp";
  const there = { identity: { name: "Lumo Desk Lamp", gtin: GTIN }, price: 520, currency: "GBP", stock: "in" as const, condition: "new" as const, source: "ld" as const, url: B };
  const sellsNew = (url: string, price: number) => page({ url, ld: [JSON.stringify({ "@type": "Product", name: "Lumo Desk Lamp", gtin13: GTIN, offers: { "@type": "Offer", price, priceCurrency: "GBP", availability: "https://schema.org/InStock", itemCondition: "https://schema.org/NewCondition" } })] });
  /** A reader that answers by address. */
  const byUrl = (pages: Record<string, PageData>) => ({ async read(url: string): Promise<ReadResult> { reads.push(url); const p = pages[url.startsWith("https://duckduckgo.com/") ? "search" : url]; return p ? { page: p } : unread("gone"); } });

  it("moves by itself on an exact match, says so once with both sellers and prices, and reads the new page from then on", async () => {
    const id = addPrice({ when: "below", target: 500 });
    state.found = { switch: there };
    answer = stated(549, "OutOfStock");
    await hour(); await hour();
    expect(notices).toEqual([expect.objectContaining({ kind: "switch", url: B, was: "£549.00", now: "£520.00 · in stock" })]);
    expect(notices[0]?.text).toMatch(/shop\.example.*beta\.example.*£520\.00.*£549\.00.*Delivery cost is not compared/);
    expect(logs).toEqual(notices);
    expect(w(id)).toMatchObject({ spec: { url: B }, switchedTo: B, switchedAt: now, outStreak: 0, lastReported: { price: 520 }, sources: [{ url: URL_, seller: "shop.example", known: { price: 549 } }] });
    reads = [];
    await hour(stated(520, "InStock", { url: B }));
    expect(reads).toEqual([B]);
    expect(notices).toHaveLength(1);
  });

  it("with settle wired as the app does, a switch ends its own check: told once, written, its slot kept", async () => {
    store.onChange = () => service.settle();
    const id = addPrice({ when: "below", target: 500 });
    state.found = { switch: there };
    answer = stated(549, "OutOfStock");
    await hour(); await hour();
    expect(notices.map((e) => e.kind)).toEqual(["switch"]);
    expect(logs).toEqual(notices);
    expect(w(id)).toMatchObject({ spec: { url: B }, switchedTo: B, lastReported: { price: 520 }, lastCheckAt: now, lastSlot: T0 + 2 * HOUR });
    reads = [];
    await hour(stated(520, "InStock", { url: B }));
    expect(reads).toEqual([B]);
    expect(notices).toHaveLength(1);
  });

  it("a candidate is told once and waits; no other is looked for meanwhile", async () => {
    const id = addPrice();
    state.found = { candidate: { url: B, name: "Lumo Desk Lamp", price: 250, currency: "GBP", why: ["cheap"] } };
    answer = stated(549, "OutOfStock");
    await pass(60 * HOUR, HOUR);
    expect(sellersAsked).toBe(1);
    expect(notices).toEqual([expect.objectContaining({ kind: "candidate", url: B, now: "£250.00" })]);
    expect(notices[0]?.text).toContain("less than half");
    expect(w(id)).toMatchObject({ candidate: { url: B }, spec: { url: URL_ } });
  });

  it("a back-in-stock watch is not moved, whatever the search says", async () => {
    const id = addPrice({ when: "back" });
    state.found = { switch: there };
    answer = stated(549, "OutOfStock");
    await hour(); await hour();
    expect([w(id).spec, notices]).toEqual([expect.objectContaining({ url: URL_ }), []]);
  });

  it("searches through the reader where no search is given", async () => {
    service = make({ sellers: undefined, reader: byUrl({ [URL_]: stated(549, "OutOfStock"), search: page({ url: "https://duckduckgo.com/?q=x", links: [{ href: `https://duckduckgo.com/l/?uddg=${encodeURIComponent(B)}`, text: "Lamp", main: true }] }), [B]: sellsNew(B, 520) }) });
    const id = addPrice();
    await hour(); await hour();
    expect(reads).toEqual([URL_, URL_, `https://duckduckgo.com/?q=${GTIN}`, B]);
    expect(w(id).spec).toMatchObject({ url: B });
    expect(notices.map((e) => e.kind)).toEqual(["switch"]);
  });

  it("a blocked host is not searched for", async () => {
    service = make({ sellers: undefined, blocked: (h) => h === "beta.example", reader: byUrl({ [URL_]: stated(549, "OutOfStock"), search: page({ url: "https://duckduckgo.com/?q=x", links: [{ href: B, text: "Lamp", main: true }] }), [B]: sellsNew(B, 520) }) });
    const id = addPrice();
    await hour(); await hour();
    expect(reads).not.toContain(B);
    expect(w(id).spec).toMatchObject({ url: URL_ });
  });

  it("where the model is needed but may not be started, the day is spent; one idle look searches again", async () => {
    let free = false;
    service = make({ sellers: async (_w, _s) => { sellersAsked++; return free && state.idle ? state.found : { later: true }; } });
    state.found = { switch: there };
    const id = addPrice();
    answer = stated(549, "OutOfStock");
    state.idle = false;
    const searched = now + 2 * HOUR;
    for (let i = 0; i < 12; i++) await hour();
    expect(sellersAsked).toBe(1);
    expect(w(id)).toMatchObject({ doubtful: "sellers", rung3At: searched, rung3Owed: searched, spec: { url: URL_ } });
    state.idle = true;
    free = true;
    await pass(30 * MIN);
    expect(sellersAsked).toBe(2);
    expect(w(id).spec).toMatchObject({ url: B });
    expect(notices.map((e) => e.kind)).toEqual(["switch"]);
  });

  it("one search a day, and at most one idle look again, whatever the model's state", async () => {
    service = make({ sellers: async () => { sellersAsked++; return { later: true }; } });
    const id = addPrice();
    answer = stated(549, "OutOfStock");
    state.idle = false;
    for (let i = 0; i < 12; i++) await hour();
    state.idle = true;
    await pass(3 * HOUR); // still today: until 23:00
    expect(sellersAsked).toBe(2);
    expect(w(id).doubtful).toBeUndefined();
    await pass(12 * HOUR); // past midnight
    expect(sellersAsked).toBe(4); // the next day's search, and its one look again
  });

  it("undo, accept and refuse from the window: by id and the address seen, written, told and logged", async () => {
    const candidate = { url: B, name: "Lumo Desk Lamp", price: 520, currency: "GBP", why: ["unstated" as const], identity: { name: "Lumo Desk Lamp", gtin: GTIN } };
    const id = addPrice({ when: "change" }, { candidate });
    expect(service.acceptCandidate(id, "https://other.example/x")).toBe(false);
    expect(service.acceptCandidate("nope", B)).toBe(false);
    expect(notices).toEqual([]);
    expect(service.acceptCandidate(id, B)).toBe(true);
    expect(w(id)).toMatchObject({ spec: { url: B }, switchedTo: B });
    expect(service.undoSwitch(id)).toBe(true);
    expect(service.undoSwitch(id)).toBe(false);
    expect(w(id)).toMatchObject({ spec: { url: URL_ }, refused: [B] });
    expect(notices.map((e) => e.kind)).toEqual(["switch", "undo"]);
    expect(logs).toEqual(notices);
    expect(w(id).events).toEqual(notices);
    store.change(id, (s) => { s.candidate = { ...candidate, url: OLD }; });
    expect(service.refuseCandidate(id, B)).toBe(false);
    expect(service.refuseCandidate(id, OLD)).toBe(true);
    expect(w(id)).toMatchObject({ refused: [B, OLD] });
    expect(w(id).candidate).toBeUndefined();
  });

  it("the window's answers wait while Vunemi is locked", () => {
    const id = addPrice({ when: "change" }, { candidate: { url: B, name: "L", price: 520, currency: "GBP", why: ["name"] } });
    state.locked = true;
    expect([service.acceptCandidate(id, B), service.refuseCandidate(id, B), service.undoSwitch(id)]).toEqual([false, false, false]);
    expect(w(id).candidate).toBeDefined();
  });

  it("reads a candidate kept as one reason", () => {
    const id = addPrice({ when: "change" }, { candidate: { url: B, name: "L", price: 5, currency: "GBP", why: ["name"] } });
    const raw = JSON.parse(stored());
    raw.items[0].candidate.why = "name";
    writeFileSync(join(dir, "watches.json"), JSON.stringify(raw));
    expect(new WatchStore(join(dir, "watches.json")).get(id)?.candidate?.why).toEqual(["name"]);
  });

  it("the seller it left is looked at once a day, told when it meets the condition, and never moved back to", async () => {
    service = make({ reader: byUrl({ [URL_]: stated(549), [OLD]: sellsNew(OLD, 480) }) });
    const id = addPrice({ when: "below", target: 500 }, { sources: [{ url: OLD, seller: "old.example", identity: { name: "Lumo Desk Lamp", gtin: GTIN, currency: "GBP" }, last: { price: null, currency: "GBP", stock: "out" }, lastReported: { price: 549, currency: "GBP", stock: "in" }, known: { price: 549, currency: "GBP" }, met: false }] });
    await pass(30 * HOUR, HOUR);
    expect(reads.filter((u) => u === OLD)).toHaveLength(2);
    expect(notices).toEqual([expect.objectContaining({ kind: "report", url: OLD })]);
    expect(notices[0]?.text).toMatch(/^At old\.example, where it was watched before: The price is now £480\.00/);
    expect(w(id)).toMatchObject({ spec: { url: URL_ }, sources: [{ url: OLD, met: true, lastReported: { price: 480 } }] });
  });
});

describe("other sellers, by the calendar", () => {
  it("a daily watch looks every day, whatever the second", async () => {
    const id = addPrice({ when: "below", target: 500 }, { schedule: { kind: "daily", time: "09:00" } });
    answer = stated(549, "OutOfStock");
    for (let d = 0; d < 14; d++) { now = new Date(2026, 11, 1 + d, 9, 0, d % 2 ? 5 : 25).getTime(); await tick(); }
    expect(sellersAsked).toBe(13);
    expect(w(id).outStreak).toBe(14);
  });

  it("the address told is remembered though its event is not kept", async () => {
    const id = addPrice({ when: "back" });
    state.found = { report: { identity: { name: "Lumo Desk Lamp" }, price: 530, currency: "GBP", stock: "in", condition: "new", source: "ld", url: "https://www.other.example/lamp" } };
    answer = stated(549, "OutOfStock");
    await hour(); await hour();
    expect(notices).toHaveLength(1);
    store.change(id, (s) => { s.events = []; });
    await pass(30 * HOUR, HOUR);
    expect(notices).toHaveLength(1);
  });
});

describe("back in stock", () => {
  const offer = (more: object) => page({ ld: [JSON.stringify({ "@type": "Product", name: "Lumo Desk Lamp", gtin13: GTIN, offers: { "@type": "Offer", price: 549, priceCurrency: "GBP", ...more } })], whole: "x".repeat(500) });

  it("is not watched on a page that states no stock", async () => {
    answer = offer({});
    expect(await service.first({ kind: "price", url: URL_, condition: { when: "back" } }, new AbortController().signal)).toMatchObject({ ok: false, reason: expect.stringContaining("stock") });
    expect(await service.first({ kind: "price", url: URL_, condition: { when: "change" } }, new AbortController().signal)).toMatchObject({ ok: true });
  });

  it("is told though its price is in doubt", async () => {
    state.model = false;
    const out = { price: null, currency: "GBP", stock: "out" as const };
    const id = addPrice({ when: "back" }, { last: out, lastReported: out });
    await hour(stated(300));
    expect(notices.map((e) => e.text)).toEqual(["Back in stock."]);
    expect(w(id)).toMatchObject({ met: true, known: { price: 549 }, last: { price: null, stock: "in" } });
    expect(w(id).doubtful).toBeUndefined();
    await hour();
    expect(notices).toHaveLength(1);
  });
});

describe("gone, in its own words", () => {
  it("what the page says is not that there is no page", async () => {
    setLocale("en");
    const id = addPrice();
    says = { kind: "gone", words: "" };
    answer = text("no longer sold");
    await pass(5 * HOUR, HOUR);
    expect(notices.map((e) => e.text)).toEqual(["The page says the product is no longer sold."]);
    expect(w(id)).toMatchObject({ failures: 0, last: { gone: true, discontinued: true } });
  });
});

describe("the page's own price", () => {
  it("is not talked away by the model", async () => {
    const id = addPrice({ when: "below", target: 400 });
    answer = stated(300, "InStock", { whole: `Shop\nLumo Desk Lamp\nEAN: ${GTIN}\n£549.00\nAdd to basket` });
    says = priceSaid("£549.00", 549);
    await pass(24 * HOUR, HOUR);
    expect(asked).toHaveLength(1);
    expect(notices.map((e) => e.kind)).toEqual(["unreadable"]);
    expect(w(id).last).toMatchObject({ price: 549 });
    // Nor its stock.
    store.remove(id);
    addPrice();
    says = { kind: "out" };
    await hour(stated(300, "InStock", { whole: `Lumo Desk Lamp\nnothing here` }));
    expect(sellersAsked).toBe(0);
    expect(store.list()[0]).toMatchObject({ outStreak: 0 });
  });

  it("twice the same, of a variant the model is not asked of, is accepted", async () => {
    const at = `${URL_}?colour=blue`;
    const variant = (price: number) => page({ url: at, ld: [JSON.stringify({ "@context": "https://schema.org", "@type": "ProductGroup", name: "Lumo Desk Lamp", hasVariant: ["red", "blue"].map((c) => ({ "@type": "Product", url: `${URL_}?colour=${c}`, offers: { "@type": "Offer", price: c === "blue" ? price : 10, priceCurrency: "GBP", availability: "https://schema.org/InStock" } })) })] });
    answer = variant(549);
    const r = await service.first({ kind: "price", url: at, condition: { when: "drop" } }, new AbortController().signal);
    if (!r.ok) throw new Error(r.reason);
    expect(r.patch.identity?.at).toBe(at);
    const id = store.add({ title: "V", spec: { kind: "price", url: at, condition: { when: "drop" } }, schedule: { kind: "hourly", every: 1 }, ...r.patch }, T0).id;
    await hour(variant(300));
    expect(notices).toHaveLength(0);
    await hour(variant(290)); // another one: not yet
    expect(notices).toHaveLength(0);
    await hour(variant(290));
    expect(notices.map((e) => e.text)).toEqual(["The price fell from £549.00 to £290.00."]);
    expect(w(id).unjudged).toBeUndefined();
    expect(asked).toHaveLength(0);
  });
});

describe("a clock that was wrong", () => {
  it("set back by a month, the watch goes on", async () => {
    const id = addPrice({ when: "below", target: 500 });
    now += 30 * 24 * HOUR; await tick();
    store.change(id, (s) => { s.rung2At = now; s.rung3At = now; });
    now -= 30 * 24 * HOUR;
    reads = [];
    await pass(24 * HOUR, HOUR);
    expect(reads.length).toBeGreaterThanOrEqual(23);
    expect(reads.length).toBeLessThanOrEqual(24);
    says = priceSaid("£300.00", 300);
    await hour(text("£300.00"));
    expect(asked).toHaveLength(1);
  });
});

describe("a first reading of a page that states no price", () => {
  const first = () => service.first({ kind: "price", url: URL_, condition: { when: "below", target: 200 } }, new AbortController().signal);

  it("is the model's, found on the page, with the name of the title and the code of the text, and the card says so", async () => {
    answer = text("£300.00");
    says = priceSaid("£300.00", 300);
    state.idle = false; state.low = true; // the user is there
    const r = await first();
    if (!r.ok) throw new Error(r.reason);
    expect(r.patch).toMatchObject({ identity: { name: "Lumo Desk Lamp", gtin: GTIN, currency: "GBP" }, last: { price: 300, currency: "GBP" }, lastReported: { price: 300 }, known: { price: 300, currency: "GBP" }, place: expect.stringContaining("#!"), met: false });
    expect(r.lines).toContain("The model helped find the price on this page.");
    const id = store.add({ title: "L", spec: { kind: "price", url: URL_, condition: { when: "below", target: 200 } }, schedule: { kind: "hourly", every: 1 }, ...r.patch }, T0).id;
    await hour();
    expect([asked.length, notices.length, w(id).failures]).toEqual([1, 0, 0]);
    await hour(text("£190.00"));
    expect(notices.map((e) => e.now)).toEqual(["£190.00"]);
  });

  it("is refused without a model, without an answer, or with one that is not on the page", async () => {
    answer = text("£300.00");
    for (const s of ["no idea", { kind: "out" }, priceSaid("£299.00", 299), { kind: "unsure" }]) { says = s; expect(await first()).toMatchObject({ ok: false, reason: expect.stringContaining("can't be read for certain") }); }
    const calls = asked.length;
    state.model = false;
    expect(await first()).toMatchObject({ ok: false, reason: expect.stringContaining("no model is chosen") });
    state.model = true;
    answer = stated(300);
    expect(await first()).toMatchObject({ ok: true });
    expect(asked).toHaveLength(calls);
  });
});

describe("a model chosen but not loaded (R55)", () => {
  let started: number;
  let starts: boolean;
  /** Getting it starts nothing; asking it starts it first, which may fail. */
  const unloaded = { id: "fake:unloaded", loaded: false, async chat(req: ChatRequest) { started++; if (!starts) throw new Error("The model couldn't be started."); return model.chat(req, () => {}); } };
  beforeEach(() => { started = 0; starts = true; service = make({ model: async () => unloaded }); });

  it("a doubtful price waits while Vunemi is busy or low on battery, never told as not checked; idle, the model is started and asked", async () => {
    const id = addPrice();
    says = priceSaid("£300.00", 300);
    state.idle = false;
    await hour(text("£300.00"));
    state.idle = true; state.low = true;
    for (let i = 0; i < 10; i++) { now += 30_000; await tick(); }
    expect([started, notices.length]).toEqual([0, 0]);
    expect(w(id)).toMatchObject({ doubtful: "none", failures: 0 });
    expect(w(id).unjudged).toBeUndefined();
    state.low = false;
    now += 30_000; await tick();
    expect(started).toBe(1);
    expect(notices.map((e) => e.kind)).toEqual(["report"]);
    expect(notices[0]!.text).not.toContain("Not checked");
  });

  it("one that fails to start is a model that gave no answer, not a missing one", async () => {
    const id = addPrice();
    starts = false;
    await hour(text("£300.00"));
    expect(started).toBe(1);
    expect(w(id)).toMatchObject({ unjudged: { why: "price", n: 1 } });
    expect(notices.map((e) => e.text).join()).not.toContain("Not checked");
  });

  it("a sentence waits while Vunemi is busy, and never says no model is chosen", async () => {
    const id = await addPage("text", { when: "sentence", sentence: "the pool is open" }, prose([]));
    service = make({ model: async () => unloaded, reader: { read: async () => ({ page: prose(["The pool reopens today."]) }) } });
    state.idle = false;
    await hour(); await hour(); await hour();
    expect([started, notices.length]).toEqual([0, 0]);
    expect(w(id)).toMatchObject({ doubtful: "sentence" });
    starts = false;
    state.idle = true;
    await pass(3 * 24 * HOUR, HOUR);
    expect(started).toBeGreaterThan(0);
    expect(notices.map((e) => e.text).join()).not.toContain("No model is chosen");
    expect(w(id).unjudged?.why).not.toBe("model");
  });

  it("a first reading starts it where Vunemi may, and otherwise says it waits, not that none is chosen", async () => {
    answer = text("£300.00");
    says = priceSaid("£300.00", 300);
    const first = () => service.first({ kind: "price", url: URL_, condition: { when: "below", target: 200 } }, new AbortController().signal);
    state.idle = false;
    const r = await first();
    expect(r).toMatchObject({ ok: false, reason: expect.stringContaining("isn't loaded") });
    expect(started).toBe(0);
    state.idle = true; state.low = true;
    expect(await first()).toMatchObject({ ok: false, reason: expect.stringContaining("isn't loaded") });
    state.low = false;
    expect(await first()).toMatchObject({ ok: true });
    expect(started).toBe(1);
  });
});

describe("a price seen while out of stock", () => {
  it("is told nowhere: in stock at it is news", async () => {
    answer = stated(300, "OutOfStock");
    const spec = { kind: "price", url: URL_, condition: { when: "below", target: 500 } } as const;
    const r = await service.first(spec, new AbortController().signal);
    if (!r.ok) throw new Error(r.reason);
    expect(r.patch).toMatchObject({ met: false, lastReported: { price: null, stock: "out" }, last: { price: 300, stock: "out" }, known: { price: 300 } });
    expect(r.lines.join()).not.toContain("already holds");
    store.add({ title: "L", spec, schedule: { kind: "hourly", every: 1 }, ...r.patch }, T0);
    await hour();
    expect(notices).toHaveLength(0);
    await hour(stated(300));
    expect(notices.map((e) => e.text)).toEqual(["The price is now £300.00, at or below £500.00."]);
  });
});

describe("first readings and checks at once", () => {
  it("never read two pages at a time", async () => {
    addPrice();
    now += HOUR;
    let max = 0, n = 0;
    service = make({ reader: { async read() { max = Math.max(max, ++n); await new Promise((r) => setTimeout(r, 2)); n--; return { page: stated(549) }; } } });
    const stop = new AbortController();
    const off = vi.spyOn(stop.signal, "removeEventListener");
    const spec = { kind: "price", url: URL_, condition: { when: "change" } } as const;
    service.tick();
    const both = [service.first(spec, stop.signal), service.first(spec, new AbortController().signal)];
    for (let i = 0; i < 20; i++) { now += HOUR; service.tick(); void service.checkNow(store.list()[0]!.id); await new Promise((r) => setTimeout(r, 1)); }
    expect((await Promise.all(both)).map((r) => r.ok)).toEqual([true, true]);
    expect(max).toBe(1);
    expect(off).toHaveBeenCalled();
    await quiet();
  });
});

describe("the main window closing", () => {
  it("on Windows and Linux ends a read under way (the reader's own window would keep Vunemi open); on a Mac it doesn't", async () => {
    const { EventEmitter } = await import("node:events");
    const { stopWithWindow } = await import("../../../src/main/watches/service.js");
    for (const [id, stops] of [["win32", 1], ["linux", 1], ["darwin", 0]] as const) {
      const win = new EventEmitter();
      let stopped = 0;
      stopWithWindow(win, id, { stop: () => { stopped++; } });
      expect(stopped).toBe(0);
      win.emit("closed");
      expect(stopped).toBe(stops);
    }
  });
});
