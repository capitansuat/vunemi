import { it, expect, vi } from "vitest";
import { localCandidates } from "../src/local-routing.js";
import {
  analysisRequest,
  runAnalysis,
  verifyFindings,
} from "../src/analysis-plan.js";
const one = "vunemi:gemma-3-1b-it-q8_0";
const four = "vunemi:gemma-3-4b-it-q4_k_m";
const grid = '"/tmp/test.csv" alanlarını listele.';
const docs =
  '"/tmp/test.txt" ve "/tmp/test2.txt" değerlerini kg cinsinden karşılaştır.';
const installed = [four, "ollama:gemma-3-1b-a", "vunemi:other", one];
it("limits automatic routing to known local workers and supported tasks", () => {
  expect(localCandidates(grid, installed)).toEqual([four]);
  expect(localCandidates(docs, installed)).toEqual([one, four]);
  expect(localCandidates(docs, installed, one)).toEqual([four]);
  expect(localCandidates(docs, installed, "lmstudio:q")).toEqual([]);
  expect(localCandidates("Merhaba", installed)).toEqual([]);
  expect(localCandidates(docs, [])).toEqual([]);
  expect(localCandidates(grid, [one])).toEqual([]);
});
it("reuses source reads while escalating invalid numeric selections", async () => {
  const read = vi.fn(
    async () => "The confirmed weight of the shipment is 35 kg.",
  );
  const small = vi.fn(async () => '{"ids":[9]}');
  const larger = vi.fn(async () => '{"ids":[1]}');
  const parent = vi.fn(async () => "{}");
  const answer = await runAnalysis(
    analysisRequest(docs)!,
    read,
    parent,
    4000,
    parent,
    [small, larger],
  );
  expect(answer).toContain("eşleşiyor");
  expect(read).toHaveBeenCalledTimes(2);
  expect(small).toHaveBeenCalledTimes(1);
  expect(larger).toHaveBeenCalledTimes(2);
  expect(parent).not.toHaveBeenCalled();
});
it("uses the configured parent when both workers cannot verify", async () => {
  const read = vi.fn(
    async () => "The confirmed weight of the shipment is 35 kg.",
  );
  const bad = async () => "{broken";
  const parent = vi.fn(async () => '{"ids":[1]}');
  await runAnalysis(analysisRequest(docs)!, read, parent, 4000, parent, [
    bad,
    bad,
  ]);
  expect(parent).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenCalledTimes(2);
});
it("does not escalate cancellation", async () => {
  const parent = vi.fn(async () => "{}");
  await expect(
    runAnalysis(
      analysisRequest(grid)!,
      async () => "name\nSarah",
      parent,
      4000,
      parent,
      [
        async () => {
          throw new DOMException("cancel", "AbortError");
        },
      ],
    ),
  ).rejects.toThrow("cancel");
  expect(parent).not.toHaveBeenCalled();
});
it("escalates invalid table programs without sending any cell value", async () => {
  const parent = vi.fn(async () =>
    JSON.stringify({
      steps: [{ op: "sort", field: "score", direction: "asc" }],
      columns: ["score"],
    }),
  );
  const read = vi.fn(async () => "score\n777");
  const worker = vi.fn(
    async (_i: string, _d: unknown) =>
      '{"steps":[{"op":"files_write"}],"columns":["score"]}',
  );
  const answer = await runAnalysis(
    analysisRequest(grid)!,
    read,
    parent,
    4000,
    parent,
    [worker],
  );
  expect(answer).toContain("777");
  expect(JSON.stringify(worker.mock.calls)).not.toContain("777");
  expect(read).toHaveBeenCalledOnce();
  expect(parent).toHaveBeenCalledOnce();
});
it("rejects joined Turkish words without editing the evidence", () => {
  const plan = {
    findings: [{ id: "S1", passage: 1, summary: "Model ön_eğitim kullanır." }],
    conclusion: "Özet hazır.",
  };
  expect(() => verifyFindings(plan, ["The training was completed."])).toThrow(
    /underscore/,
  );
});

