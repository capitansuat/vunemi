import { describe, expect, it } from "vitest";
import type { PageData } from "../../../src/main/watches/product.js";
import { itemKey, items, listDoubt, newItems, withWords, type Item } from "../../../src/main/watches/list.js";

const page = (links: PageData["links"], more: Partial<PageData> = {}): PageData => ({
  url: "https://news.example/list", title: "List", status: 200, markdown: "", whole: "", ld: [], micro: [], meta: {}, links, hasPassword: false, ...more,
});
const link = (href: string, text: string, main = true) => ({ href, text, main });
const item = (n: number): Item => ({ key: `news.example/a/${n}`, text: `Story number ${n} of the day`, href: `https://news.example/a/${n}` });

describe("items", () => {
  it("takes main links with 12 characters of text, once per address, the longest text", () => {
    const got = items(page([
      link("/a/1", "Short"), link("/a/2", "A long enough headline"), link("/a/3", "Menu entry", false),
      link("/a/4", "First text of four"), link("/a/4?utm_source=x", "First text of four, longer"),
    ]));
    expect(got.map((i) => i.key)).toEqual(["news.example/a/2", "news.example/a/4"]);
    expect(got[1]!.text).toBe("First text of four, longer");
    expect(got[0]!.href).toBe("https://news.example/a/2");
  });
  it("falls back to every link of 25 characters when no link is main", () => {
    const got = items(page([link("/a/1", "A long enough headline", false), link("/a/2", "A headline of more than 25 characters", false)]));
    expect(got.map((i) => i.key)).toEqual(["~news.example/a/2"]);
  });
  it("only http(s); text is data", () => {
    const got = items(page([link("javascript:void(0)", "A long enough headline"), link("mailto:a@b.example", "A long enough headline"), link("/a/1", "A long‮ enough\u0007 headline")]));
    expect(got.map((i) => i.text)).toEqual(["A long enough headline"]);
  });
});

describe("itemKey", () => {
  it("ignores tracking, order, fragment, scheme, www and a session in the path", () => {
    const a = itemKey("https://www.News.example/a/1?b=2&a=1&utm_campaign=z&GCLID=q&ref_=nav#top");
    expect(a).toBe("news.example/a/1?a=1&b=2");
    expect(itemKey("http://news.example/a/1?a=1&b=2&fbclid=1&msclkid=2&mc_cid=3&igshid=4&PHPSESSID=6")).toBe(a);
    expect(itemKey("https://news.example/a/1;jsessionid=ABC?a=1&b=2")).toBe(a);
  });
  it("keeps a real parameter and the path's case", () => {
    expect(itemKey("https://news.example/A/1?id=7")).not.toBe(itemKey("https://news.example/A/1?id=8"));
    expect(itemKey("https://news.example/A")).not.toBe(itemKey("https://news.example/a"));
  });
  it("is null off the web", () => { expect(itemKey("ftp://x.example/a")).toBeNull(); });
});

describe("newItems and listDoubt", () => {
  const now = [1, 2, 3, 4, 5, 6].map(item);
  it("reordering is nothing new, an item that left and returned is not new", () => {
    const seen = [...now].reverse().map((i) => i.key);
    expect(newItems(now, seen)).toEqual([]);
    expect(newItems(now, seen.slice(1))).toEqual([now[5]]);
  });
  it("keeps the page's order", () => { expect(newItems([item(3), item(1), item(2)], [item(1).key]).map((i) => i.key)).toEqual([item(3).key, item(2).key]); });
  it("doubts an empty page after a list, never a first reading", () => {
    expect(listDoubt([], [item(1).key])).toBe(true);
    expect(listDoubt([], [])).toBe(false);
    expect(listDoubt(now, [])).toBe(false);
  });
  it("doubts over 80% new of at least 5", () => {
    expect(listDoubt(now, ["other.example/x"])).toBe(true);
    expect(listDoubt(now, [item(1).key, item(2).key])).toBe(false); // 4 of 6 new
    expect(listDoubt(now.slice(0, 4), ["other.example/x"])).toBe(false); // too few to judge
    expect(listDoubt(now.slice(0, 5), [item(1).key])).toBe(false); // 80% exactly
  });
});

