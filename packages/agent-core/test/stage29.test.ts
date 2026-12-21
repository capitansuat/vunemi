import { expect, it } from "vitest";
import {
  analysisRequest,
  groupedMeasures,
  runAnalysis,
} from "../src/analysis-plan.js";
import { tableWidth } from "../src/table-route.js";
it("only expands PDF and mixed reads on healthy high-capacity hosts", () => {
  for (const ext of ["pdf", "karma"]) {
    const gb = 1024 ** 3;
    expect(tableWidth(ext, 10, 12 * gb, 1)).toBe(ext === "pdf" ? 4 : 3);
    expect(tableWidth(ext, 10, 11 * gb, 1)).toBe(3);
    expect(tableWidth(ext, 8, 8 * gb, 1)).toBe(3);
    expect(tableWidth(ext, 6, 32 * gb, 1)).toBe(2);
    expect(tableWidth(ext, 8, 7 * gb, 1)).toBe(2);
    expect(tableWidth(ext, 8, 32 * gb, 2)).toBe(2);
    expect(tableWidth(ext, 8, 32 * gb, 4)).toBe(1);
    expect(tableWidth(ext, 8, 32 * gb, null)).toBe(2);
  }
});
it("distinguishes ranking from a requested maximum", () => {
  expect(
    groupedMeasures(
      "Her ekip için toplam satışa göre en yüksek iki ekibi listele",
    ),
  ).toEqual(["sum"]);
  expect(
    groupedMeasures("Her ekip için minimum ve maksimum geliri hesapla"),
  ).toEqual(["min", "max"]);
});
it("checks that ranked groups still include every requested measure", async () => {
  const task = analysisRequest(
    '"/tmp/t.csv" Her ekip için puan toplamını ve ortalamasını hesapla. İlk iki ekibi toplam puana göre azalan sırada listele.',
  )!;
  let calls = 0;
  const result = await runAnalysis(
    task,
    async () => "ekip,puan\nA,12\nA,6\nB,13\nC,3",
    async (prompt) => {
      expect(prompt).toContain("metrics");
      return JSON.stringify({
        steps: [
          {
            op: "group",
            by: "ekip",
            metrics: ["sum", "avg"].map((fn) => ({
              fn,
              field: "puan",
              as: fn,
            })),
          },
          { op: "sort", field: "sum", direction: "desc" },
          { op: "limit", n: 2 },
        ],
        columns: ++calls === 1 ? ["ekip", "sum"] : ["ekip", "sum", "avg"],
      });
    },
    4000,
    undefined,
    [],
    true,
  );
  expect(calls).toBe(2);
  expect(result).toContain("| A | 18 | 9 |\n| B | 13 | 13 |");
  expect(result).not.toContain("| C |");
});

import { tableAccumulator, tableJob } from "../src/table-route.js";
it("preserves earliest source names for ties even when PDFs read first", () => {
  const job = tableJob(
    '"/tmp/in" klasöründeki 2 karma dosyasını incele. Sadece status=approved satırlarını item alanına göre grupla. kg için minimum ve maksimum değerleri farklı olan grupları artan grup sırasıyla "/tmp/result.csv" dosyasına kaydet ve doğrula. Uç değerlerin kaynak dosyalarını da belirt.',
  )!;
  const acc = tableAccumulator(job);
  for (const file of ["z.pdf", "a.docx"])
    acc.add("item,kg,status\nP,5,approved\nP,8,approved\n", file);
  expect(acc.finish().citations).toBe("P — min a.docx, max a.docx");
});
it("distinguishes an evidence request from an instruction to append", () => {
  const request = '"/tmp/a.txt" ve "/tmp/b.txt" belgelerini karşılaştır. ';
  expect(
    analysisRequest(request + "Her bulguyu bir alıntıyla destekle.")?.mode,
  ).toBe("text");
  expect(analysisRequest(request + "Listeye ekle.")).toBeNull();
  expect(analysisRequest(request + "Listeye EKLE!")).toBeNull();
});

import { verifyFindings } from "../src/analysis-plan.js";
it("checks requested times per source and rejects invented audience characteristics", () => {
  const sources = [
    "Volunteers visit residents on Fridays.",
    "Students meet on Monday mornings.",
  ];
  const question = "Kimlere ne zaman hizmet veriliyor?";
  const result = (first: string, conclusion: string) =>
    verifyFindings(
      {
        findings: [
          { id: "S1", passage: 1, summary: first },
          {
            id: "S2",
            passage: 1,
            summary: "Öğrenciler pazartesi sabahları buluşur.",
          },
        ],
        conclusion,
      },
      sources,
      sources,
      question,
    );
  const ok = "Gönüllüler cuma günleri mahalle sakinlerini ziyaret eder.";
  expect(
    result(ok, "İki etkinlik farklı günlerde gerçekleşir.").statements,
  ).toHaveLength(2);
  expect(() =>
    result(
      "Gönüllüler mahalle sakinlerini ziyaret eder.",
      "Ziyaret cuma günü gerçekleşir.",
    ),
  ).toThrow(/day or time/);
  expect(() => result(ok, "Gönüllüler emekli sakinleri ziyaret eder.")).toThrow(
    /employment/,
  );
  const comparison = verifyFindings(
    {
      findings: [
        { id: "S1", passage: 1, summary: ok },
        { id: "S2", passage: 1, summary: "Öğrenciler pazartesi buluşur." },
      ],
      conclusion: "Gönüllüler emekli sakinleri ziyaret eder.",
    },
    sources,
    sources,
    question,
  );
  expect(comparison.summary).toBe(
    "Özetlerde geçen zaman ifadeleri\n\nS1 (cuma) · S2 (pazartesi)",
  );
  expect(() =>
    result(
      "Gönüllüler cuma günleri emekli sakinleri ziyaret eder.",
      "Hizmetler farklıdır.",
    ),
  ).toThrow(/employment/);
  expect(() =>
    result(
      "Gönüllüler cuma günleri engelli sakinleri ziyaret eder.",
      "İki etkinlik farklı günlerdedir.",
    ),
  ).toThrow(/disability/);
});
