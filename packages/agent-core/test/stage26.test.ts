import { expect, it } from "vitest";
import { analysisRequest, runAnalysis } from "../src/analysis-plan.js";
import { localCandidates } from "../src/local-routing.js";

const request =
  '"/tmp/sample.csv" dosyasında total eksi lost hesabıyla kalan adedi bul. En yüksek üç grubun group ve kalan adedini azalan sırada göster.';
it("uses the read-only parent plan for an explicit ranked difference", async () => {
  const task = analysisRequest(request)!;
  expect(task.mode).toBe("grid");
  expect(localCandidates(request, ["vunemi:gemma-3-4b-it"])).toEqual([]);
  const result = await runAnalysis(
    task,
    async (tool) => {
      expect(tool).toBe("files_read");
      return "group,total,lost\nA,7,2\nB,15,7\nC,13,2\nD,16,14";
    },
    async () =>
      JSON.stringify({
        steps: [
          {
            op: "derive",
            left: "total",
            right: "lost",
            math: "subtract",
            as: "net",
          },
          { op: "sort", field: "net", direction: "desc" },
          { op: "limit", n: 3 },
        ],
        columns: ["group", "net"],
      }),
    4000,
    undefined,
    [],
    true,
  );
  expect(result).toContain("| C | 11 |\n| B | 8 |\n| A | 5 |");
});
it("keeps writes and unrelated requests out of the ranked difference route", () => {
  expect(analysisRequest(request + " Sonucu kaydet.")).toBeNull();
  expect(analysisRequest(request.replace(".csv", ".txt"))).toBeNull();
  expect(analysisRequest(request.replace("eksi", "ve"))).toBeNull();
  expect(
    analysisRequest(request.replace("azalan sırada göster", "açıkla")),
  ).toBeNull();
});
