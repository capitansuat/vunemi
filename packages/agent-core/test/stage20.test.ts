import {it,expect} from "vitest";
import {DelegationHistory} from "../src/delegation.js";
import {researchPlan,publication,sheetTotals,makeReport} from "../src/source-report.js";
import {sourceResearch} from "../src/agent.js";
import {ToolRegistry} from "../src/tools.js";

const goal='"/tmp/one.pdf" ile "/tmp/two.docx" belgelerinde "Enerji" konusunu araştır. "/tmp/data.xlsx" dosyasındaki tüm sayfaların SUM toplamlarını doğrula. Kaynaklı raporu "/tmp/output.docx" olarak kaydet ve geri okuyup doğrula.';
const grid="Sheet: East\nA1: Month\nB1: kWh\nA2: Jan\nB2: 15\nA3: Feb\nB3: 22\nA4: Total\nB4: formula=SUM(B2:B3); cached=37";
const web="Vunemi tarayıcısında https://example.org/a ile https://example.org/b JSON kayıtlarını ayrı ayrı açarak araştır. İngilizce başlıklarıyla yayın ayı/yılı bilgilerini içeren iki kısa Türkçe maddede kapsam farkını kaynak bağlantılarıyla karşılaştır.";
it("bounds a report to the exact source set and an independent target",()=>{
 expect(researchPlan(goal)?.kind).toBe("report");
 for(const bad of [goal.replace("output","two"),goal.replace("one","../one"),goal+" Sil.",goal.replace("one.pdf","one.exe"),web+" Share.",web.replace("/b ","/a "),web.replace("https:","http:")])
   expect(researchPlan(bad)).toBeNull();
 const tools=new ToolRegistry();
 for(const name of ["page_goto","page_read"])tools.register({name,description:name,actionClass:"read",parameters:{type:"object",properties:{}},run:async()=>"ok"});
 const opts={tools,goal:web,automaticOutputChecks:true};
 expect(sourceResearch(opts)?.kind).toBe("web");
 for(const flag of [{unattended:true},{planEveryTask:true},{onlySources:["browser"]},{automaticOutputChecks:false},{openPage:{title:"existing",url:"https://example.org"}}])
   expect(sourceResearch({...opts,...flag})).toBeNull();
});
it("recomputes each sheet and refuses stale caches, holes and unrelated formula ranges",()=>{
 expect(sheetTotals(grid+"\n"+grid.replace("East","West")).map(o=>o.total)).toEqual(["37","37"]);
 for(const bad of [grid.replace("37","38"),grid.replace("B2:B3","B1:B3"),grid.replace("B3:","B5:"),grid+"\n"+grid,grid+"\nA5: Extra",grid.replace("15","=1+14")])
   expect(()=>sheetTotals(bad)).toThrow();
});
it("keeps only matching excerpts, rejects missing support, checks the entire readback",()=>{
 const job=researchPlan(goal);
 if(job?.kind!=="report")throw Error();
 const texts=["Giriş. Enerji azaldı.","Enerji hedefi yüzde 2."];
 const report=makeReport(job,texts,grid);
 const expected="Enerji araştırması one.pdf Enerji azaldı. two.docx Enerji hedefi yüzde 2. data.xlsx / East / B4 Toplam 37 kWh";
 report.verify(expected);
 expect(()=>report.verify(expected+" Extra")).toThrow();
 expect(()=>makeReport(job,["Başka konu.",texts[1]!],grid)).toThrow();
 expect(()=>makeReport(job,["=Enerji",texts[1]!],grid)).toThrow();
});
it("limits source context, preserving URL, title and publication date",()=>{
 const url="https://example.org/a";
 const text='[tab 1] Name — '+url+'\n{"title":"Analysis","pub_date":"May 2025","abstract":"Long evidence text"}\n[Read: main]';
 expect(publication(text,url,true,4)).toEqual({title:"Analysis",date:"May 2025",url,abstract:"Long"});
 expect(()=>publication(text,url+"/other",true,8)).toThrow();
 expect(publication("[tab 2] Topic | Site — "+url+"\nJanuary 2024\n## Abstract\nContent\n## Notes\nExtra",url,false,30).abstract).toBe("Content");
});
it("backs off one automatic range review after two misses per model pair",()=>{
 const history=new DelegationHistory();
 history.rangeResult("p","a",false);
 history.rangeResult("p","a",false);
 expect(history.allowRange("p","b")).toBe(true);
 expect(history.allowRange("p","a")).toBe(false);
 expect(history.allowRange("p","a")).toBe(true);
 history.rangeResult("p","a",false);
 history.rangeResult("p","a",true);
 expect(history.allowRange("p","a")).toBe(true);
});
