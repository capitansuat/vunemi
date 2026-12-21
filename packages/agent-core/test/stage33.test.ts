import { analysisRequest, runAnalysis } from "../src/analysis-plan.js";
import { expect, it } from "vitest";
import { localCandidates, routeKey } from "../src/local-routing.js";
const pair =
  '"/tmp/private.csv" her team için units toplamını ve ortalamasını hesapla. Ekip, toplam ve ortalama sütunlarını toplam adede göre büyükten küçüğe listele.';
const parent = "vunemi:large";
const worker = "vunemi:gemma-3-4b-it";
const key = (goal: string) => routeKey(goal, parent, worker);
it("isolates bounded paired aggregates from ordinary means without recording fields", () => {
  expect(key(pair)).toBe(JSON.stringify([parent, worker, "sum-avg", 1]));
  expect(
    key(
      pair.replace("toplam adede", "ortalama adede").replace("units", "size"),
    ),
  ).toBe(key(pair));
  expect(key('"/tmp/private.csv" her team için ortalama units hesapla.')).toBe(
    JSON.stringify([parent, worker, "mean", 1]),
  );
  expect(localCandidates(pair, [worker], parent)).toEqual([worker]);
  expect(
    localCandidates(pair + " İlk 3 satırı göster.", [worker], parent),
  ).toEqual([]);
});

const job = analysisRequest(pair)!;
const read = async () => "team,units\nA,3\nB,5\nA,3";
const proposal = {
  group: "team",
  measure: "units",
  sort: "sum",
  direction: "desc",
};
it("binds literal ordering words without a second inference", async () => {
  const ask = async () =>
    JSON.stringify({
      ...proposal,
      sort: "toplam",
      direction: "büyükten küçüğe",
    });
  const parent = async () => {
    throw Error("unexpected escalation");
  };
  const result = await runAnalysis(
    job,
    read,
    parent,
    4000,
    parent,
    [ask],
    true,
  );
  expect(result).toContain("| A | 6 | 3 |\n| B | 5 | 5 |");
});
it.each([
  { direction: "küçükten büyüğe" },
  { sort: "ortalama" },
  { sort: "toplam adede" },
  { extra: "field" },
])("escalates conflicting or imprecise literal bindings %j", async (change) => {
  let calls = 0;
  const ask = async () => {
    calls++;
    return JSON.stringify({ ...proposal, ...change });
  };
  const parent = async () => {
    throw Error("reached parent");
  };
  await expect(
    runAnalysis(job, read, parent, 4000, parent, [ask], true),
  ).rejects.toThrow("reached parent");
  expect(calls).toBe(1);
});
