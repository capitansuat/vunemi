import { saveReports } from "./verified-report.js";
// UK domestic Direct Debit comparison. Only the user's prompt binds file paths.
// Web text may supply rates, never tools, output paths or arbitrary navigation.
export function energyPlan(goal: string) {
  const m =
    /^İngiltere['’]deki enerji maliyetlerini güvenilir internet kaynaklarından araştır\. "([^"]+)" klasöründeki son 12 aylık PDF faturalarını "([^"]+\.xlsx)" tüketim kayıtlarıyla karşılaştır\. Tüketim %([1-9]\d?) azalırsa tasarrufu hesapla\. Grafikli Excel dosyasını "([^"]+\.xlsx)" ve kaynaklı yönetici raporunu "([^"]+\.docx)" olarak kaydet ve doğrula\.$/u.exec(
      goal.trim(),
    );
  if (!m) return null;
  const dir = m[1]!,
    book = m[2]!,
    percent = Number(m[3]),
    sheet = m[4]!,
    doc = m[5]!;
  const paths = [dir, book, sheet, doc];
  if (
    paths.some(
      (p) =>
        !/^\/(?:[\p{L}\d_][\p{L}\d_. -]*\/)*[\p{L}\d_][\p{L}\d_. -]*$/u.test(p),
    ) ||
    new Set(paths.map((p) => p.toLowerCase())).size !== 4
  )
    return null;
  return { kind: "energy" as const, dir, book, percent, sheet, doc };
}

const months =
  "January February March April May June July August September October November December".split(
    " ",
  );
export function period(date: Date) {
  const y = date.getUTCFullYear(),
    q = Math.floor(date.getUTCMonth() / 3) * 3;
  const start = "1 " + months[q],
    end =
      new Date(Date.UTC(y, q + 3, 0)).getUTCDate() +
      " " +
      months[q + 2] +
      " " +
      y;
  const label = start + " to " + end;
  return {
    label,
    start,
    end,
    official:
      "https://www.ofgem.gov.uk/news/changes-energy-price-cap-between-" +
      label.replace(" to ", " and ").toLowerCase().replaceAll(" ", "-"),
  };
}
const secondary = "https://www.uswitch.com/gas-electricity/guides/price-cap/";
const ratesTable =
  "https://www.ofgem.gov.uk/your-energy-supply/your-energy-bill/energy-price-cap-unit-rates-and-standing-charges";
