import { expect, it } from "vitest";
import {
  analysisRequest,
  computePlan,
  runAnalysis,
  verifyFindings,
} from "../src/analysis-plan.js";
import { turkishProse } from "../src/source-report.js";
const task =
  'Planla ve uygula. "/tmp/a.csv" ve "/tmp/b.csv" dosyalarını karşılaştır. Sonucu sadece sohbette göster.';
it("accepts explicit read-only requests", () => {
  expect(analysisRequest(task)).toEqual({
    kind: "analysis",
    mode: "grid",
    sources: ["/tmp/a.csv", "/tmp/b.csv"],
    question: "S1 ve S2 dosyalarını karşılaştır.",
  });
});
it.each([
  task.replace("a.csv", "../a.csv"),
  task.replace("a.csv", "b.csv"),
  task.replace("a.csv", "a.txt"),
  task.replace("Planla ve uygula.", ""),
  task + " Gönder.",
  task.replace("/tmp/a.csv", "https://example.org/a"),
])("does not bind unsafe or mixed sources %s", (s) =>
  expect(analysisRequest(s)).toBeNull(),
);
const plan = {
  steps: [
    { op: "join", source: "S2", key: "id" },
    {
      op: "derive",
      left: "price",
      right: "units",
      math: "multiply",
      as: "net",
    },
    { op: "filter", field: "net", test: "gt", value: "1" },
    { op: "group", field: "net", fn: "sum", by: "tag", as: "total" },
    { op: "sort", field: "total", direction: "desc" },
    { op: "limit", n: 1 },
  ],
  columns: ["tag", "total"],
};
it("executes a model plan on local inputs without sending cell values to the planner", async () => {
  const request = analysisRequest(task)!;
  const seen: string[] = [];
  const output = await runAnalysis(
    request,
    async (tool, args) => {
      seen.push(tool);
      return args.path === "/tmp/a.csv"
        ? "id,units,tag\nA,2,arctic\nB,7,amber\nC,1,amber"
        : "id,price\nA,5.5\nB,1.8\nC,0.7";
    },
    async (_, data) => {
      expect(JSON.stringify(data)).not.toContain("arctic");
      return JSON.stringify(plan);
    },
    8000,
  );
  expect(output).toContain("| amber | 12.6 |");
  expect(seen).toEqual(["files_read", "files_read"]);
});
it("blocks an unsupported model operation before execution", async () => {
  const calls: string[] = [];
  await expect(
    runAnalysis(
      analysisRequest(task)!,
      async (tool) => {
        calls.push(tool);
        return "x\n1";
      },
      async () =>
        JSON.stringify({ steps: [{ op: "files_write" }], columns: ["x"] }),
      6000,
    ),
  ).rejects.toThrow(/Unsupported operation/);
  expect(calls).toEqual(["files_read", "files_read"]);
});
it("refuses incomplete joins and ambiguous keys", () => {
  const row = new Map([["id", "x"]]);
  expect(() => computePlan(plan, [[row], [row, row]])).toThrow(/Ambiguous/);
  expect(() => computePlan(plan, [[row], [new Map([["id", "y"]])]])).toThrow(
    /Unmatched/,
  );
});
it("validates evidence against the cited source", () => {
  const quote = "There were fifteen participants in the study.";
  const item = {
    id: "S1",
    quote,
    summary: "Çalışmada on beş katılımcı vardı.",
  };
  const result = { findings: [item], conclusion: "Katılım kaydedildi." };
  expect(verifyFindings(result, [quote]).evidence).toEqual([quote]);
  expect(() => verifyFindings(result, ["other source"])).toThrow();
  expect(() =>
    verifyFindings({ ...result, conclusion: "200 kişi katıldı." }, [quote]),
  ).toThrow();
  expect(() =>
    verifyFindings({ ...result, findings: [{ ...item, id: "S2" }] }, [quote]),
  ).toThrow();
});
it("catches English predicates left in Turkish sentences", () => {
  expect(turkishProse("Ortak kavramları establishes kurar.")).toBe(false);
  expect(turkishProse("Davranışı indicate eden başlıklar.")).toBe(false);
  expect(turkishProse("HTTP ortak kavramları tanımlar.")).toBe(true);
});