describe("withWords", () => {
  const list: Item[] = [{ key: "a", text: "İSTANBUL ofis kiralık", href: "" }, { key: "b", text: "Ankara şubesi açıldı", href: "" }];
  it("matches with Turkish folding", () => {
    expect(withWords(list, ["istanbul"]).map((i) => i.key)).toEqual(["a"]);
    expect(withWords(list, ["İstanbul"]).map((i) => i.key)).toEqual(["a"]);
    expect(withWords(list, ["SUBESI"]).map((i) => i.key)).toEqual(["b"]);
    expect(withWords(list, ["ISTANBUL", "ankara"]).map((i) => i.key)).toEqual(["a", "b"]);
    expect(withWords(list, ["ofis kiralik"]).map((i) => i.key)).toEqual(["a"]);
    expect(withWords(list, ["izmir"])).toEqual([]);
  });
});

describe("keys and limits", () => {
  it("keeps sid, s_cid and spm as real parameters", () => {
    for (const k of ["sid", "s_cid", "spm"]) expect(itemKey(`https://news.example/a?${k}=1`)).not.toBe(itemKey(`https://news.example/a?${k}=2`));
  });
  it("normalises percent-encoding case", () => {
    expect(itemKey("https://news.example/a%c3%bc?q=%c3%bc")).toBe(itemKey("https://news.example/a%C3%BC?q=%C3%9C".replace("%9C", "%BC")));
  });
  it("keeps hash-routed fragments, drops plain ones", () => {
    expect(itemKey("https://news.example/#/a/1")).not.toBe(itemKey("https://news.example/#/a/2"));
    expect(itemKey("https://news.example/#!/a/1")).not.toBe(itemKey("https://news.example/#!/a/2"));
    expect(itemKey("https://news.example/a#top")).toBe(itemKey("https://news.example/a"));
  });
  it("holds at most 800 items, the first in page order", () => {
    const got = items(page(Array.from({ length: 1_000 }, (_, i) => link(`/a/${i}`, `Story number ${i} of the day`))));
    expect(got).toHaveLength(800);
    expect(got[0]!.key).toBe("news.example/a/0");
  });
  it("a flip between main and fallback mode is doubt, both ways", () => {
    const stories = Array.from({ length: 10 }, (_, i) => `/s/${i}`);
    const nav = Array.from({ length: 8 }, (_, i) => `/nav/${i}`);
    const text = (h: string) => `A headline that is long enough ${h}`;
    const asMain = items(page([...stories.map((h) => link(h, text(h))), ...nav.map((h) => link(h, text(h), false))]));
    const asFallback = items(page([...stories.map((h) => link(h, text(h), false)), ...nav.map((h) => link(h, text(h), false))]));
    expect(asMain).toHaveLength(10);
    expect(asFallback).toHaveLength(18);
    expect(listDoubt(asFallback, asMain.map((i) => i.key))).toBe(true);
    const navOnly = items(page(nav.map((h) => link(h, text(h), false))));
    expect(listDoubt(navOnly, asMain.map((i) => i.key))).toBe(true);
    expect(listDoubt(asMain, navOnly.map((i) => i.key))).toBe(true);
  });
  it("counts a CJK character as two", () => {
    expect(items(page([link("/a/1", "短い見出しです")])).map((i) => i.text)).toEqual(["短い見出しです"]);
    expect(items(page([link("/a/2", "短い見出")]))).toEqual([]);
  });
  it("folds words without breaking kana or Hangul", () => {
    const j: Item[] = [{ key: "a", text: "バナナ 각", href: "" }];
    expect(withWords(j, ["ハナナ"])).toEqual([]);
    expect(withWords(j, ["バナナ"])).toHaveLength(1);
    expect(withWords(j, ["가"])).toEqual([]);
    expect(withWords(j, ["각"])).toHaveLength(1);
  });
});
