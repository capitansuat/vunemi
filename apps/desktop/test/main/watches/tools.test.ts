import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChatModel, ToolDef } from "@vunemi/agent-core";
import { setLocale } from "@vunemi/i18n";
import type { MailAccount } from "@vunemi/mail";
import { toolAreas } from "../../../src/main/areas.js";
import { scheduledGoal } from "../../../src/main/automations.js";
import type { PageData } from "../../../src/main/watches/product.js";
import type { ReadResult } from "../../../src/main/watches/reader.js";
import { WatchService } from "../../../src/main/watches/service.js";
import { WatchStore } from "../../../src/main/watches/store.js";
import { createWatchTools, WATCH_INSTRUCTIONS } from "../../../src/main/watches/tools.js";

const MIN = 60_000;
const T0 = new Date(2026, 11, 2, 9, 0).getTime();
const GTIN = "2000000000015";
const URL_ = "https://shop.example/p/lamp";
const usage = { promptTokens: null, completionTokens: null, ttftMs: null, tokensPerSec: null };

const page = (more: Partial<PageData> = {}): PageData => ({ url: URL_, title: "Lumo Desk Lamp | Shop", status: 200, markdown: "", whole: "", ld: [], micro: [], meta: {}, links: [], hasPassword: false, ...more });
const stated = (price: number, more: Partial<PageData> = {}): PageData => page({
  ld: [JSON.stringify({ "@context": "https://schema.org", "@type": "Product", name: "Lumo Desk Lamp", gtin13: GTIN, offers: { "@type": "Offer", price, priceCurrency: "GBP", availability: "https://schema.org/InStock" } })], ...more,
});
const linkPage = (names: string[]): PageData => page({ url: "https://jobs.example/list", links: names.map((n) => ({ href: `https://jobs.example/job/${n}`, text: `${n}, a vacancy in Elmford`, main: true })) });
// Six variants, three prices.
const GTINS = [GTIN, "2000000000022", "2000000000039", "2000000000046", "2000000000053", "2000000000060"];
const sixVariants = page({ ld: [JSON.stringify({
  "@context": "https://schema.org", "@type": "ProductGroup", name: "Velvet Chair", hasVariant: GTINS.map((gtin13, i) => ({
    "@type": "Product", sku: `VC-10${i}`, gtin13, name: `Velvet Chair colour ${i}`, url: `https://shop.example/chair?c=${i}`,
    offers: { "@type": "Offer", price: [199, 249, 299][i % 3], priceCurrency: "GBP", availability: "https://schema.org/InStock" },
  })),
})] });

let dir: string;
let store: WatchStore;
let now: number;
let answer: PageData | ReadResult | (() => ReadResult);
let reads: string[];
let off: Partial<Record<string, string>>;
let mailbox: MailAccount | undefined;
let tools: ToolDef[];
let undos: (() => Promise<void>)[];

const model: ChatModel = { id: "fake:watch", async chat() { return { text: "", toolCalls: [], usage }; } };

function make(): ToolDef[] {
  const service = new WatchService({
    store,
    reader: {
      async read(url) {
        reads.push(url);
        if (typeof answer === "function") return answer();
        return "url" in answer ? { page: answer } : answer;
      },
    },
    mail: (id) => (id === "box1" ? mailbox : undefined),
    model: async () => model,
    idle: () => true,
    lowBattery: () => false,
    locked: () => false,
    online: () => true,
    allowed: (kind) => off[kind] ?? null,
    notify: () => {},
    log: () => {},
    now: () => now,
    wait: async () => {},
  });
  return createWatchTools({ store, service, now: () => now, blocked: (host) => host === "closed.example" || host.endsWith(".closed.example"), mailbox: (name) => (name === undefined || name === "box1" ? { id: "box1", label: "Work mail" } : null) });
}
const tool = (name: string): ToolDef => tools.find((x) => x.name === name)!;
const ctx = () => ({ signal: new AbortController().signal, offerUndo: (_label: string, undo: () => Promise<void>) => void undos.push(undo) }) as never;
const hourly = { kind: "hourly", every: 3 };
const lampArgs = (condition: object = { when: "below", target: 500 }) => ({ title: "Desk lamp price", kind: "price", url: "https://shop.example/go", condition, schedule: hourly });

