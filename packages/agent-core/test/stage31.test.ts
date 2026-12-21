import { it, expect, vi } from "vitest";
import {
  analysisRequest,
  runAnalysis,
  needsParentPlan,
} from "../src/analysis-plan.js";
const goal =
  '"/tmp/test.csv" satış verisinde her area için qty toplamını ve ortalamasını hesapla. Alan, toplam ve ortalama sütunlarını ortalama adede göre küçükten büyüğe listele.';
const grid = analysisRequest(goal)!;
const read = async () => "area,qty\nA,5\nA,3\nB,7";
const proposal = {
  group: "area",
  measure: "qty",
  sort: "avg",
  direction: "asc",
};
it("validates paired metrics and orders by the requested metric", async () => {
  const parent = vi.fn(async () => "{}");
  expect(needsParentPlan(grid.question)).toBe(false);
  const out = await runAnalysis(
    grid,
    read,
    parent,
    4000,
    parent,
    [async () => JSON.stringify(proposal)],
    true,
  );
  expect(out).toContain("| A | 8 | 4 |\n| B | 7 | 7 |");
  expect(parent).not.toHaveBeenCalled();
});
it.each([
  { sort: "sum" },
  { measure: "area" },
  { extra: true },
  { direction: "desc" },
])("rejects invalid pair %j", async (change) => {
  const parent = vi.fn(async () => "{}");
  await expect(
    runAnalysis(
      grid,
      read,
      parent,
      4000,
      parent,
      [async () => JSON.stringify({ ...proposal, ...change })],
      true,
    ),
  ).rejects.toThrow();
  expect(parent).toHaveBeenCalled();
});
it("retains parent routing for mixed operands and limits", () => {
  expect(
    needsParentPlan(
      grid.question.replace("ve ortalamasını", "ve price ortalamasını"),
    ),
  ).toBe(true);
  expect(needsParentPlan(grid.question + " İlk 3 satırı göster.")).toBe(true);
});
const job = analysisRequest(
  '"/tmp/a.txt" ve "/tmp/b.txt" kullanılan renkleri karşılaştır.',
)!;
const texts = [
  "Küçük odanın duvarları yeşil renge boyanmıştır.",
  "Geniş odanın duvarları mavi renge boyanmıştır.",
];
const draft = {
  findings: texts.map((summary, i) => ({
    id: "S" + (i + 1),
    passage: 1,
    summary,
  })),
  conclusion: "Odalar yeşil ve mavi renktedir.",
};
const run = (
  question: string,
  reviewer: () => Promise<string>,
  answer = draft,
  auto = true,
) => {
  let index = 0;
  const parent = vi.fn(async (prompt: string) =>
    JSON.stringify(
      prompt.includes("Restate")
        ? { questions: ["Renkler nelerdir?"], keywords: ["renk"] }
        : answer,
    ),
  );
  return {
    parent,
    output: runAnalysis(
      { ...job, question },
      async () => texts[index++]!,
      parent,
      5000,
      parent,
      [],
      auto,
      reviewer,
    ),
  };
};
it("skips a redundant review only for copied claims and a copied conclusion", async () => {
  const worker = vi.fn(async () => "{}");
  const { parent, output } = run(job.question, worker, {
    ...draft,
    conclusion: texts[0]!,
  });
  await output;
  expect(worker).not.toHaveBeenCalled();
  expect(parent).toHaveBeenCalledTimes(2);
});
it("allows bounded review without more parent inference", async () => {
  const worker = vi.fn(async () =>
    JSON.stringify({ S1: true, S2: true, conclusion: true }),
  );
  const { parent, output } = run(job.question, worker);
  await output;
  expect(worker).toHaveBeenCalledOnce();
  expect(parent).toHaveBeenCalledTimes(2);
});
it("rejects invented quantities and escalates", async () => {
  const worker = vi.fn(async () =>
    JSON.stringify({
      ...draft,
      conclusion: "Odalar 123 metre genişliğindedir.",
    }),
  );
  const { parent, output } = run(job.question, worker);
  expect(await output).not.toContain("123");
  expect(worker).toHaveBeenCalledOnce();
  expect(parent).toHaveBeenCalledTimes(3);
});
it.each(["tarih", "onay", "çelişki", "risk"])(
  "keeps %s on parent",
  async (word) => {
    const worker = vi.fn(async () => "{}");
    const { parent, output } = run(job.question + " " + word, worker);
    await output;
    expect(worker).not.toHaveBeenCalled();
    expect(parent).toHaveBeenCalledTimes(3);
  },
);
it("does not change manual selection", async () => {
  const worker = vi.fn(async () => "{}");
  const { parent, output } = run(job.question, worker, draft, false);
  await output;
  expect(worker).not.toHaveBeenCalled();
  expect(parent).toHaveBeenCalledTimes(2);
});

import { verifyFindings } from "../src/analysis-plan.js";
it("keeps a coordinated phrase intact without exceeding the quote limit", () => {
  const source =
    "Unlike prior work on machines, our new approach is designed to collect detailed measurements from instruments by gathering signals from both left and right channels together.";
  const result = verifyFindings(
    {
      findings: [
        {
          id: "S1",
          passage: 1,
          summary: "Yeni yöntem iki kanaldan da ölçümler toplar.",
        },
      ],
      conclusion: "İki kanal da kullanılır.",
    },
    [source],
  );
  expect(result.evidence[0]).toContain("both left and right");
  expect(source).toContain(result.evidence[0]);
  expect(result.evidence[0]!.split(" ").length).toBeLessThanOrEqual(22);
});

it("distinguishes draft source labels from real quantities when choosing a reviewer", async () => {
  const worker = vi.fn(async () =>
    JSON.stringify({ S1: true, S2: true, conclusion: true }),
  );
  const { output } = run(job.question, worker, {
    ...draft,
    conclusion: "S1 ve S2 için renkler farklıdır.",
  });
  await output;
  expect(worker).toHaveBeenCalledOnce();
});
it.each([
  { S1: true, S2: false, conclusion: true },
  { S1: true, S2: true, conclusion: true, text: "new" },
  { S1: true, S2: true },
])("rejects incomplete or altered endorsements %j", async (verdict) => {
  const worker = vi.fn(async () => JSON.stringify(verdict));
  const { parent, output } = run(job.question, worker);
  await output;
  expect(worker).toHaveBeenCalledOnce();
  expect(parent).toHaveBeenCalledTimes(3);
});
