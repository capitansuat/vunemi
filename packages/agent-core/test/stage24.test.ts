import { expect, it, vi } from "vitest";
import { analysisRequest, runAnalysis } from "../src/analysis-plan.js";
import { compareMeasurements } from "../src/measurements.js";

it.each([
  ["Satışları /tmp/a.csv üzerinden hesapla.", "grid"],
  ['"/tmp/a b.xlsx" içindeki fiyatları listele.', "grid"],
  [
    "https://example.org/one ile https://example.org/two kaynaklarını karşılaştır.",
    "web",
  ],
  ['"/tmp/a.docx" metnini özetle.', "text"],
])("routes read-only natural questions %s", (q, mode) => {
  expect(analysisRequest(q)?.mode).toBe(mode);
});
it.each([
  '"/tmp/a.csv" satırlarını hesapla ve kaydet.',
  '"/tmp/a.csv" dosyasını incele ve gönder.',
  '"/tmp/a.csv" satırlarını sil.',
  '"/tmp/a.csv" ve "https://a.org/p" karşılaştır.',
  '"/tmp/a.csv" ve "/tmp/a.csv" karşılaştır.',
  '"/tmp/a.csv" dosyasını güncelle.',
  "https://a.org/path?key=something incele.",
  "https://a.org/b incele ve PDF oluştur.",
])("keeps other routes out %s", (q) => expect(analysisRequest(q)).toBeNull());

const select = async () => '{"ids":[1,2]}';
it("uses independent extracts and resolves decimal scales without floating point", async () => {
  const ask = vi.fn(select);
  const answer = await compareMeasurements(
    "Litre ve kg değerlerini karşılaştır",
    [
      "Tank A holds 1.2 million litres and weighs 80 kg.",
      "Tank B holds 1200 thousand liters and weighs 81 kg.",
    ],
    ask,
  );
  expect(ask).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(ask.mock.calls[0])).not.toContain("Tank B");
  expect(answer).toContain("litre cinsinden değerler eşleşiyor");
  expect(answer).toContain("kg cinsinden değerler farklı");
});
it("never extracts quantities from a generated answer", async () => {
  const answer = await compareMeasurements(
    "kg değerlerini karşılaştır",
    ["The load is 9 kg.", "The load is 10 kg."],
    async () => '{"ids":[999],"quantity":385}',
  );
  expect(answer).not.toContain("385");
  expect(answer).toContain("9 kg");
});
it.each(["-5 kg", "5 kg/day", "5 km", "1,200 kg", "up to 5 kg", "3–5 kg"])(
  "skips incompatible quantities %s",
  async (x) => {
    expect(
      await compareMeasurements("kg karşılaştır", [x, "10 kg"], select),
    ).toBeNull();
  },
);
it("never resolves competing observations by picking the first", async () => {
  await expect(
    compareMeasurements("kg karşılaştır", ["5 kg or 6 kg", "5 kg"], select),
  ).rejects.toThrow(/farklı/);
});
it("delegates the two reads independently without parent inference", async () => {
  const task = analysisRequest(
    '"/tmp/one.txt" ve "/tmp/two.txt" tüketimi kWh olarak karşılaştır.',
  )!;
  const parent = vi.fn(select);
  const worker = vi.fn(select);
  const answer = await runAnalysis(
    task,
    async () => "Annual household use was measured at 1300 kWh.",
    parent,
    5000,
    worker,
  );
  expect(worker).toHaveBeenCalledTimes(2);
  expect(parent).not.toHaveBeenCalled();
  expect(answer).toContain("1300 kWh");
});
it("infers a shared distance unit only when it is unambiguous", async () => {
  expect(
    await compareMeasurements(
      "Mesafeleri karşılaştır",
      ["Track A 10 km.", "Track B 20 km."],
      select,
    ),
  ).toContain("km cinsinden değerler farklı");
  expect(
    await compareMeasurements(
      "Mesafeleri karşılaştır",
      ["Track A 10 km.", "Track B 20 light-years."],
      select,
    ),
  ).toBeNull();
});

it("waits longer only on a loading registry tab and never repeats a navigation", async () => {
  const { planStudy } = await import("../src/research-planner.js");
  const { runPublicStudy } = await import("../src/public-study.js");
  const job = planStudy(
    'Crossref üzerinden solar energy konusunda 3 makale bul. Başlık, yıl ve atıf sayılarını karşılaştır. Grafikli Excel "/tmp/a.xlsx" ve kaynaklı Word raporu "/tmp/b.docx" olarak kaydet ve doğrula.',
  );
  if (job?.kind !== "papers") throw Error("Missing plan");
  vi.useFakeTimers();
  try {
    const calls: string[] = [];
    let url = "";
    const run = runPublicStudy(
      job,
      new Date(),
      async (name, args) => {
        calls.push(name);
        if (name === "page_goto") {
          url = String(args.url);
          return "the page may still be loading";
        }
        return "[tab 1] Loaded — " + url + "\n(no visible text)";
      },
      async () => {},
    );
    const checked = expect(run).rejects.toThrow(/remained empty/);
    await vi.advanceTimersByTimeAsync(3000);
    expect(calls).toEqual(["page_goto", "page_read", "page_read"]);
    await vi.advanceTimersByTimeAsync(2250);
    await checked;
    expect(calls).toEqual(["page_goto", "page_read", "page_read", "page_read"]);
  } finally {
    vi.useRealTimers();
  }
});
it("distinguishes publication nouns from publishing actions", () => {
  expect(
    analysisRequest('"/tmp/a.pdf" yayınlarının özetlerini incele.')?.mode,
  ).toBe("text");
  expect(analysisRequest('"/tmp/a.pdf" özetle ve yayınla.')).toBeNull();
});
it.each(["hedeften tutar değerini çıkar", "hedef eksi tutar hesapla"])(
  "rejects reversed operands for %s",
  async (phrase) => {
    const task = analysisRequest('"/tmp/a.csv" listesini incele ve ' + phrase)!;
    let calls = 0;
    const answer = await runAnalysis(
      task,
      async () => "hedef,tutar\n30,20",
      async () => {
        calls++;
        const [left, right] =
          calls === 1 ? ["tutar", "hedef"] : ["hedef", "tutar"];
        return JSON.stringify({
          steps: [{ op: "derive", math: "subtract", left, right, as: "net" }],
          columns: ["net"],
        });
      },
      4000,
    );
    expect(calls).toBe(2);
    expect(answer).toContain("| 10 |");
  },
);

it("explains the specific prose error on retry without accepting foreign predicates", async () => {
  const task = analysisRequest('"/tmp/brief.txt" içeriğini özetle.')!;
  const prompts: string[] = [];
  const answer = await runAnalysis(
    task,
    async () => "The report describes three methods for processing data.",
    async (instructions) => {
      prompts.push(instructions);
      if (prompts.length === 1)
        return JSON.stringify({
          questions: ["Hangi yöntemler incelendi?"],
          keywords: ["methods"],
        });
      return JSON.stringify({
        findings: [
          {
            id: "S1",
            passage: 1,
            summary:
              prompts.length === 2
                ? "Rapor describes yöntemleri."
                : "Rapor veri işleme yöntemlerini açıklıyor.",
          },
        ],
        conclusion: "Üç yöntem inceleniyor.",
      });
    },
    4000,
  );
  expect(prompts[2]).toContain("Translate English phrases");
  expect(answer).not.toContain("Rapor describes");
});
