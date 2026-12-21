import {expect,it} from "vitest";
import {tableJob,tableWidth} from "../src/table-route.js";

const goal='"/tmp/in" klasöründeki 2500 CSV dosyasını incele, yalnızca status=approved olan satırları item alanına göre grupla. kg için minimum ve maksimum değerleri farklı olan grupları artan grup sırasıyla "/tmp/out.csv" dosyasına kaydet ve doğrula.';
const review=" Sonuçları otomatik olarak incele. En yüksek farkı olan grupları listele. Eşitlikte en düşük değeri daha düşük olana öncelik ver ve gerekçelendir.";

it("keeps table execution bounded and refuses additional actions",()=>{
  expect(tableJob(goal)).toMatchObject({count:2500,strategy:"local"});
  expect(tableJob(goal.replace("2500","10001"))).toBeNull();
  expect(tableJob(goal+review+" Sonucu gönder.")).toBeNull();
  expect(tableJob(goal.replace("out.csv","in/out.csv"))).toBeNull();
});

it("respects explicit single model or delegation over automatic review",()=>{
  expect(tableJob(goal+review)?.strategy).toBe("auto");
  expect(tableJob(goal+review.replace("otomatik olarak","tek modelle"))?.strategy).toBe("main");
  expect(tableJob(goal+review.replace("otomatik olarak","alt ajan kullanarak"))?.strategy).toBe("worker");
});

it("reduces parallelism on small hosts and under memory pressure",()=>{
  const gib=1024**3;
  expect(tableWidth("csv",10,4*gib,4)).toBe(1);
  expect(tableWidth("csv",10,4*gib,2)).toBe(3);
  expect(tableWidth("csv",10,4*gib)).toBe(7);
  expect(tableWidth("csv",4,4*gib)).toBe(3);
  expect(tableWidth("csv",12,gib*.75)).toBe(3);
  expect(tableWidth("xlsx",12,4*gib)).toBe(2);
  expect(tableWidth("xlsx",12,gib*.25)).toBe(1);
});