beforeEach(() => {
  setLocale("en");
  dir = mkdtempSync(join(tmpdir(), "vunemi-watch-tools-"));
  store = new WatchStore(join(dir, "watches.json"));
  now = T0;
  answer = stated(549);
  reads = [];
  off = {};
  mailbox = undefined;
  undos = [];
  tools = make();
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); setLocale("tr"); });

describe("watch_create", () => {
  it("reads the page before the card; the card is made in code from that reading", async () => {
    const create = tool("watch_create");
    expect(create.alwaysAsk).toBe(true);
    expect(await create.check!(lampArgs())).toBeNull();
    expect(reads).toEqual(["https://shop.example/go"]);
    const card = await create.preview!(lampArgs());
    expect(card.split("\n")).toEqual([
      "Watch: Desk lamp price",
      "Source: shop.example/p/lamp",
      "When: every 3 hours, while Vunemi is open",
      "Tell me: when the price is at or below £500.00",
      "Product: Lumo Desk Lamp",
      "Now: £549.00 · in stock",
      `Product code: ${GTIN}`,
      "If it runs out, it searches other sellers; the product name and code go to a search site.",
      "Exact code match: it switches by itself; otherwise it asks.",
    ]);
    expect(reads).toHaveLength(1); // the preview reads nothing
    // What the model adds is not on the card.
    expect(await create.preview!({ ...lampArgs(), lines: ["Now: £1.00"], now: "£1.00" })).not.toContain("£1.00");
  });

  it("creates the watch from the reading on the card: its address after redirects, and nothing on the card told again", async () => {
    const create = tool("watch_create");
    await create.check!(lampArgs());
    const said = await create.run(lampArgs(), ctx());
    expect(reads).toHaveLength(1);
    expect(said).toContain("Desk lamp price");
    const [w] = store.list();
    expect(w).toMatchObject({
      title: "Desk lamp price", schedule: hourly, enabled: true, createdAt: T0,
      spec: { kind: "price", url: URL_, condition: { when: "below", target: 500 } },
      identity: { name: "Lumo Desk Lamp", gtin: GTIN }, lastReported: { price: 549, currency: "GBP", stock: "in" }, met: false,
    });
  });

  it("reads again where the reading is older than ten minutes", async () => {
    const create = tool("watch_create");
    await create.check!(lampArgs());
    now += 11 * MIN;
    answer = stated(529);
    await create.run(lampArgs(), ctx());
    expect(reads).toHaveLength(2);
    expect(store.list()[0]!.last).toMatchObject({ price: 529 });
    // A reading the user approved but that can no longer be had creates nothing.
    now += 11 * MIN;
    answer = { unread: "challenge" };
    await expect(create.run(lampArgs({ when: "drop" }), ctx())).rejects.toThrow(/a person is visiting/);
    expect(store.list()).toHaveLength(1);
  });

  it("refuses an unreadable page with the reason, and shows no card", async () => {
    answer = { unread: "signin" };
    expect(await tool("watch_create").check!(lampArgs())).toBe("The page asks to sign in.");
    await expect(tool("watch_create").preview!(lampArgs())).rejects.toThrow();
  });

  it("refuses a page of variants, naming each with its price and address", async () => {
    answer = sixVariants;
    const why = await tool("watch_create").check!(lampArgs());
    expect(why).toContain("Choose which one to watch");
    for (let i = 0; i < 6; i++) expect(why).toContain(`- Velvet Chair colour ${i}: £${[199, 249, 299][i % 3]}.00 (https://shop.example/chair?c=${i})`);
  });

  it("refuses a page that changes by itself", async () => {
    let n = 0;
    answer = () => { n++; return { page: page({ url: "https://board.example/", markdown: [`Visitors now: ${n * 3}`, `Posts today: ${n}`, `Online: ${n * 2}`, `Replies: ${n * 5}`, `Members: ${n * 7}`, "Welcome to the board", "Be kind to each other"].join("\n") }) }; };
    expect(await tool("watch_create").check!({ title: "Board", kind: "text", url: "https://board.example/", schedule: hourly })).toBe("This page changes by itself all the time, so Vunemi can't tell a real change on it.");
    expect(reads).toHaveLength(2);
  });

  it("says where the condition already holds", async () => {
    answer = stated(450);
    await tool("watch_create").check!(lampArgs());
    expect(await tool("watch_create").preview!(lampArgs())).toContain("The condition already holds.");
  });

  it("tells of other sellers only for a price watch", async () => {
    answer = linkPage(["Baker", "Waiter"]);
    const args = { title: "Jobs", kind: "list", url: "https://jobs.example/l", condition: { when: "words", words: ["baker"] }, schedule: { kind: "daily", time: "08:00" } };
    expect(await tool("watch_create").check!(args)).toBeNull();
    const card = await tool("watch_create").preview!(args);
    expect(card).toContain("Tell me: new entries with any of: baker");
    expect(card).toContain("Now: 2 entries");
    expect(card).not.toMatch(/other sellers|switches/);
  });

  it("refuses what it may not read, before reading it", async () => {
    const create = tool("watch_create");
    for (const url of ["http://192.168.1.1/admin", "http://localhost:3000/", "https://printer.local/", "file:///etc/hosts", "https://closed.example/p", "https://www.closed.example/p"]) {
      expect(await create.check!({ ...lampArgs(), url }), url).toBeTruthy();
    }
    expect(await create.check!({ ...lampArgs(), schedule: { kind: "once", at: "2026-12-03T09:00" } })).toContain("can't run just once");
    off.price = "Reading web pages is off.";
    expect(await create.check!(lampArgs())).toBe("Reading web pages is off.");
    expect(reads).toEqual([]);
    expect(store.list()).toEqual([]);
  });

  it("checks the arguments in code", async () => {
    const create = tool("watch_create");
    const bad: Record<string, unknown>[] = [
      { ...lampArgs(), kind: "stock" },
      { ...lampArgs(), title: "" },
      { ...lampArgs(), title: "x".repeat(81) },
      lampArgs({ when: "below" }),
      lampArgs({ when: "below", target: 0 }),
      lampArgs({ when: "cheaper" }),
      { ...lampArgs(), condition: undefined },
      { ...lampArgs(), schedule: { kind: "hourly", every: 0 } },
      { title: "Jobs", kind: "list", url: "https://jobs.example/l", condition: { when: "words", words: [] }, schedule: hourly },
      { title: "Jobs", kind: "list", url: "https://jobs.example/l", condition: { when: "words", words: Array(11).fill("x") }, schedule: hourly },
      { title: "Jobs", kind: "list", url: "https://jobs.example/l", condition: { when: "words", words: ["y".repeat(61)] }, schedule: hourly },
      { title: "News", kind: "text", url: "https://news.example/a", condition: { when: "sentence", sentence: "z".repeat(201) }, schedule: hourly },
    ];
    for (const args of bad) expect(await create.check!(args), JSON.stringify(args)).toBeTruthy();
    expect(reads).toEqual([]);
  });

  it("a mail watch: one whole sender address or words, a known mailbox, Mail on", async () => {
    const create = tool("watch_create");
    const args = (more: object) => ({ title: "Invoices", kind: "mail", schedule: hourly, ...more });
    for (const more of [{}, { from: " " }, { from: "Ada Lane <ada@post.example>" }, { from: "ada@post.example, bo@post.example" }, { words: "w".repeat(101) }]) {
      expect(await create.check!(args(more)), JSON.stringify(more)).toBeTruthy();
    }
    expect(await create.check!(args({ account: "other", from: "ada@post.example" }))).toBeTruthy();
    off.mail = "Mail is off.";
    expect(await create.check!(args({ from: "ada@post.example" }))).toBe("Mail is off.");
    delete off.mail;
    mailbox = { label: "Work mail", async search() { return []; } } as unknown as MailAccount;
    expect(await create.check!(args({ from: "ada@post.example", words: "invoice" }))).toBeNull();
    const card = await create.preview!(args({ from: "ada@post.example", words: "invoice" }));
    expect(card).toContain("Source: Work mail · from ada@post.example · with: invoice");
    expect(card).toContain("Now: watching for new messages from now on");
    expect(card).not.toMatch(/other sellers/);
    await create.run(args({ from: "ada@post.example", words: "invoice" }), ctx());
    expect(store.list()[0]).toMatchObject({ spec: { kind: "mail", account: "box1", from: "ada@post.example", words: "invoice" }, seen: [] });
  });

  it("the model's sentence is said to be judged by the model", async () => {
    answer = linkPage(["Baker"]);
    const args = { title: "Cook", kind: "list", url: "https://jobs.example/l", condition: { when: "sentence", sentence: "a cook is wanted" }, schedule: hourly };
    await tool("watch_create").check!(args);
    expect(await tool("watch_create").preview!(args)).toContain("Tell me: when it says: “a cook is wanted” (the model judges this)");
  });
});

