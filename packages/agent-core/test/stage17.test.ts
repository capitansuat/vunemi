import {expect,it} from "vitest";
import {tableAccumulator,tableJob,tablePaths,tableWidth} from "../src/table-route.js";

const source='"/tmp/in" klasöründeki 5 karma dosyasını incele.';
const filter="Sadece status=approved satırları seç.";
const group="item alanına göre grupla.";
const ranges="kg için minimum ve maksimum değerleri farklı olan grupları bul.";
const output='Sonucu artan grup sırasıyla "/tmp/report.csv" dosyasına kaydet ve doğrula.';
const goal=[source,group,filter,ranges,output].join(" ");

it("composes a plan in multiple orders without skipping clauses or increasing scope",()=>{
  const job=tableJob(goal)!;
  expect(job).toMatchObject({count:5,ext:"karma",sum:false,filter:"status",key:"item",value:"kg"});
  expect(tableJob([source,filter,group,ranges,output].join(" "))).toEqual(job);
  expect(tableJob(goal.replace("5 karma","5000 CSV"))?.count).toBe(5000);
  for(const bad of [goal.replace("5 karma","10001 CSV"),goal.replace(filter,group),goal+" Sonra sil.",goal.replace("/tmp/report","/tmp/in/report"),goal.replace("kaydet","kaydetme")])
    expect(tableJob(bad)).toBeNull();
  expect(tableWidth("karma",12,8*1024**3)).toBe(2);
});
it("merges complete mixed-format sources and checks worker coverage separately",()=>{
  const job=tableJob(goal)!;
  const list="/tmp/in (newest first):\n"+["csv","docx","pdf","txt","xlsx"].map(ext=>"source."+ext+"\t1 B\t2026-12-01").join("\n");
  const paths=tablePaths(job,list);
  const acc=tableAccumulator(job);
  paths.forEach((path,i)=>acc.add(path.endsWith("xlsx")?"Sheet: Sheet\nA1: item\nB1: kg\nC1: status\nA2: X\nB2: 5\nC2: approved":
    "item,kg,status\nX,"+(i+1)+",approved\n",path));
  const result=acc.finish();
  expect(result.content).toBe("item,min_kg,max_kg\nX,1,5\n");
  result.verify(result.content);
  expect(result.assessWorker("XY 40")).toEqual({expected:1,mentioned:0,hasSpread:false});
  expect(result.assessWorker("X: 4")).toEqual({expected:1,mentioned:1,hasSpread:true});
  expect(()=>tablePaths(job,list.replace("xlsx","exe"))).toThrow();
  expect(()=>tableAccumulator(job).add("text only","a.pdf")).toThrow();
});
