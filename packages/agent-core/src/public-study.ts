import type { planStudy } from "./research-planner.js";
import { saveReports, type Invoke, type Verify } from "./verified-report.js";
type Job = Exclude<
  NonNullable<ReturnType<typeof planStudy>>,
  { kind: "energy" }
>;

// Only these two registry endpoints are constructed. No returned link,
// title or other remote text can supply a navigation target.
async function readJson(invoke: Invoke, url: string) {
  const opened = await invoke("page_goto", { url, purpose: "research" });
  // Chromium can expose the JSON viewer before its body is painted.
  // Retry only an empty read, never a navigation, write or malformed record.
  const loading = opened.includes("the page may still be loading");
  for (const delay of [0, 250, loading ? 5000 : 2500]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    const raw = await invoke("page_read", {});
    const [header, ...body] = raw.split("\n");
    if (!header?.startsWith("[tab ") || !header.endsWith(" — " + url))
      throw Error("Unexpected registry page");
    const text = body
      .join("\n")
      .split("\n[Read:")[0]!
      .split("\n\n[Whole page text")[0]!
      .trim();
    if (!text || text === "(no visible text)") continue;
    try {
      return JSON.parse(text);
    } catch {
      throw Error("Invalid registry JSON");
    }
  }
  throw Error("Registry page remained empty");
}
type Paper = { doi: string; year: number; title: string; count: number };
export function papers(raw: unknown, topic: string, year: number): Paper[] {
  const data = raw as { status?: string; message?: { items?: unknown[] } };
  if (data?.status !== "ok" || !Array.isArray(data.message?.items))
    throw Error("Missing Crossref records");
  const records = new Map<string, Paper>();
  const terms = topic.toLowerCase().split(/[ -]+/).filter(Boolean);
  for (const item of data.message.items) {
    const row = item as {
      DOI?: string;
      title?: string[];
      published?: { "date-parts"?: number[][] };
      "is-referenced-by-count"?: number;
    };
    const title = row?.title?.[0],
      date = row?.published?.["date-parts"]?.[0]?.[0],
      doi = row?.DOI,
      count = row?.["is-referenced-by-count"];
    if (
      typeof title !== "string" ||
      !/^[\p{L}\d][\p{L}\d .,:’'()–—-]{1,200}$/u.test(title) ||
      title.trim() !== title ||
      typeof doi !== "string" ||
      !/^10\.\d{4,9}\/[a-z0-9.()-]{1,110}$/i.test(doi) ||
      doi.includes("..") ||
      typeof date !== "number" ||
      !Number.isSafeInteger(date) ||
      date < 1500 ||
      date > year ||
      typeof count !== "number" ||
      !Number.isSafeInteger(count) ||
      count < 0
    )
      continue;
    const tokens = new Set(title.toLowerCase().match(/[\p{L}\d]+/gu));
    if (!terms.every((t) => tokens.has(t))) continue;
    const key = doi.toLowerCase(),
      previous = records.get(key);
    if (
      previous &&
      (previous.title !== title ||
        previous.year !== date ||
        previous.count !== count)
    )
      throw Error("Conflicting DOI metadata");
    records.set(key, { doi, year: date, title, count });
  }
  return [...records.values()];
}
const fields = "&select=DOI,title,published,is-referenced-by-count";
const crossref = "https://api.crossref.org/works?";
async function literature(
  job: Extract<Job, { kind: "papers" }>,
  date: Date,
  invoke: Invoke,
  verify: Verify,
) {
  const search =
    crossref +
    "query.title=" +
    encodeURIComponent(job.topic) +
    "&filter=type:journal-article&rows=15" +
    fields;
  const read = async (url: string) =>
    papers(await readJson(invoke, url), job.topic, date.getUTCFullYear());
  const started = performance.now();
  const entries = (await read(search)).slice(0, job.count);
  if (entries.length !== job.count)
    throw Error("Insufficient relevant publications");
  const lookup =
    crossref +
    "filter=" +
    entries.map((p) => "doi:" + p.doi).join(",") +
    "&rows=" +
    job.count +
    fields;
  // Space the two public registry queries. A failed confirmation must
  // never trigger a file write or be replaced by the first response.
  const remaining = 1100 - (performance.now() - started);
  if (remaining > 0) await new Promise(resolve=>setTimeout(resolve,remaining));
  const checked = await read(lookup);
  for (const entry of entries) {
    const match = checked.find((p) => p.doi === entry.doi);
    if (
      !match ||
      match.title !== entry.title ||
      match.year !== entry.year ||
      match.count !== entry.count
    )
      throw Error("Publication evidence mismatch");
  }
  const high = Math.max(...entries.map((p) => p.count));
  const top = entries
    .flatMap((p, i) => (p.count === high ? ["Y" + (i + 1)] : []))
    .join(", ");
  const sections = [
    "# " + job.topic + " yayınları",
    "## Yönetici özeti",
    entries.length +
      " makalenin başlığı, yılı ve atıf sayısı DOI ile tekrar kontrol edildi. En yüksek atıf sayısı " +
      high +
      " (" +
      top +
      ").",
    "## Kapsam",
    "Crossref başlık aramasındaki ilk 15 sonuçtan tüm arama sözcüklerini içeren ve doğrulanabilen ilk " +
      job.count +
      " kayıt seçildi. Atıf sayıları değişebilir. Bu örneklem bir kalite sıralaması değildir.",
    "## Yayınlar ve kaynaklar",
    ...entries.flatMap((p, i) => [
      "Y" +
        (i + 1) +
        " (" +
        p.year +
        ") " +
        p.title +
        " — " +
        p.count +
        " atıf",
      "https://doi.org/" + p.doi,
    ]),
  ];
  const rows = [
    ["Kayıt", "Atıf", "Yıl", "Başlık", "DOI"],
    ...entries.map((p, i) => ["Y" + (i + 1), p.count, p.year, p.title, p.doi]),
  ];
  await saveReports(
    job,
    invoke,
    verify,
    rows,
    sections,
    "Crossref atıf sayıları",
    ["B"],
    rows.length,
  );
  return entries.length + " yayın doğrulandı. " + sections[2];
}

type Indicator = Extract<Job, { kind: "indicator" }>;
export function series(raw: unknown, job: Indicator) {
  if (!Array.isArray(raw) || raw[0]?.pages !== 1 || !Array.isArray(raw[1]))
    throw Error("Invalid indicator response");
  const data = new Map<string, number>();
  for (const row of raw[1]) {
    const key = row?.countryiso3code + "-" + row?.date;
    if (
      !job.codes.includes(row?.countryiso3code) ||
      row.indicator?.id !== job.metric ||
      !/^\d{4}$/.test(row.date) ||
      +row.date < job.from ||
      +row.date > job.to ||
      !Number.isFinite(row.value) ||
      row.value < 0 ||
      (job.metric !== "SP.POP.TOTL" && row.value > 100) ||
      data.has(key)
    )
      throw Error("Missing or conflicting indicator value");
    data.set(key, row.value);
  }
  const years = [];
  for (let y = job.from; y <= job.to; y++) {
    const values = job.codes.map((c) => data.get(c + "-" + y));
    if (values.some((v) => v === undefined))
      throw Error("Incomplete country series");
    years.push([y, values[0]!, values[1]!] as const);
  }
  return years;
}
async function indicators(job: Indicator, invoke: Invoke, verify: Verify) {
  const [a, b] = job.codes;
  const base =
    "https://api.worldbank.org/v2/country/" +
    a +
    ";" +
    b +
    "/indicator/" +
    job.metric +
    "?format=json&date=";
  const years = series(
    await readJson(invoke, base + job.from + ":" + job.to),
    job,
  );
  const last = years.at(-1)!;
  const confirm = series(await readJson(invoke, base + job.to), {
    ...job,
    from: job.to,
  });
  if (last.join() !== confirm[0]?.join()) throw Error("Inconsistent last year");
  const title =
    job.metric === "IT.NET.USER.ZS"
      ? "İnternet kullanımı (%)"
      : job.metric === "SP.POP.TOTL"
        ? "Nüfus"
        : "Kentleşme (%)";
  const round = (n: number) => Number(n.toFixed(2));
  const rows = [
    ["Yıl", a, b],
    ...years.map(([y, x, z]) => ["Yıl " + y, round(x), round(z)]),
  ];
  const unit = job.metric === "SP.POP.TOTL" ? " kişi" : " yüzde puan";
  const sections = [
    "# " + title,
    "## Yönetici özeti",
    last[0] +
      " için " +
      a +
      " " +
      round(last[1]) +
      ", " +
      b +
      " " +
      round(last[2]) +
      ". Mutlak fark " +
      round(Math.abs(last[1] - last[2])) +
      unit +
      ".",
    "## Dönem içindeki değişim",
    ...job.codes.map(
      (c, i) =>
        c +
        " için " +
        job.from +
        " ile " +
        job.to +
        " arasındaki değişim " +
        round(last[i + 1]! - years[0]![i + 1]!) +
        unit +
        ".",
    ),
    "## Yöntem ve kaynak",
    "Son yıl ayrı sorguyla doğrulandı. Farklar yuvarlamadan önce hesaplandı. Yıllık değerler Excel dosyasında yer alıyor.",
    "https://data.worldbank.org/indicator/" + job.metric,
  ];
  await saveReports(
    job,
    invoke,
    verify,
    rows,
    sections,
    title,
    ["B", "C"],
    rows.length,
  );
  return years.length + " yıllık seri doğrulandı. " + sections[2];
}
export async function runPublicStudy(
  job: Job,
  date: Date,
  invoke: Invoke,
  verify: Verify,
) {
  const summary = await (job.kind === "papers"
    ? literature(job, date, invoke, verify)
    : indicators(job, invoke, verify));
  return summary + " Grafik ve rapor doğrulandı. " + job.sheet + " " + job.doc;
}
