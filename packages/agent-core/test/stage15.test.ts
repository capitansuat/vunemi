import { expect, it } from "vitest";
import { summarizeTables, tableJob } from "../src/table-route.js";

const request = '"/tmp/in" klasöründeki 1 CSV dosyasını analiz et. Sadece status=approved satırlarını item alanına göre grupla. kg için minimum ve maksimum değerleri farklı olan grupları artan grup sırasıyla "/tmp/out.csv" dosyasına kaydet ve doğrula.';
const review = " Sonucu alt ajanla değerlendir. En büyük farkı paylaşan grupları belirt, eşitlikte minimumu düşük olana öncelik ver ve nedenini açıkla.";

it("limits delegated review to a complete explicit range request", () => {
  expect(tableJob(request)?.mixed).toBe(false);
  expect(tableJob(request + review)?.mixed).toBe(true);
  expect(tableJob(request + review + " Sonra sil.")).toBeNull();
  expect(tableJob(request.replace(/minimum.*grupları/, "toplamları") + review)).toBeNull();
});

it("orders equal decimal spreads by minimum and ignores filtered values", () => {
  const result = summarizeTables(tableJob(request + review)!, [
    "item,kg,status\nA,0.1,approved\nA,0.3,approved\nZ,-0.1,approved\nZ,0.1,approved\nA,10,rejected",
  ]);
  expect(result.priority()).toEqual({ids: ["Z", "A"], spread: "0.2"});
});