describe("watch_list, watch_set, watch_delete", () => {
  async function made(): Promise<string> {
    await tool("watch_create").check!(lampArgs());
    await tool("watch_create").run(lampArgs(), ctx());
    return store.list()[0]!.id;
  }

  it("lists them with ids", async () => {
    const id = await made();
    const listed = await tool("watch_list").run({}, ctx());
    expect(listed).toContain(`id: ${id}`);
    expect(listed).toContain("Desk lamp price");
    expect(listed).toContain("£549.00");
    expect(tool("watch_list").actionClass).toBe("read");
  });

  it("switches one off on a card, and undoes it", async () => {
    const id = await made();
    const set = tool("watch_set");
    expect(set.alwaysAsk).toBe(true);
    expect(await set.preview!({ id, enabled: false })).toContain("Desk lamp price");
    await set.run({ id, enabled: false }, ctx());
    expect(store.get(id)!.enabled).toBe(false);
    await undos.pop()!();
    expect(store.get(id)!.enabled).toBe(true);
  });

  it("changes how often and the condition on a card, and undoes it", async () => {
    const id = await made();
    const set = tool("watch_set");
    expect(await set.check!({ id, schedule: { kind: "once", at: "2026-12-03T09:00" } })).toBeTruthy();
    expect(await set.check!({ id, condition: { when: "words", words: ["x"] } })).toBeTruthy(); // not a price condition
    expect(await set.check!({ id })).toBeTruthy(); // nothing to change
    expect(await set.check!({ id: "nope", enabled: false })).toBeTruthy();
    expect(await set.preview!({ id, condition: { when: "below", target: 600 } })).toContain("when the price is at or below £600.00");
    await set.run({ id, schedule: { kind: "daily", time: "07:30" }, condition: { when: "below", target: 600 } }, ctx());
    // 549 is already below 600: that is not news.
    expect(store.get(id)).toMatchObject({ schedule: { kind: "daily", time: "07:30" }, spec: { condition: { when: "below", target: 600 } }, met: true });
    await undos.pop()!();
    expect(store.get(id)).toMatchObject({ schedule: hourly, spec: { condition: { when: "below", target: 500 } }, met: false });
  });

  it("deletes one on a card, and puts it back", async () => {
    const id = await made();
    const before = store.get(id);
    const remove = tool("watch_delete");
    expect(remove.alwaysAsk).toBe(true);
    expect(await remove.preview!({ id })).toContain("Desk lamp price");
    await remove.run({ id }, ctx());
    expect(store.list()).toEqual([]);
    await undos.pop()!();
    expect(store.get(id)).toEqual(before);
    await expect(remove.run({ id: "nope" }, ctx())).rejects.toThrow(/Nothing was changed/);
  });
});

describe("where they are offered", () => {
  it("a scheduled run is offered none of them", () => {
    const goal = scheduledGoal({ title: "Morning summary", task: "Summarise my calendar.", createdAt: 0 });
    expect(tools.map((x) => x.name)).toEqual(["watch_create", "watch_list", "watch_set", "watch_delete"]);
    for (const x of tools) expect(x.avoidFor?.test(goal), x.name).toBe(true);
    for (const x of tools) expect(x.avoidFor?.test("Tell me when the lamp is under £500"), x.name).toBe(false);
  });

  it("watch_create is listed in every conversation, beside automation_create, with its guide", () => {
    const [area] = toolAreas([{ id: "automations", label: "Scheduled tasks", instructions: WATCH_INSTRUCTIONS }], []);
    expect(area!.alwaysShown).toEqual(["automation_create", "watch_create"]);
    expect(WATCH_INSTRUCTIONS).toMatch(/watch_create/);
  });
});