it("checks magnitudes and rejects excerpts assembled across gaps", () => {
  const quote = "Production increased to 12 million units.";
  const finding = {
    id: "S1",
    quote,
    summary: "Üretim 12 milyon birime ulaştı.",
  };
  const valid = { findings: [finding], conclusion: "Üretim yükseldi." };
  expect(verifyFindings(valid, [quote]).evidence).toEqual([quote]);
  expect(() =>
    verifyFindings(
      valid,
      [quote],
      ["Production increased. Later it fell to 12 million units."],
    ),
  ).toThrow();
  expect(() =>
    verifyFindings(
      { ...valid, conclusion: "Üretim 12 milyar birime ulaştı." },
      [quote],
    ),
  ).toThrow(/magnitude/);
});

it("never accepts evidence after an unexpected page change", async () => {
  const req = analysisRequest(
    'Planla ve uygula. "https://example.org/a" içeriğini özetle. Sonucu sohbette göster.',
  )!;
  let asked = false;
  await expect(
    runAnalysis(
      req,
      async (name) =>
        name === "page_read"
          ? "[tab 1] More — https://example.org/b\nunrelated"
          : "",
      async () => {
        asked = true;
        return "";
      },
      4000,
    ),
  ).rejects.toThrow(/Unexpected source/);
  expect(asked).toBe(false);
});

import {publicationLine} from "../src/source-report.js";
it("requires an extract from the right publication and the title acronym",()=>{
 const source={title:"ABCD protocol",abstract:"The protocol specifies the rules for file transfers.",date:"March 2020"};
 const item={quote:"the rules for file transfers",summary:"ABCD dosya aktarım kurallarını belirler."};
 expect(publicationLine(item,source)).toBe(item.summary);
 expect(publicationLine({...item,summary:"Farklı bir konuyu inceler."},source)).toBeNull();
 expect(publicationLine({...item,quote:"an unrelated source text"},source)).toBeNull();
});

it("resolves only existing passages in the cited original", () => {
  const source = "A group was formed. The group met every Monday.";
  const entry = { id: "S1", passage: 2, summary: "Grup her pazartesi toplandı." };
  const plan = { findings: [entry], conclusion: "Haftalık toplantılar yapıldı." };
  expect(verifyFindings(plan, [source]).evidence).toEqual(["The group met every Monday."]);
  expect(() => verifyFindings(plan, [source], ["A group was formed."])).toThrow();
  entry.passage = 3;
  expect(() => verifyFindings(plan, [source])).toThrow();
});

it("distinguishes source labels from unsupported quantities", () => {
  const quote = "Participants gathered at the venue.";
  const check = (summary: string) => verifyFindings({
    findings: [{id:"S1", quote, summary}], conclusion: "S1 katılımı bildirdi."
  }, [quote]);
  expect(() => check("S1 katılımcıların toplandığını bildirdi.")).not.toThrow();
  expect(() => check("S1 kaynağı 1 katılımcı bildirdi.")).toThrow();
  expect(() => check("S2 katılımcıların toplandığını bildirdi.")).toThrow();
});

it("detects one-sided reporting of a shared magnitude", () => {
  const source = "The annual count was reported by the organization after a review of all the data collected in the past year as 42 million visits.";
  const first = { id: "S1", passage: 1, summary: "Yılda 42 milyon ziyaret kaydedildi." };
  const second = { ...first, id: "S2" };
  const plan = { findings: [first, second], conclusion: "Ziyaret sayıları eşleşiyor." };
  expect(verifyFindings(plan, [source,source]).evidence[0]).toContain("42 million");
  second.summary = "Ziyaret sayısı belirtilmedi.";
  expect(() => verifyFindings(plan, [source,source])).toThrow(/Recheck both/);
  expect(() => verifyFindings(plan, [source,"Visits were recorded."])).not.toThrow();
});
