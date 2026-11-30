import { describe, expect, it } from "vitest";
import { t } from "@vunemi/i18n";
import { calibrate, changedLines, shape, textLines } from "../../../src/main/watches/text.js";

const base = ["Opening hours", "Mon to Fri 9 to 5", "Closed on bank holidays", "Contact the front desk", "Bring a valid ID"];
const withAge = (n: number, extra: string[] = []) => [...base, `Last updated ${n} minutes ago`, ...extra].join("\n");

describe("textLines", () => {
  it("folds, trims, drops empty and 1-character lines, links and images, keeps each line once", () => {
    expect(textLines("  Hello   world \n\nx\nHello world\n![logo](https://a.example/l.png)\nSee [the rules](https://a.example/r?x=(1)) now\n- [Menu](/m)\n")).toEqual(["Hello world", "See the rules now", "- Menu"]);
  });
  it("removes control characters and bidi overrides", () => { expect(textLines("A‮b\u0007c line\u0000")).toEqual(["Abc line"]); });
});

describe("shape", () => {
  it("leaves digits and link addresses out, month and day names alone", () => {
    expect(shape("17 minutes ago")).toBe("# § ago");
    expect(shape("Mon 3 Nov 2026")).toBe("¤ # ¤ #");
    expect(shape("Source https://a.example/x?y=1 here")).toBe("Source here");
  });
});

describe("calibrate", () => {
  it("learns the moving line as noise and ignores it later", () => {
    const c = calibrate(withAge(17), withAge(19));
    expect(c.noise).toEqual(["Last updated # § ago"]);
    expect(c.lines).toEqual(base);
    expect(changedLines(withAge(3), c)).toEqual({ was: [], now: [] });
  });
  it("reports a new sentence", () => {
    const c = calibrate(withAge(17), withAge(19));
    expect(changedLines(withAge(3, ["The desk moves to level 2"]), c)).toEqual({ was: [], now: ["The desk moves to level 2"] });
  });
  it("reports a line gone, and a digit change in a steady line", () => {
    const c = calibrate(withAge(17), withAge(19));
    const text = withAge(3).replace("Mon to Fri 9 to 5", "Mon to Fri 9 to 6").replace("Bring a valid ID\n", "");
    expect(changedLines(text, c)).toEqual({ was: ["Mon to Fri 9 to 5", "Bring a valid ID"], now: ["Mon to Fri 9 to 6"] });
  });
  it("a link whose address alone changed is not a change", () => {
    const a = [...base, "Read [the rules](https://a.example/r1) first"].join("\n");
    const b = [...base, "Read [the rules](https://a.example/r2) first"].join("\n");
    const c = calibrate(a, a);
    expect(c.noise).toEqual([]);
    expect(changedLines(b, c)).toEqual({ was: [], now: [] });
  });
  it("is restless when the noise covers over half the lines", () => {
    const a = ["Visitors now: 10", "Posts today: 4", "Online: 7", "Welcome to the board"].join("\n");
    const b = ["Visitors now: 12", "Posts today: 5", "Online: 9", "Welcome to the board"].join("\n");
    expect(() => calibrate(a, b)).toThrow(t("watches.refuse.restless"));
    expect(() => calibrate(withAge(1), withAge(2))).not.toThrow();
  });
  it("caps what it tells", () => {
    const c = calibrate(base.join("\n"), base.join("\n"));
    const many = Array.from({ length: 60 }, (_, i) => `New line ${String.fromCharCode(97 + (i % 26))}${"x".repeat(i)} ${"w".repeat(i < 1 ? 400 : 1)}`);
    const got = changedLines([...base, ...many].join("\n"), c);
    expect(got.now).toHaveLength(40);
    expect(got.now[0]!.length).toBe(300);
    expect(got.now[0]!.endsWith("…")).toBe(true);
  });
});

describe("hostile and large text", () => {
  it.each(["[", "!["])("a line of 200k %s is read in linear time", (ch) => {
    const t0 = Date.now();
    const got = textLines(`${ch.repeat(200_000)}\nNext line here`);
    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(got[1]).toBe("Next line here");
    expect(got[0]!.length).toBeLessThanOrEqual(500);
  });
  it("handles a ] inside link text", () => { expect(textLines("See [a [b] c](https://a.example/u) now")).toEqual(["See a [b] c now"]); });
  it("caps at 2,000 lines of 500 characters", () => {
    const got = textLines(Array.from({ length: 2_500 }, (_, i) => `line ${i} ${"x".repeat(i === 0 ? 900 : 1)}`).join("\n"));
    expect(got).toHaveLength(2_000);
    expect([...got[0]!].length).toBe(500);
  });
});

describe("noise, in context and across languages", () => {
  it("a number alone is noise only under the line before it", () => {
    const mk = (visitors: string, sold: string) => [...base, "Visitors", visitors, "Items sold", sold].join("\n");
    const c = calibrate(mk("1234", "10"), mk("1240", "10"));
    expect(changedLines(mk("1300", "10"), c)).toEqual({ was: [], now: [] });
    expect(changedLines(mk("1300", "15"), c)).toEqual({ was: ["10"], now: ["15"] });
  });
  it("a relative time stays noise whatever its unit, in four languages", () => {
    for (const [a, b, later] of [
      ["Updated 17 minutes ago", "Updated 19 minutes ago", "Updated 2 days ago"],
      ["17 dakika önce güncellendi", "19 dakika önce güncellendi", "1 saat önce güncellendi"],
      ["Vor 17 Minuten aktualisiert", "Vor 19 Minuten aktualisiert", "Vor 2 Tagen aktualisiert"],
      ["17分前に更新", "19分前に更新", "2日前に更新"],
    ] as const) {
      const c = calibrate([...base, a].join("\n"), [...base, b].join("\n"));
      expect(changedLines([...base, later].join("\n"), c), later).toEqual({ was: [], now: [] });
    }
  });
  it("weekday and month names are one token, but a changed date outside noise is still a change", () => {
    expect(shape("Mon 30 Nov")).toBe(shape("Tue 1 Dec"));
    expect(shape("Dienstag 1. Dezember")).toBe(shape("Montag 30. November"));
    const c = calibrate(base.join("\n"), base.join("\n"));
    expect(changedLines([...base, "Opens Tue 1 Dec"].join("\n"), { lines: [...base, "Opens Mon 30 Nov"], noise: c.noise })).toEqual({ was: ["Opens Mon 30 Nov"], now: ["Opens Tue 1 Dec"] });
  });
  it("refuses a page with too little text", () => {
    expect(() => calibrate("One\nTwo", "One\nTwo")).toThrow(t("watches.refuse.empty"));
    expect(() => calibrate(base.join("\n"), "One\nTwo")).toThrow(t("watches.refuse.empty"));
  });
});
