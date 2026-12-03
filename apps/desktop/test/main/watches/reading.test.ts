import { describe, expect, it } from "vitest";
import type { PageData } from "../../../src/main/watches/product.js";
import { judge, mainText } from "../../../src/main/watches/reading.js";
import { PAGE_SCRIPT } from "../../../src/main/watches/page-script.js";

const page = (more: Partial<PageData> = {}): PageData => ({
  url: "https://shop.example/p/lamp", title: "Lamp | Shop", status: 200, markdown: "", whole: "", ld: [], micro: [], meta: {}, links: [], hasPassword: false, ...more,
});
const text = (length: number) => "The lamp has an oak foot and a linen shade. ".repeat(Math.ceil(length / 44)).slice(0, length).replace(/ $/, ".");
const lines = (n: number) => Array.from({ length: n }, (_, i) => `- Line ${i + 1} of the list, long enough to be a real one`).join("\n");
const lamp = JSON.stringify({ "@context": "https://schema.org", "@type": "Product", name: "Desk Lamp", offers: { "@type": "Offer", price: "49.00", priceCurrency: "GBP" } });
const no = (reason: string) => ({ ok: false, reason });

describe("judge: the status", () => {
  it.each([404, 410])("%i is gone, whatever the page says", (status) => {
    expect(judge(page({ status, title: "Not found", whole: "Not found" }))).toEqual(no("gone"));
    expect(judge(page({ status, whole: text(5000), markdown: lines(12), ld: [lamp] }))).toEqual(no("gone"));
  });

  it.each([400, 401, 403, 429, 451, 500, 503])("%i is no reading", (status) => {
    expect(judge(page({ status, title: "Just a moment...", whole: text(5000) }))).toEqual(no("http"));
  });

  it("no status at all is no reading", () => {
    for (const status of [0, -1]) expect(judge(page({ status, whole: text(5000) }))).toEqual(no("http"));
  });
});

describe("judge: walls served as ordinary pages (Review Focus 2)", () => {
  const denied = "Access Denied\nYou don't have permission to access this page on this server.\nReference 18.0000\nshop.example";

  it.each([
    ["Access Denied at 200, four lines", page({ title: "Access Denied", whole: denied, markdown: denied })],
    ["Just a moment...", page({ title: "Just a moment...", whole: "shop.example\nPerforming security verification" })],
    ["Bir dakika lütfen...", page({ title: "Bir dakika lütfen...", whole: "shop.example\nGüvenlik doğrulaması yapılıyor" })],
    ["a wall that repeats a long address", page({ title: "Access Denied", whole: `${denied}\nhttps://shop.example/p?${"a=b&".repeat(200)}` })],
    ["what it says, under any title", page({ title: "Shop", whole: `Please verify you are a human to go on.\n${text(600)}` })],
    ["Google's own address", page({ url: "https://www.google.com/sorry/index?continue=x", whole: text(5000) })],
    ["Cloudflare's own address", page({ url: "https://shop.example/cdn-cgi/challenge-platform/h/b", whole: text(5000), ld: [lamp] })],
    ["Google's own address with a 404", page({ url: "https://www.google.com/sorry/index", status: 404 })],
  ])("%s is a challenge", (_what, p) => {
    expect(judge(p)).toEqual(no("challenge"));
  });

  it("a cookie wall and nothing else is empty", () => {
    const wall = "We use cookies and similar technologies. ".repeat(10).slice(0, 387);
    expect(judge(page({ title: "Shop", whole: wall, markdown: "" }))).toEqual(no("empty"));
  });

  it("none of them is gone, a reading or an error status", () => {
    for (const title of ["Access Denied", "Just a moment...", "Bir dakika lütfen...", "Shop"]) {
      const r = judge(page({ title, whole: text(387) }));
      expect(r.ok || r.reason === "gone" || r.reason === "http").toBe(false);
    }
  });

  it("a wall's word in the title of a full page, or of a short page that offers something, is not one", () => {
    expect(judge(page({ title: "Güvenlik kamerası | Shop", whole: text(400) }))).toEqual({ ok: true });
    expect(judge(page({ title: "Güvenlik kamerası | Shop", whole: text(100), ld: [lamp] }))).toEqual({ ok: true });
    expect(judge(page({ title: "Cushion", whole: `I'm not a robot, says this cushion. ${text(2000)}` }))).toEqual({ ok: true });
  });
});

describe("judge: sign-in pages", () => {
  it("a password field and little text is one", () => {
    expect(judge(page({ title: "Sign in", whole: text(1499), hasPassword: true }))).toEqual(no("signin"));
  });
  it("a password field beside a real page, or beside what it sells, is not", () => {
    expect(judge(page({ whole: text(1500), hasPassword: true }))).toEqual({ ok: true });
    expect(judge(page({ whole: text(600), hasPassword: true, ld: [lamp] }))).toEqual({ ok: true });
  });
});

describe("judge: empty or not", () => {
  it("0 main lines and 7,400 characters is a page, read whole", () => {
    const p = page({ whole: text(7400) });
    expect(judge(p)).toEqual({ ok: true });
    expect(mainText(p)).toBe(p.whole);
  });
  it("12 real lines is a page, read as they are", () => {
    const p = page({ markdown: lines(12), whole: `Menu\n${lines(12)}\nFooter` });
    expect(judge(p)).toEqual({ ok: true });
    expect(mainText(p)).toBe(lines(12));
  });
  it("under 400 characters is empty, unless it offers something", () => {
    expect(judge(page({ whole: text(399) }))).toEqual(no("empty"));
    expect(judge(page({ whole: text(400) }))).toEqual({ ok: true });
    expect(judge(page({ whole: `${text(50)}${" \n".repeat(400)}` }))).toEqual(no("empty"));
    expect(judge(page({ whole: text(50), ld: [lamp] }))).toEqual({ ok: true });
    expect(judge(page({ whole: text(50), meta: { price: "49.00", currency: "GBP" } }))).toEqual({ ok: true });
    // A product named without a price or stock is not an offer.
    expect(judge(page({ whole: text(50), ld: [JSON.stringify({ "@type": "Product", name: "Desk Lamp" })] }))).toEqual(no("empty"));
  });
});

describe("mainText", () => {
  it("is the main content from five lines up, blank ones not counted", () => {
    expect(mainText(page({ markdown: lines(5), whole: "whole" }))).toBe(lines(5));
    expect(mainText(page({ markdown: lines(4).replaceAll("\n", "\n\n\n"), whole: "whole" }))).toBe("whole");
  });
});

describe("PAGE_SCRIPT", () => {
  it("is one expression that does not throw where there is no page", () => {
    // It runs in pages; here only that it parses, and that each part stands alone.
    const run = new Function(`return (${PAGE_SCRIPT});`) as () => { whole: string; tree: unknown[]; links: unknown[] };
    expect(run()).toMatchObject({ whole: "", tree: [], links: [], ld: [], micro: [], meta: {}, hasPassword: false });
  });
});
