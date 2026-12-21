import { expect, it } from "vitest";
import {
  bill,
  period,
  prices,
  usage,
  runEnergy,
  energyPlan,
} from "../src/energy.js";
import { supportedSummary } from "../src/source-report.js";
const date = new Date("2026-12-20T21:00:00Z");
it("checks terms against the corresponding abstract", () => {
  const source = {
    title: "HTTP",
    abstract: "HTTP semantics",
    date: "June 2022",
  };
  expect(supportedSummary("HTTP hakkında.", source)).toBe(true);
  for (const line of ["HyperHTTP hakkında.", "HTTP 999.", "[HTTP]"])
    expect(supportedSummary(line, source)).toBe(false);
});
it("binds only authorized energy paths", () => {
  const goal =
    'İngiltere’deki enerji maliyetlerini güvenilir internet kaynaklarından araştır. "/tmp/in" klasöründeki son 12 aylık PDF faturalarını "/tmp/in.xlsx" tüketim kayıtlarıyla karşılaştır. Tüketim %10 azalırsa tasarrufu hesapla. Grafikli Excel dosyasını "/tmp/out.xlsx" ve kaynaklı yönetici raporunu "/tmp/out.docx" olarak kaydet ve doğrula.';
  expect(energyPlan(goal)?.percent).toBe(10);
  for (const bad of [
    goal + " send",
    goal.replace("out.xlsx", "in.xlsx"),
    goal.replace("/tmp/in", "/tmp/../in"),
  ])
    expect(energyPlan(bad)).toBeNull();
});
it("rejects duplicate facts", () => {
  const text =
    "Invoice for 2026-11. Gas usage was 34 kWh. You used 25 kWh of electricity. Amount paid: GBP 40.04";
  expect(bill(text)).toEqual({ month: "2026-11", e: 25, g: 34, paid: 4004 });
  expect(() => bill(text + " Gas: 123 kWh")).toThrow();
});
it("verifies meter formula ranges and caches", () => {
  const sheet = [
    "Sheet: meters",
    "A1: Month",
    "B1: Electricity kWh",
    "C1: Gas kWh",
    ...Array.from(
      { length: 12 },
      (_, i) =>
        "A" +
        (i + 2) +
        ": " +
        new Date(Date.UTC(2025, 11 + i, 1)).toISOString().slice(0, 7) +
        "\nB" +
        (i + 2) +
        ": 42\nC" +
        (i + 2) +
        ": 23",
    ),
    "A14: SUM",
    "B14: formula=SUM(B2:B13); cached=504",
    "C14: formula=SUM(C2:C13); cached=276",
  ].join("\n");
  expect(usage(sheet, date)).toHaveLength(12);
  for (const bad of ["504", "B2:B13", "2026-11"].map((v) =>
    sheet.replace(v, "0"),
  ))
    expect(() => usage(bad, date)).toThrow();
});
it("does not use announced next-quarter rates", () => {
  const text =
    "Direct Debit until 31 December 2026 Electricity costs | 26.32p per kWh, 54.83p standing charge per day (from January: 32.69p per kWh, 55.00p standing charge) Gas costs | 7.97p per kWh, 29.68p standing charge";
  expect(prices(text, period(date), "guide")).toEqual([2632, 5483, 797, 2968]);
  expect(prices(text, period(new Date("2027-01-01")), "guide")).toBeNull();
});
it.each(["conflict", "meter", "redirect"])(
  "blocks writes on %s",
  async (mode) => {
    const job = {
      kind: "energy" as const,
      dir: "/tmp/pdf",
      book: "/tmp/in.xlsx",
      percent: 10,
      sheet: "/tmp/out.xlsx",
      doc: "/tmp/out.docx",
    };
    const keys = Array.from({ length: 12 }, (_, i) =>
      new Date(Date.UTC(2025, 11 + i, 1)).toISOString().slice(0, 7),
    );
    const workbook = [
      "Sheet: Data",
      "A1: Month",
      "B1: Electricity kWh",
      "C1: Gas kWh",
      ...keys.flatMap((k, i) => [
        "A" + (i + 2) + ": " + k,
        "B" + (i + 2) + ": 1",
        "C" + (i + 2) + ": 2",
      ]),
      "A14: SUM",
      "B14: formula=SUM(B2:B13); cached=12",
      "C14: formula=SUM(C2:C13); cached=24",
    ].join("\n");
    let url = "",
      writes = 0;
    const invoke = async (name: string, args: Record<string, unknown>) => {
      if (name === "files_list")
        return (
          "/tmp/pdf (newest first):\n" + keys.map((k) => k + ".pdf").join("\n")
        );
      if (name === "files_read") {
        if (args.path === job.book) return workbook;
        return (
          "Invoice for " +
          String(args.path).slice(-11, -4) +
          " Electricity: 1 kWh. Gas usage was " +
          (mode === "meter" ? 3 : 2) +
          " kWh. Total charges: GBP 14.50"
        );
      }
      if (name === "page_search") return "";
      if (name === "page_goto") {
        url = String(args.url);
        return "";
      }
      if (name === "page_read") {
        const header =
          "[tab 1] Rates — " +
          (mode === "redirect" ? "https://example.org/" : url) +
          "\n";
        const rate = (v: string) =>
          " rates on average " +
          v +
          " pence per kilowatt hour (kWh). The daily standing charge is 40.00 pence per day.";
        if (url.includes("/news/"))
          return (
            header +
            "Direct Debit 1 October to 31 December 2026 Electricity" +
            rate("27.10") +
            " Gas" +
            rate("8.00")
          );
        if (url.includes("uswitch"))
          return (
            header +
            "Direct Debit until 31 December 2026 Electricity costs | 27.11p per kWh, 40.00p standing charge | Gas costs | 8.00p per kWh, 40.00p standing charge"
          );
        return header;
      }
      writes++;
      return "";
    };
    await expect(runEnergy(job, date, invoke, async () => {})).rejects.toThrow(
      mode === "meter"
        ? /meter mismatch/
        : mode === "redirect"
          ? /Two matching/
          : /Conflicting/,
    );
    expect(writes).toBe(0);
  },
);
