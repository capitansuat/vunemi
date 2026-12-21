// Parse independent clauses in any order. Require full coverage of the
// request so unknown instructions or negations never trigger a local write.
export type Pair = { sheet: string; doc: string };
type Study = Pair &
  (
    | { kind: "papers"; topic: string; count: number }
    | {
        kind: "indicator";
        codes: [string, string];
        from: number;
        to: number;
        metric: string;
      }
    | { kind: "energy"; dir: string; book: string; percent: number }
  );
const metrics = new Map([
  ["internet kullanım oranı", "IT.NET.USER.ZS"],
  ["nüfus", "SP.POP.TOTL"],
  ["kentleşme oranı", "SP.URB.TOTL.IN.ZS"],
]);
const safePath = (s: string) =>
  /^\/(?:[\p{L}\d_][\p{L}\d_. -]*\/)*[\p{L}\d_][\p{L}\d_. -]*$/u.test(s);

export function planStudy(goal: string): Study | null {
  if (goal.length > 4096) return null;
  const paths: string[] = [];
  const skeleton = goal.replace(
    /"([^"\n]+)"/g,
    (_, p: string) => "@" + (paths.push(p) - 1),
  );
  if (
    paths.length < 2 ||
    paths.length > 4 ||
    goal.includes("@") ||
    new Set(paths.map((p) => p.toLowerCase())).size !== paths.length ||
    !paths.every(safePath)
  )
    return null;
  const clauses = skeleton
    .trim()
    .replace(/[.!]$/, "")
    .split(/[.;!\n]+/)
    .map((t) =>
      t
        .trim()
        .replace(/\s+/g, " ")
        .replace(/^Lütfen,? /iu, ""),
    );
  const seen = new Set<string>();
  let sheet = "",
    doc = "",
    dir = "",
    book = "",
    percent = 0;
  let study: Extract<Study, { kind: "papers" | "indicator" }> | undefined;
  for (const clause of clauses) {
    let role = "";
    const save =
      /^(?:Grafikli Excel(?: dosyası)? @([0-3]) (?:ve|ile) kaynaklı (?:Word|yönetici) raporu @([0-3])|Grafiği @([0-3]) ve kaynaklı raporu @([0-3])) (?:olarak )?kaydet ve (?:geri okuyup )?doğrula$/iu.exec(
        clause,
      );
    const articles =
      /^(?:(?:Crossref üzerinden |Crossref'te )?(.{2,72}?) (?:konusunda|hakkında|üzerine) ([2-6]) (?:makale|akademik yayın|bilimsel makale) (?:bul|araştır|tara|listele))$/iu.exec(
        clause,
      );
    const metric =
      /^(?:Dünya Bankası(?: verileriyle| üzerinden) )?([A-Z]{3}) (?:ve|ile) ([A-Z]{3}) için (20\d\d|19\d\d)[–-](20\d\d|19\d\d) (.+?) (?:verilerini karşılaştır|değerlerini incele)$/u.exec(
        clause,
      );
    const files =
      /^@([0-3]) (?:klasöründeki|içindeki) son (?:12 ayın|12 aylık) (?:PDF )?faturaları(?:nı)? (?:ile )?@([0-3]) (?:tüketim kayıtlarını|tüketim kayıtlarıyla|dosyasını|verilerini) (?:karşılaştır|eşleştir)$/iu.exec(
        clause,
      );
    const cut =
      /^(?:Tüketim %([1-9]\d?) (?:azalırsa|düşerse) tasarrufu|%([1-9]\d?) tüketim düşüşünün etkisini) hesapla$/iu.exec(
        clause,
      );
    if (save) {
      role = "outputs";
      sheet = paths[Number(save[1] ?? save[3])] ?? "";
      doc = paths[Number(save[2] ?? save[4])] ?? "";
    } else if (articles && /^[\p{L}][\p{L} -]{1,71}$/u.test(articles[1]!)) {
      role = "study";
      study = {
        kind: "papers",
        topic: articles[1]!,
        count: Number(articles[2]),
        sheet,
        doc,
      };
    } else if (metric) {
      const id = metrics.get(metric[5]!.toLocaleLowerCase("tr"));
      if (
        !id ||
        metric[1] === metric[2] ||
        +metric[4]! <= +metric[3]! ||
        +metric[4]! - +metric[3]! > 9
      )
        return null;
      role = "study";
      study = {
        kind: "indicator",
        codes: [metric[1]!, metric[2]!],
        from: +metric[3]!,
        to: +metric[4]!,
        metric: id,
        sheet,
        doc,
      };
    } else if (
      /^(?:Yıl ve atıf sayılarını|Başlık, yıl ve atıf sayılarını|Yayın yıllarıyla atıf sayılarını) (?:karşılaştır|kıyasla)$/iu.test(
        clause,
      )
    )
      role = "compare";
    else if (
      /^(?:İngiltere['’]deki|Büyük Britanya|İngiltere) enerji (?:fiyatlarını|maliyetlerini) (?:güvenilir internet kaynaklarından|internetten|web üzerinden) (?:araştır|incele)$/iu.test(
        clause,
      )
    )
      role = "rates";
    else if (files) {
      role = "meters";
      dir = paths[+files[1]!] ?? "";
      book = paths[+files[2]!] ?? "";
    } else if (cut) {
      role = "savings";
      percent = Number(cut[1] ?? cut[2]);
    } else return null;
    if (seen.has(role)) return null;
    seen.add(role);
  }
  if (!/\.xlsx$/i.test(sheet) || !/\.docx$/i.test(doc)) return null;
  if (
    study &&
    paths.length === 2 &&
    seen.size === (study.kind === "papers" ? 3 : 2) &&
    (study.kind === "papers") === seen.has("compare")
  )
    return { ...study, sheet, doc };
  if (
    paths.length === 4 &&
    seen.size === 4 &&
    seen.has("rates") &&
    percent &&
    dir &&
    /\.xlsx$/i.test(book) &&
    new Set([dir, book, sheet, doc]).size === 4
  )
    return { kind: "energy", dir, book, percent, sheet, doc };
  return null;
}