it("keeps multi-table plans on the parent and rejects arbitrary top-N on a worker", async () => {
  expect(
    localCandidates(
      '"/tmp/a.csv" ile "/tmp/b.csv" verilerini karşılaştır.',
      installed,
    ),
  ).toEqual([]);
  const good = {
    steps: [{ op: "sort", field: "score", direction: "asc" }],
    columns: ["score"],
  };
  const parent = vi.fn(async () => JSON.stringify(good));
  const worker = async () =>
    JSON.stringify({ ...good, steps: [...good.steps, { op: "limit", n: 3 }] });
  const answer = await runAnalysis(
    analysisRequest(grid)!,
    async () => "score\n1\n2\n3\n4",
    parent,
    4000,
    parent,
    [worker],
  );
  expect(answer).toContain("| 4 |");
  expect(parent).toHaveBeenCalledOnce();
});

it("stops on cancellation before escalating a worker request", async () => {
  const parent = vi.fn(async () => "{}");
  const cancelled = async () => {
    throw new DOMException("Stopped", "AbortError");
  };
  await expect(
    runAnalysis(
      analysisRequest(grid)!,
      async () => "score\n1",
      parent,
      4000,
      parent,
      [cancelled],
    ),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(parent).not.toHaveBeenCalled();
});

it.each(["en az", "en çok"])(
  "distinguishes the threshold %s from a row limit",
  async (phrase) => {
    const task = analysisRequest(
      '"/tmp/seats.csv" dosyasında ' + phrase + " 60 koltuk olanları listele.",
    )!;
    const worker = vi.fn(async () =>
      JSON.stringify({
        steps: [
          {
            op: "filter",
            field: "seats",
            test: phrase === "en az" ? "ge" : "le",
            value: "60",
          },
        ],
        columns: ["seats"],
      }),
    );
    const parent = vi.fn(async () => "{}");
    const answer = await runAnalysis(
      task,
      async () => "seats\n50\n60\n70",
      parent,
      4000,
      parent,
      [worker],
    );
    expect(answer).toContain("| 60 |");
    expect(answer).not.toContain(phrase === "en az" ? "| 50 |" : "| 70 |");
    expect(parent).not.toHaveBeenCalled();
  },
);

it("applies fastest-first order to durations before limiting the result", async () => {
  const task = analysisRequest(
    '"/tmp/time.csv" sürelerini en hızlıdan en yavaşa sırala ve ilk iki satırı göster.',
  )!;
  const worker = async () =>
    JSON.stringify({
      steps: [
        { op: "sort", field: "minutes", direction: "desc" },
        { op: "limit", n: 2 },
      ],
      columns: ["minutes"],
    });
  const parent = vi.fn(async () => "{}");
  const answer = await runAnalysis(
    task,
    async () => "minutes\n50\n60\n70",
    parent,
    4000,
    parent,
    [worker],
  );
  expect(answer).toContain("| 50 |\n| 60 |");
  expect(answer).not.toContain("| 70 |");
  expect(parent).not.toHaveBeenCalled();
});

it("distinguishes references to existing reports from reporting instructions", () => {
  const pair = '"/tmp/x.txt" ve "/tmp/y.txt"';
  expect(
    localCandidates(
      pair + " raporlarındaki mesafeyi kilometre cinsinden karşılaştır.",
      installed,
    ),
  ).toEqual([one, four]);
  expect(
    analysisRequest(pair + " verilerini karşılaştır ve raporla."),
  ).toBeNull();
  expect(
    analysisRequest(pair + " verilerini karşılaştır ve raporlayın."),
  ).toBeNull();
  expect(
    localCandidates(
      '"/tmp/seats.csv" en az 60 koltuk olanları listele.',
      installed,
    ),
  ).toEqual([]);
  expect(
    localCandidates('"/tmp/time.csv" en yüksek iki süreyi listele.', installed),
  ).toEqual([]);
});

it.each([
  ["The dataset is unlabelled.", "Veri seti etiketli.", "Veri seti etiketsiz."],
  [
    "We used supervised learning.",
    "Denetimsiz öğrenme kullanıldı.",
    "Denetimli öğrenme kullanıldı.",
  ],
])("rejects a polarity reversal in %s", (quote, wrong, right) => {
  const verify = (summary: string) =>
    verifyFindings(
      {
        findings: [{ id: "S1", passage: 1, summary }],
        conclusion: "Özet hazır.",
      },
      [quote],
    );
  expect(() => verify(wrong)).toThrow(/opposite/);
  expect(verify(right).statements).toEqual([right]);
});
