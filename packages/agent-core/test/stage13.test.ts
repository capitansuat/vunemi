import {it,expect} from "vitest";
import {tableJob,summarizeTables} from "../src/table-route.js";
const goal='"/tmp/in" klasöründeki 100 CSV dosyasını incele, yalnızca state = yes olan satırları sku alanına göre grupla. price için grup toplamlarını grup adına göre artan sırada "/tmp/out.csv" dosyasına yaz ve doğrula.';
const job={...tableJob(goal)!,count:1};
it("extends only complete requests within the local file budget",()=>{
  expect(tableJob(goal)).toMatchObject({count:100,sum:true});
  for(const n of [501,1000]) expect(tableJob(goal.replace("100",String(n)))?.count).toBe(n);
  for(const g of [goal.replace("100","10001"),goal+" Sonra sil.",goal.replace("yaz","yazma")])expect(tableJob(g)).toBeNull();
});
it("uses exact amounts and ignores extra quoted fields",()=>{
  const r=summarizeTables(job,['sku,notes,price,state\nA,"a,b",0.10,yes\nA,"a""b",0.2,yes\nB,x,-0.000001,yes\nC,y,10.00,yes']);
  expect(r.content).toBe("sku,sum_price\nA,0.3\nB,-0.000001\nC,10\n");
  r.verify(r.content);
});
it("supports reordered Excel columns and decimal bounds",()=>{
  const r=summarizeTables({...job,ext:"xlsx",sum:false},['Sheet: List\nA1: state\nB1: price\nC1: desc\nD1: sku\nA2: yes\nB2: 20.001\nC2: one two\nD2: B\nA3: yes\nB3: -2.50\nC3: three\nD3: B']);
  expect(r.content).toBe("sku,min_price,max_price\nB,-2.5,20.001\n");
  r.verify(r.content);
});
it("rejects malformed rows, ambiguous columns and excessive precision",()=>{
  for(const s of ['sku,price,state,price\nA,1,yes,2','sku,price,state\nA,"1,yes','sku,price,state\nA,1.1234567,yes'])expect(()=>summarizeTables(job,[s])).toThrow();
});

it("rejects formulas even in unused sheet columns",()=>{
  expect(()=>summarizeTables({...job,ext:"xlsx"},["Sheet: List\nA1: sku\nB1: price\nC1: state\nD1: extra\nA2: A\nB2: 1\nC2: yes\nD2: formula=2+2; cached=4"])).toThrow();
});
