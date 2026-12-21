import { it, expect, vi } from "vitest";
import { analysisRequest, runAnalysis } from "../src/analysis-plan.js";
const request =
  '"/tmp/a.csv" kayıtlarından yalnızca state değeri open olanları al. Her zone için price toplamını hesapla ve toplam tutarı büyükten küçüğe listele.';
const slots = {
  filter: "state",
  value: "open",
  group: "zone",
  measure: "price",
  direction: "desc",
};
const table = async () =>
  "zone,price,state\nX,2.51,open\nX,0.5,open\nY,3,open\nY,25,closed";
const general = JSON.stringify({
  steps: [
    { op: "filter", field: "state", test: "eq", value: "open" },
    { op: "group", by: "zone", fn: "sum", field: "price", as: "cost" },
    { op: "sort", field: "cost", direction: "desc" },
  ],
  columns: ["zone", "cost"],
});
it("keeps validated simple totals on the small worker", async () => {
  const parent = vi.fn(async () => general);
  const worker = vi.fn(async (prompt: string) => {
    expect(prompt).toContain('"measure"');
    return JSON.stringify(slots);
  });
  const out = await runAnalysis(
    analysisRequest(request)!,
    table,
    parent,
    4200,
    parent,
    [worker],
    true,
  );
  expect(out).toContain("| X | 3.01 |\n| Y | 3 |");
  expect(parent).not.toHaveBeenCalled();
  expect(worker).toHaveBeenCalledOnce();
});
it.each([
  { direction: "asc" },
  { filter: "zone" },
  { value: "closed" },
  { measure: "zone" },
  { group: "price" },
  { extra: "ignored" },
])("refuses inconsistent compact slots %j", async (changed) => {
  const parent = vi.fn(async () => general);
  const out = await runAnalysis(
    analysisRequest(request)!,
    table,
    parent,
    4200,
    parent,
    [async () => JSON.stringify({ ...slots, ...changed })],
    true,
  );
  expect(parent).toHaveBeenCalledOnce();
  expect(out).toContain("| X | 3.01 |");
});
it("keeps manual analysis on the full planner", async () => {
  const parent = vi.fn(async (prompt: string) => {
    expect(prompt).toContain('"steps"');
    return general;
  });
  await runAnalysis(analysisRequest(request)!, table, parent, 4200);
  expect(parent).toHaveBeenCalledOnce();
});
const documents = [
  "The first team uses a train for long journeys.",
  "The second team prefers a bus for short journeys.",
];
const textJob = analysisRequest(
  '"/tmp/one.txt" ve "/tmp/two.txt" ulaşım tercihlerindeki farkı Türkçe karşılaştır.',
)!;
const outline = {
  questions: ["Ekipler nasıl yolculuk yapıyor?"],
  keywords: ["team"],
};
const draft = {
  findings: [
    { id: "S1", passage: 1, summary: "Birinci ekip trenle seyahat eder." },
    { id: "S2", passage: 1, summary: "İkinci ekip otobüsü tercih eder." },
  ],
  conclusion: "Ekipler farklı araçlarla yolculuk yapıyor.",
};
it("runs a separate evidence review without rereading files, validates corrections", async () => {
  let index = 0;
  const read = vi.fn(async () => documents[index++]!);
  const review = {
    ...draft,
    conclusion: "İlk ekip treni, diğer ekip otobüsü seçer.",
  };
  const ask = vi.fn(async (prompt: string, data: unknown) => {
    if (prompt.includes("independent Turkish")) {
      expect(data).toMatchObject({ draft });
      return JSON.stringify(review);
    }
    return JSON.stringify(prompt.includes("Restate") ? outline : draft);
  });
  const out = await runAnalysis(textJob, read, ask, 5000, ask, [], true);
  expect(out).toContain(review.conclusion);
  expect(read).toHaveBeenCalledTimes(2);
  expect(ask).toHaveBeenCalledTimes(3);
});
it("fails closed if the reviewer adds an unsupported number", async () => {
  let index = 0;
  const ask = async (prompt: string) =>
    JSON.stringify(
      prompt.includes("Restate")
        ? outline
        : prompt.includes("independent Turkish")
          ? { ...draft, conclusion: "Yolculuk 750 gün sürer." }
          : draft,
    );
  await expect(
    runAnalysis(
      textJob,
      async () => documents[index++]!,
      ask,
      5000,
      ask,
      [],
      true,
    ),
  ).rejects.toThrow(/Unsupported number/);
});
it("distinguishes routes from a request to send the answer", () => {
  const base = '"/tmp/a.txt" ve "/tmp/b.txt" ulaşım yollarını karşılaştır';
  expect(analysisRequest(base)?.mode).toBe("text");
  for (const verb of [
    "yolla",
    "yollayın",
    "yollar mısın",
    "yollayabilir misin",
  ])
    expect(analysisRequest(base + " ve sonucu " + verb)).toBeNull();
});
it("rejects a reversed approval in a reviewed finding", async () => {
  let i = 0;
  const read = async () =>
    [
      "The team has not approved the proposed community project.",
      "The board has approved the proposed community project.",
    ][i++]!;
  const ask = async (prompt: string) =>
    JSON.stringify(
      prompt.includes("Restate")
        ? outline
        : {
            ...draft,
            findings: draft.findings.map((f) => ({
              ...f,
              summary: "Yeni proje onaylandı.",
            })),
          },
    );
  await expect(
    runAnalysis(
      { ...textJob, question: "Hangi proje onaylandı? Karşılaştır." },
      read,
      ask,
      5000,
      ask,
      [],
      true,
    ),
  ).rejects.toThrow(/approval status/);
});
it("rejects an alternative route that loses the direction in its source", async () => {
  let i = 0;
  const read = async () =>
    [
      "The western entrance is open during maintenance.",
      "Use the replacement bus during maintenance.",
    ][i++]!;
  const ask = async (prompt: string) =>
    JSON.stringify(prompt.includes("Restate") ? outline : draft);
  await expect(
    runAnalysis(
      { ...textJob, question: "Alternatif girişleri karşılaştır." },
      read,
      ask,
      5000,
      ask,
      [],
      true,
    ),
  ).rejects.toThrow(/route direction batı/);
});
