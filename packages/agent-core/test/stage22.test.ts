import { it, expect } from "vitest";
import { bill } from "../src/energy.js";
import { planStudy } from "../src/research-planner.js";
import { papers, series, runPublicStudy } from "../src/public-study.js";
import { saveReports } from "../src/verified-report.js";
const save =
  'Grafikli Excel "/tmp/a.xlsx" ve kaynaklı Word raporu "/tmp/b.docx" olarak kaydet ve doğrula.';
const search =
  "Crossref üzerinden solar energy konusunda 3 makale bul. Başlık, yıl ve atıf sayılarını karşılaştır. ";
const goal = search + save;
const world =
  "Dünya Bankası verileriyle GBR ile FRA için 2019-2022 internet kullanım oranı verilerini karşılaştır. " +
  save;
const energy =
  '"/tmp/in" içindeki son 12 ayın faturaları ile "/tmp/use.xlsx" verilerini eşleştir. %10 tüketim düşüşünün etkisini hesapla. İngiltere enerji fiyatlarını internetten incele. ' +
  save;
it("binds source and output roles independent of ordering", () => {
  expect(planStudy(energy)).toMatchObject({
    kind: "energy",
    book: "/tmp/use.xlsx",
    percent: 10,
  });
  expect(planStudy(goal)).toMatchObject({
    kind: "papers",
    topic: "solar energy",
    count: 3,
  });
  expect(planStudy(save + " " + search)).toEqual(planStudy(goal));
  expect(planStudy(world)).toMatchObject({
    kind: "indicator",
    codes: ["GBR", "FRA"],
    metric: "IT.NET.USER.ZS",
  });
});
it.each([
  goal + " Gönder.",
  goal.replace("a.xlsx", "../a.xlsx"),
  goal.replace("kaydet", "kaydetme"),
  search + goal,
  world.replace("2019", "2024"),
  world.replace("FRA", "GBR"),
  energy.replace("use.xlsx", "a.xlsx"),
  energy.replace("%10", "%100"),
  energy.replace("eşleştir", "atlanmalı"),
])("leaves unsupported requests to the ordinary agent: %s", (g) =>
  expect(planStudy(g)).toBeNull(),
);
it("normalizes reordered British statements without changing units", () => {
  const sample =
    "Statement for March 2026 Payment received: £55.10 Gas (kWh) | 1,012 Electricity (kWh) | 150";
  expect(bill(sample)).toEqual({
    month: "2026-03",
    paid: 5510,
    g: 1012,
    e: 150,
  });
  expect(
    bill(
      "Statement month: 03/2026 Total paid: 55.10 GBP Electricity usage: 150 kWh Gas consumption: 1012 kWh",
    ),
  ).toEqual(bill(sample));
  expect(() => bill(sample.replace("Gas (kWh)", "Gas (m3)"))).toThrow();
  expect(() => bill(sample + " Total paid: 5.00 GBP")).toThrow();
});
const row = (id: number) => ({
  DOI: "10.1234/q" + id,
  title: ["Solar energy and cities"],
  published: { "date-parts": [[2020]] },
  "is-referenced-by-count": id,
});
const payload = (items: unknown[]) => ({ status: "ok", message: { items } });
it("drops irrelevant and unsafe rows and rejects conflicting DOI evidence", () => {
  const r = row(1);
  expect(
    papers(
      payload([
        r,
        r,
        { ...row(2), title: ["Solar"] },
        { ...row(3), DOI: "https://example.com" },
        { ...row(4), title: ["=Solar energy"] },
      ]),
      "solar energy",
      2026,
    ),
  ).toHaveLength(1);
  expect(() =>
    papers(
      payload([r, { ...r, "is-referenced-by-count": 0 }]),
      "solar energy",
      2026,
    ),
  ).toThrow(/Conflicting/);
});
it("does not write when the second lookup disagrees", async () => {
  const job = planStudy(goal);
  if (job?.kind !== "papers") throw Error();
  let url = "",
    reads = 0;
  const calls: string[] = [];
  await expect(
    runPublicStudy(
      job,
      new Date(),
      async (name, args) => {
        calls.push(name);
        if (name === "page_goto") {
          url = String(args.url);
          return "";
        }
        return (
          "[tab 1] Data — " +
          url +
          "\n" +
          JSON.stringify(payload([row(1), row(2), row(++reads === 1 ? 3 : 4)]))
        );
      },
      async () => {},
    ),
  ).rejects.toThrow(/mismatch/);
  expect(calls).toEqual(["page_goto", "page_read", "page_goto", "page_read"]);
});
it("rejects missing, null and duplicate country points", () => {
  const job = planStudy(world);
  if (job?.kind !== "indicator") throw Error();
  const points = job.codes.flatMap((countryiso3code) =>
    [2019, 2020, 2021, 2022].map((y) => ({
      countryiso3code,
      date: String(y),
      value: 0,
      indicator: { id: job.metric },
    })),
  );
  const parse = (p: unknown[]) => series([{ pages: 1 }, p], job);
  expect(parse(points)).toHaveLength(4);
  expect(() => parse(points.slice(1))).toThrow();
  expect(() => parse([...points, points[0]])).toThrow();
  expect(() =>
    parse([{ ...points[0], value: null }, ...points.slice(1)]),
  ).toThrow();
});
it("does not write a report after an invalid chart readback", async () => {
  const writes: string[] = [];
  await expect(
    saveReports(
      { sheet: "a", doc: "b" },
      async (name) => {
        writes.push(name);
        return "";
      },
      async (_, check) => check("Sheet: Sheet1\nChart: bar"),
      [
        ["ID", "Count"],
        ["A", 1],
        ["B", 2],
      ],
      ["title"],
      "chart",
      ["B"],
      3,
    ),
  ).rejects.toThrow(/chart/);
  expect(writes).toEqual(["sheet_make"]);
});

