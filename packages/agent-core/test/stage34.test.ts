import { expect, it, vi } from "vitest";
import { analysisRequest, runAnalysis } from "../src/analysis-plan.js";
import type { GridRejection } from "../src/events.js";
const question =
  '"/tmp/values.csv" her team için qty toplamını ve ortalamasını hesapla. Grup, toplam ve ortalama sütunlarını toplam adede göre büyükten küçüğe listele.';
const data = "team,qty\nA,3.5\nB,6\nA,3.5";
function setup(csv = data, reply = "{}") {
  const local = { direct: false, rejected: [] as GridRejection[] };
  const parent = vi.fn(async () => {
    throw Error("parent");
  });
  const worker = vi.fn(async () => reply);
  const read = vi.fn(async () => csv);
  const run = (goal = question, auto = true) =>
    runAnalysis(
      analysisRequest(goal)!,
      read,
      parent,
      4000,
      parent,
      [worker],
      auto,
      undefined,
      local,
    );
  return { local, parent, worker, read, run };
}
it.each([
  ["toplam", "| A | 7 | 3.5 |"],
  ["ortalama", "| B | 6 | 6 |"],
])("computes %s with no inference", async (metric, first) => {
  const t = setup();
  const answer = await t.run(
    question.replace("toplam adede", metric + " adede"),
  );
  expect(answer.split("\n")[6]).toBe(first);
  expect(t.read).toHaveBeenCalledExactlyOnceWith("files_read", {
    path: "/tmp/values.csv",
    checks: { nonempty: true },
  });
  expect(t.parent).not.toHaveBeenCalled();
  expect(t.worker).not.toHaveBeenCalled();
  expect(t.local).toEqual({ direct: true, rejected: [] });
});
it.each([
  "team,qty\nA,invalid",
  "team,team\nA,3",
  "team,qty\nA",
  "team,qty\n[… the first",
])("fails closed on malformed input %s", async (csv) => {
  const t = setup(csv);
  await expect(t.run()).rejects.toThrow();
  expect(t.worker).not.toHaveBeenCalled();
  expect(t.parent).not.toHaveBeenCalled();
});
it("preserves manual and limited planning", async () => {
  const manual = setup();
  await expect(manual.run(question, false)).rejects.toThrow("parent");
  expect(manual.local.direct).toBe(false);
  const limited = setup();
  await expect(limited.run(question + " İlk 2 satırı göster.")).rejects.toThrow(
    "parent",
  );
  expect(limited.worker).toHaveBeenCalledOnce();
});
it.each(["group", "measure", "sort", "direction"])(
  "records only a bounded mismatch code for %s",
  async (key) => {
    const t = setup(
      "team,qty,note\nA,1,X",
      JSON.stringify({
        group: "team",
        measure: "qty",
        sort: "sum",
        direction: "desc",
        [key]: "private",
      }),
    );
    await expect(t.run()).rejects.toThrow("parent");
    expect(t.local).toEqual({ direct: false, rejected: [key] });
  },
);
it("reports malformed JSON without retaining output", async () => {
  const t = setup("team,qty,note\nA,1,X", "not-json private");
  await expect(t.run()).rejects.toThrow("parent");
  expect(t.local.rejected).toEqual(["json"]);
});
it("requires a final latency sort and records its omission before fallback", async () => {
  const job = analysisRequest(
    '"/tmp/s.csv" her hat için ortalama süreyi hesapla. En hızlıdan en yavaşa hat ve dakika ortalamasını göster.',
  )!;
  const local = { direct: false, rejected: [] as GridRejection[] };
  const steps = [
    { op: "group", by: "hat", fn: "avg", field: "dakika", as: "sure" },
  ];
  const columns = ["hat", "sure"];
  const worker = vi.fn(async (_prompt: string) =>
    JSON.stringify({ steps, columns }),
  );
  const parent = vi.fn(async () =>
    JSON.stringify({
      steps: [...steps, { op: "sort", field: "sure", direction: "asc" }],
      columns,
    }),
  );
  const out = await runAnalysis(
    job,
    async () => "hat,dakika\nA,15\nB,5",
    parent,
    4000,
    parent,
    [worker],
    true,
    undefined,
    local,
  );
  expect(worker.mock.calls[0]![0]).toContain("The final step MUST be");
  expect(local.rejected).toEqual(["sort"]);
  expect(out).toContain("| B | 5 |\n| A | 15 |");
});