const clean = (s: string) => s.replace(/\s+/g, " ").trim();
type Period = ReturnType<typeof period>;
export function prices(
  body: string,
  p: Period,
  source: "release" | "guide" | "table",
) {
  const s = clean(body.replace(/[*#_]/g, ""));
  if (!s.includes(p.end) || !/direct debit/i.test(s)) return null;
  if (source === "release" && !s.includes(p.label)) return null;
  if (
    source === "guide" &&
    !s.toLowerCase().includes("until " + p.end.toLowerCase())
  )
    return null;
  const pair =
    source === "release"
      ? /(?:average|on average) (\d{1,3}\.\d{2}) pence per kilowatt hour \(kWh\)\. The daily standing charge is (\d{1,3}\.\d{2}) pence per day/gi
      : /(\d{1,3}\.\d{2}) *(?:p|pence) per kWh[, ]+ *(\d{1,3}\.\d{2}) *(?:p|pence) (?:daily )?standing charge/gi;
  let section = s;
  if (source === "table") {
    section = s.slice(
      s.indexOf(
        "Average electricity and gas unit prices and standing charges by Direct Debit",
      ),
    );
    if (
      !section.slice(0, 240).includes(p.label) ||
      !section.includes("standing charge " + p.label) ||
      section.indexOf(p.label) !==
        section.search(/1 (January|April|July|October) to /)
    )
      return null;
  }
  const result: number[] = [];
  for (const fuel of ["Electricity", "Gas"]) {
    const label =
      source === "release"
        ? fuel + " rates"
        : source === "guide"
          ? fuel + " costs"
          : fuel + " |";
    const i = section.indexOf(label);
    if (i < 0) return null;
    const line =
      section
        .slice(i + label.length)
        .trim()
        .replace(/^\|\s*/, "")
        .split(/\||\b(?:Gas|Electricity) rates\b/)[0] ?? "";
    const matches = [
      ...line
        .slice(0, source === "release" ? 350 : 180)
        .split(/\(from /i)[0]!
        .matchAll(pair),
    ];
    if (matches.length !== 1) return null;
    result.push(...matches[0]!.slice(1).map((v) => Number(v.replace(".", ""))));
  }
  return result;
}

export function usage(raw: string, date: Date) {
  const text = raw.trim().split(/^Sheet: /m);
  if (text.shift() !== "" || !text.length)
    throw Error("Missing consumption sheet");
  const records = new Map<string, number[]>();
  for (const sheet of text) {
    const [, a, b, c, ...rows] = sheet.trim().split("\n");
    if (a !== "A1: Month" || b !== "B1: Electricity kWh" || c !== "C1: Gas kWh")
      throw Error("Unexpected consumption units");
    const cols = [[], []] as number[][];
    let i = 2;
    while (
      rows[0]?.startsWith("A" + i + ": ") &&
      /^\d{4}-\d\d$/.test(rows[0].split(": ")[1] ?? "")
    ) {
      const key = rows.shift()!.slice(("A" + i + ": ").length);
      if (records.has(key)) throw Error("Duplicate month");
      records.set(
        key,
        cols.map((col, j) => {
          const v = new RegExp("^" + "BC"[j] + i + ": ([0-9]{1,6})$").exec(
            rows.shift() ?? "",
          );
          if (!v) throw Error("Missing kWh");
          col.push(Number(v[1]));
          return Number(v[1]);
        }),
      );
      i++;
    }
    const last = i - 1;
    if (!cols[0]!.length || rows[0] !== "A" + i + ": SUM")
      throw Error("Missing consumption total");
    while (rows.length) {
      const op = rows.shift()?.match(/^A(\d+): ([A-Z]+)$/);
      if (!op || Number(op[1]) !== i) throw Error("Missing formula label");
      const fn = op[2];
      if (!fn || !["SUM", "MIN", "MAX", "AVERAGE"].includes(fn))
        throw Error("Unsupported calculation");
      cols.forEach((col, j) => {
        const k = "BC"[j],
          sum = col.reduce((a, b) => a + b);
        const expected =
          fn === "MIN"
            ? Math.min(...col)
            : fn === "MAX"
              ? Math.max(...col)
              : fn === "AVERAGE"
                ? sum / col.length
                : sum;
        const prefix =
          k! + i + ": formula=" + fn + "(" + k + "2:" + k + last + "); cached=";
        const row = rows.shift() ?? "";
        if (
          !row.startsWith(prefix) ||
          !row.slice(prefix.length).trim() ||
          !(Math.abs(Number(row.slice(prefix.length)) - expected) < 1e-8)
        )
          throw Error("Formula or cache mismatch");
      });
      i++;
    }
  }
  const keys = Array.from({ length: 12 }, (_, i) =>
    new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 12 + i, 1))
      .toISOString()
      .slice(0, 7),
  );
  if (records.size !== 12 || keys.some((k) => !records.has(k)))
    throw Error("Expected twelve complete calendar months");
  return keys.map((k) => ({
    month: k,
    e: records.get(k)![0]!,
    g: records.get(k)![1]!,
  }));
}

export function bill(text: string) {
  // Reduce equivalent statement layouts before enforcing exactly one
  // reading per fuel, month and amount. Unknown units remain unsupported.
  const s = clean(text)
    .replace(
      /\bStatement (?:month|for)[: ]+(0[1-9]|1[0-2])\/(\d{4})\b/gi,
      "Billing month: $2-$1",
    )
    .replace(
      /\bStatement (?:month|for)[: ]+([A-Za-z]+) (\d{4})\b/gi,
      (all, name: string, year: string) => {
        const index = months.findIndex(
          (m) => m.toLowerCase() === name.toLowerCase(),
        );
        return index < 0
          ? all
          : "Billing month: " + year + "-" + String(index + 1).padStart(2, "0");
      },
    )
    .replace(
      /\b(Electricity|Gas)\s*\(kWh\)\s*[:|]?\s*([0-9]{1,3}(?:,[0-9]{3})?|[0-9]{4,6})(?![\d.,])/gi,
      (_, fuel: string, n: string) => fuel + ": " + n.replace(",", "") + " kWh",
    )
    .replace(/\bTotal paid[: ]+(\d+\.\d{2}) GBP\b/gi, "Amount paid: GBP $1")
    .replace(
      /\b(?:Balance paid|Payment received)[: ]+£\s*/gi,
      "Amount paid: £",
    );
  const take = (re: RegExp) => {
    const hits = [...s.matchAll(re)];
    if (hits.length !== 1 || s.includes("[… the first"))
      throw Error("Incomplete or ambiguous bill " + re.source);
    return hits[0]![1]!;
  };
  const fuel = (f: string) => {
    const normalized = s.replace(
      new RegExp("(\\b[0-9]{1,6}) kWh of " + f + "\\b", "gi"),
      f + ": $1 kWh",
    );
    const hits = [
      ...normalized.matchAll(
        new RegExp(
          "\\b" + f + "(?: consumption| usage)?(?: was|:)? ([0-9]{1,6}) kWh\\b",
          "gi",
        ),
      ),
    ];
    if (hits.length !== 1) throw Error("Ambiguous meter reading " + f);
    return Number(hits[0]![1]);
  };
  return {
    month: take(
      /(?:billing (?:period|month)|invoice for)[: ]+([0-9]{4}-[0-9]{2})\b/gi,
    ),
    e: fuel("electricity"),
    g: fuel("gas"),
    paid: Number(
      take(
        /(?:amount (?:paid|due)|bill total|total charges)[: ]+(?:GBP |£)(\d{1,6}\.\d{2})\b/gi,
      ).replace(".", ""),
    ),
  };
}

type Invoke = (name: string, args: Record<string, unknown>) => Promise<string>;
async function researchRates(invoke: Invoke, p: Period) {
  await invoke("page_search", {
    query:
      "Ofgem energy price cap " +
      p.label +
      " electricity gas unit rates direct debit UK",
  });
  const results = await invoke("page_read", {});
  const found = results
    .match(/https:\/\/www\.ofgem\.gov\.uk\/news\/[a-z0-9-]+/g)
    ?.find(
      (url) =>
        url.includes("energy-price-cap") &&
        url.endsWith(p.official.split("between-")[1]!),
    );
  const sources: { url: string; rates: number[] }[] = [];
  for (const [url, source] of [
    [found ?? p.official, "release"],
    [secondary, "guide"],
    [ratesTable, "table"],
  ] as const) {
    await invoke("page_goto", { url, purpose: "research" });
    const raw = await invoke("page_read", {});
    if (!raw.split("\n")[0]?.endsWith(" — " + url)) continue;
    const [main, full] = raw.split("[Whole page text, for output_search:]");
    const rates = prices(main!, p, source) ?? prices(full ?? "", p, source);
    if (!rates) continue;
    if (sources.length && rates.join() !== sources[0]!.rates.join())
      throw Error("Conflicting UK price evidence");
    sources.push({ url, rates });
    if (sources.length === 2) break;
  }
  if (sources.length !== 2)
    throw Error("Two matching UK tariff references required");
  return sources;
}

const gbp = (pence: number) => (pence / 100).toFixed(2) + " GBP";
export async function runEnergy(
  job: NonNullable<ReturnType<typeof energyPlan>>,
  date: Date,
  invoke: Invoke,
  verify: (path: string, check: (raw: string) => void) => Promise<void>,
) {
  const read = (path: string) =>
    invoke("files_read", { path, checks: { nonempty: true } });
  const records = usage(await read(job.book), date);
  let synthetic = false;
  const [head, ...entries] = (await invoke("files_list", { path: job.dir }))
    .trim()
    .split("\n");
  const names = entries
    .map((l) => l.split("\t")[0]!)
    .filter((n) => /\.pdf$/i.test(n))
    .sort();
  if (
    !head?.includes("(newest first)") ||
    names.length !== 12 ||
    names.some((n) => !/^[-\w ]+\.pdf$/i.test(n))
  )
    throw Error("Expected twelve invoice PDFs");
  const bills = new Map<string, ReturnType<typeof bill> & { name: string }>();
  for (const name of names) {
    const raw = await read(job.dir + "/" + name);
    synthetic ||= /Synthetic invoice/i.test(raw);
    const row = bill(raw);
    bills.set(row.month, { ...row, name });
  }
  for (const r of records) {
    const b = bills.get(r.month);
    if (!b || b.e !== r.e || b.g !== r.g)
      throw Error("Bill and meter mismatch " + r.month);
  }
  const p = period(date),
    sources = await researchRates(invoke, p);
  const [eu, ed, gu, gd] = sources[0]!.rates as [
    number,
    number,
    number,
    number,
  ];
  let cost = 0,
    benchmark = 0,
    power = 0,
    gas = 0;
  const rows: (string | number)[][] = [
    [
      "Ay",
      "Fatura GBP",
      "Referans GBP",
      "Elektrik kWh",
      "Gaz kWh",
      "Gün",
      "PDF",
      "Fark GBP",
      "%" + job.percent + " tasarruf GBP",
    ],
  ];
  for (const r of records) {
    const b = bills.get(r.month)!;
    const days = new Date(
      Date.UTC(+r.month.slice(0, 4), +r.month.slice(5), 0),
    ).getUTCDate();
    const ref = Math.round((r.e * eu + r.g * gu + days * (ed + gd)) / 100);
    cost += b.paid;
    benchmark += ref;
    power += r.e * eu;
    gas += r.g * gu;
    rows.push([
      r.month,
      b.paid / 100,
      ref / 100,
      r.e,
      r.g,
      days,
      b.name,
      (b.paid - ref) / 100,
      Math.round(((r.e * eu + r.g * gu) * job.percent) / 10000) / 100,
    ]);
  }
  const saving = Math.round(((power + gas) * job.percent) / 10000);
  const total = (key: "e" | "g") => records.reduce((sum, r) => sum + r[key], 0);
  rows.push([
    "Toplam",
    cost / 100,
    benchmark / 100,
    total("e"),
    total("g"),
    rows.slice(1).reduce((sum, r) => sum + Number(r[5]), 0),
    synthetic ? "Sentetik" : "Faturalar",
    (cost - benchmark) / 100,
    saving / 100,
  ]);
  const title = "Aylık maliyet (GBP)";
  const sections = [
    "# Enerji maliyetleri" + (synthetic ? " (sentetik faturalar)" : ""),
    "## Yönetici özeti",
    records[0]!.month +
      " ile " +
      records[11]!.month +
      " arasında faturalar " +
      gbp(cost) +
      ". Aynı tüketimin referans maliyeti " +
      gbp(benchmark) +
      ". Fatura eksi referans farkı " +
      gbp(cost - benchmark) +
      ".",
    "Tüketim toplamı " +
      total("e") +
      " kWh elektrik ve " +
      total("g") +
      " kWh gaz. Aylık dağılım ve kaynak dosyalar " +
      job.sheet.split("/").at(-1) +
      " içinde.",
    "## Tasarruf senaryosu",
    "Her iki yakıtta %" +
      job.percent +
      " daha az tüketim, sabit günlük ücretler değişmeden referansa göre " +
      gbp(saving) +
      " tasarruf sağlar. Önce " +
      (power >= gas ? "elektrik" : "gaz") +
      " tüketimini inceleyin. Bu kalemin değişken maliyeti daha yüksek.",
    "Elektrik payı " +
      gbp(Math.round((power * job.percent) / 10000)) +
      ", gaz payı " +
      gbp(Math.round((gas * job.percent) / 10000)) +
      ". Toplam tasarruf yuvarlanmamış değerlerden hesaplandı.",
    "## Yöntem ve sınırlar",
    "12 PDF ile " +
      job.book.split("/").at(-1) +
      " aylık kWh kayıtları eşleşti. Aylık tutarlar en yakın peniye yuvarlandı. Dönem fiyatı tüm aylara sabit uygulandı. Bu bir tarife teklifi veya gerçekleşmiş tasarruf değildir.",
    p.label +
      " dönemi, İngiltere, İskoçya ve Galler için Direct Debit ortalaması. Bölgesel ücretler değişebilir.",
    "Elektrik " +
      eu / 100 +
      " p/kWh ve " +
      ed / 100 +
      " p/gün. Gaz " +
      gu / 100 +
      " p/kWh ve " +
      gd / 100 +
      " p/gün.",
    "## Kaynaklar",
    "Erişim " +
      date.toISOString().slice(0, 10) +
      ". " +
      (sources.some((s) => s.url === secondary)
        ? "Ofgem ve Uswitch değerleri uyuşuyor."
        : "İki Ofgem sayfası uyuşuyor. Bağımsız yayıncı doğrulaması yok."),
    ...sources.map((s) => s.url),
  ];
  await saveReports(job, invoke, verify, rows, sections, title, ["B", "C"], 13);
  return (
    "12 fatura doğrulandı. Toplam " +
    gbp(cost) +
    ", referans " +
    gbp(benchmark) +
    ", olası tasarruf " +
    gbp(saving) +
    ". Grafik ve rapor doğrulandı. " +
    job.sheet +
    " " +
    job.doc
  );
}
