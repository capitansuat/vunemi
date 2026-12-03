import { describe, expect, it } from "vitest";
import type { MailAccount, MessageSummary, SearchQuery } from "@vunemi/mail";
import { checkMail } from "../../../src/main/watches/mail.js";
import type { Watch } from "../../../src/main/watches/types.js";

const T0 = Date.parse("2026-11-30T10:00:00Z");
const msg = (id: string, date: string, address = "ana@x.example", name = "Ana"): MessageSummary => ({ id, from: { name, address }, subject: "S " + id, date, mailbox: "INBOX", unread: true, hasAttachments: false, snippet: "" });
const watch = (spec: { from?: string; words?: string } = {}, extra: Partial<Watch> = {}): Watch => ({
  id: "w", title: "t", spec: { kind: "mail", account: "a", ...spec }, schedule: { kind: "hourly", every: 1 }, enabled: true, createdAt: T0, failures: 0, outStreak: 0, sources: [], refused: [], events: [], ...extra,
});
function account(result: MessageSummary[] | Error, running?: boolean | Error) {
  const queries: SearchQuery[] = [];
  const a: Record<string, unknown> = { label: "x", search: async (q: SearchQuery) => { queries.push(q); if (result instanceof Error) throw result; return result; } };
  if (running !== undefined) a.running = async () => { if (running instanceof Error) throw running; return running; };
  return { a: a as unknown as MailAccount, queries };
}

describe("checkMail", () => {
  it("reports only messages after createdAt, oldest first, and records them", async () => {
    const { a } = account([msg("3", "2026-11-30T12:00:00Z"), msg("2", "2026-11-30T11:00:00Z"), msg("1", "2026-11-30T09:00:00Z")]);
    const r = await checkMail(a, watch({}, { seen: [] }));
    expect(r).toEqual({ fresh: [expect.objectContaining({ id: "2" }), expect.objectContaining({ id: "3" })], seen: ["2", "3"] });
  });
  it("a message at exactly createdAt is not after it", async () => {
    const { a } = account([msg("1", "2026-11-30T10:00:00Z")]);
    expect(await checkMail(a, watch({}, { seen: [] }))).toEqual({ fresh: [], seen: [] });
  });
  it("at the first check older messages go into seen silently", async () => {
    const { a } = account([msg("2", "2026-11-30T11:00:00Z"), msg("1", "2026-11-29T09:00:00Z")]);
    const r = await checkMail(a, watch());
    expect(r).toEqual({ fresh: [expect.objectContaining({ id: "2" })], seen: ["1", "2"] });
  });
  it("a message without a usable date counts by id, but silently at the first check", async () => {
    const { a } = account([msg("9", "")]);
    expect(await checkMail(a, watch())).toEqual({ fresh: [], seen: ["9"] });
    expect(await checkMail(a, watch({}, { seen: ["1"] }))).toEqual({ fresh: [expect.objectContaining({ id: "9" })], seen: ["1", "9"] });
  });
  it("matches the sender as a whole address, not a longer one or a display name", async () => {
    const { a } = account([
      msg("1", "2026-11-30T11:00:00Z", "ana@x.example.net"),
      msg("2", "2026-11-30T11:01:00Z", "other@y.example", "ana@x.example"),
      msg("3", "2026-11-30T11:02:00Z", " Ana@X.Example "),
    ]);
    const r = await checkMail(a, watch({ from: "ana@x.example" }, { seen: [] }));
    expect(r).toMatchObject({ seen: ["3"] });
  });
  it("never reports the same id twice, in one list or across checks", async () => {
    const { a } = account([msg("1", "2026-11-30T11:00:00Z"), msg("1", "2026-11-30T11:00:00Z"), msg("2", "2026-11-30T12:00:00Z")]);
    const r = await checkMail(a, watch({}, { seen: ["2"] })) as { fresh: MessageSummary[]; seen: string[] };
    expect(r.fresh.map((m) => m.id)).toEqual(["1"]);
    expect(r.seen).toEqual(["2", "1"]);
  });
  it("a thrown search is 'mail', never a throw", async () => {
    expect(await checkMail(account(new Error("401")).a, watch())).toEqual({ unread: "mail" });
  });
  it("Mail not running is 'closed' without any search", async () => {
    const { a, queries } = account([msg("1", "2026-11-30T11:00:00Z")], false);
    expect(await checkMail(a, watch())).toEqual({ unread: "closed" });
    expect(queries).toEqual([]);
  });
  it("a failing running() counts as closed; a running one is searched", async () => {
    expect(await checkMail(account([], new Error("x")).a, watch())).toEqual({ unread: "closed" });
    const { a, queries } = account([], true);
    expect(await checkMail(a, watch({ from: "a@x.example", words: "invoice" }))).toEqual({ fresh: [], seen: [] });
    expect(queries).toEqual([{ from: "a@x.example", text: "invoice", mailbox: "INBOX", limit: 50 }]);
  });
  it("never asks with days", async () => {
    const { a, queries } = account([]);
    await checkMail(a, watch({ from: "a@x.example" }));
    expect(queries[0]).not.toHaveProperty("days");
  });
  it("searches the inbox only, even with no sender or words, and ignores blank ones", async () => {
    const { a, queries } = account([]);
    await checkMail(a, watch({ from: "  ", words: " " }));
    expect(queries).toEqual([{ mailbox: "INBOX", limit: 50 }]);
  });
  it("trims the sender and words it sends", async () => {
    const { a, queries } = account([]);
    await checkMail(a, watch({ from: " a@x.example ", words: " bill " }));
    expect(queries[0]).toMatchObject({ from: "a@x.example", text: "bill" });
  });
  it("a date of 1970 (IMAP with no Date header) is undated: by id, silent at the first check", async () => {
    const { a } = account([msg("5", "1970-01-01T00:00:00.000Z")]);
    expect(await checkMail(a, watch())).toEqual({ fresh: [], seen: ["5"] });
    expect(await checkMail(a, watch({}, { seen: [] }))).toEqual({ fresh: [expect.objectContaining({ id: "5" })], seen: ["5"] });
  });
  it("sorts by date itself, whatever order the server answered in", async () => {
    const { a } = account([msg("1", "2026-11-30T11:00:00Z"), msg("2", "2026-11-30T13:00:00Z"), msg("3", "2026-11-30T12:00:00Z")]);
    const r = await checkMail(a, watch({}, { seen: [] })) as { seen: string[] };
    expect(r.seen).toEqual(["1", "3", "2"]);
  });
});