it("keeps year labels off the numeric chart axis", async () => {
  const job = planStudy(world);
  if (job?.kind !== "indicator") throw Error();
  let url = "";
  await expect(
    runPublicStudy(
      job,
      new Date(),
      async (name, args) => {
        if (name === "page_goto") {
          url = String(args.url);
          return "";
        }
        if (name === "page_read") {
          const years = url.endsWith("=2022")
            ? [2022]
            : [2019, 2020, 2021, 2022];
          const points = job.codes.flatMap((countryiso3code) =>
            years.map((y) => ({
              countryiso3code,
              date: String(y),
              value: 30,
              indicator: { id: job.metric },
            })),
          );
          return (
            "[tab 1] Data — " +
            url +
            "\n" +
            JSON.stringify([{ pages: 1 }, points])
          );
        }
        expect(name).toBe("sheet_make");
        expect(args.rows).toEqual([
          ["Yıl", "GBR", "FRA"],
          ...Array.from({ length: 4 }, (_, i) => ["Yıl " + (2019 + i), 30, 30]),
        ]);
        throw Error("captured");
      },
      async () => {},
    ),
  ).rejects.toThrow("captured");
});
it("rechecks an empty tab without replaying navigation or accepting invalid JSON", async () => {
  const job = planStudy(goal);
  if (job?.kind !== "papers") throw Error();
  let url = "";
  const calls: string[] = [];
  await expect(
    runPublicStudy(
      job,
      new Date(),
      async (name, args) => {
        calls.push(name);
        if (name === "page_goto") {
          url = String(args.url);
          return "";
        }
        return (
          "[tab 1] Data — " +
          url +
          "\n" +
          (calls.length === 2 ? "(no visible text)" : "{broken")
        );
      },
      async () => {},
    ),
  ).rejects.toThrow("Invalid registry JSON");
  expect(calls).toEqual(["page_goto", "page_read", "page_read"]);
});
