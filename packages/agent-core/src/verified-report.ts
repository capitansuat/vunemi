export type Invoke = (
  tool: string,
  args: Record<string, unknown>,
) => Promise<string>;
export type Verify = (
  path: string,
  check: (raw: string) => void,
) => Promise<void>;
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

// Both outputs retain independent authorizations and verified-read receipts.
export async function saveReports(
  job: { sheet: string; doc: string },
  invoke: Invoke,
  verify: Verify,
  rows: (string | number)[][],
  sections: string[],
  title: string,
  columns: ["B"] | ["B", "C"],
  end: number,
) {
  const type = columns.length === 1 ? "column" : "line";
  if (end < 3 || end > rows.length) throw Error("Invalid series length");
  await invoke("sheet_make", {
    path: job.sheet,
    rows,
    chart: { range: "A1:" + columns.at(-1) + end, type, title },
  });
  await verify(job.sheet, (raw) => {
    const expected = rows.flatMap((row, i) =>
      row.map((v, j) => "ABCDEFGHI"[j]! + (i + 1) + ": " + v),
    );
    const [, ...cells] = raw.trim().split("\n");
    const chart = cells.pop()?.replace(/[$']/g, "") ?? "";
    if (
      cells.join("\n") !== expected.join("\n") ||
      chart !==
        "Chart: " +
          type +
          ' "' +
          title +
          '"' +
          columns
            .map(
              (k) =>
                "; series Sheet1!" +
                k +
                "1: values Sheet1!" +
                k +
                "2:" +
                k +
                end +
                ", categories Sheet1!A2:A" +
                end,
            )
            .join("")
    )
      throw Error("Workbook or chart verification failed");
  });
  await invoke("document_make", {
    path: job.doc,
    markdown: sections.join("\n\n"),
  });
  await verify(job.doc, (raw) => {
    if (
      clean(raw) !== clean(sections.map((t) => t.replace(/^#+ /, "")).join(" "))
    )
      throw Error("Report verification failed");
  });
}
