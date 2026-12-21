import {it,expect,vi} from "vitest";
import {tableJob,tablePaths,summarizeTables} from "../src/table-route.js";
import {worthDelegating} from "../src/delegation.js";
import {runAgent,ToolRegistry,type AgentEvent} from "../src/index.js";
const goal='"/tmp/in" klasöründeki 1 CSV dosyasını analiz et. Sadece state=yes satırlarını sku alanına göre grupla. price için minimum ve maksimum değerleri farklı olan grupları artan grup sırasıyla "/tmp/out.csv" dosyasına kaydet ve doğrula.';
const job=tableJob(goal)!;
const listing="/tmp/in (newest first):\na.csv\t64 B\t2026-01-01";
const csv="sku,price,state\r\nA,9,yes\r\nA,-12,yes\r\nA,40,no\r\nB,0,yes\r\n";
it("declines ambiguous instructions and partial listings",()=>{
  for(const s of [goal+" Sil.", "Yapma "+goal,goal.replace("out.csv","in/out.csv"),goal.replace("state","sku")])expect(tableJob(s)).toBeNull();
  for(const s of [listing.replace("a.csv","../a.csv"),listing.replace("newest","partial"),listing+"\nb.csv\t42 B\t2026-01-01"])expect(()=>tablePaths(job,s)).toThrow();
});
it("sorts signed amounts and independently checks the saved bytes",()=>{
  const r=summarizeTables(job,[csv]);
  expect(r.content).toBe("sku,min_price,max_price\nA,-12,9\n");
  r.verify(r.content);
  expect(()=>r.verify(r.content+"B,0,0\n")).toThrow();
  for(const s of ["A,1.1234567,yes","=CMD,4,no","A,,yes","A,4,yes,more"])expect(()=>summarizeTables(job,[csv+s])).toThrow();
});
it("handles flat Excel data, rejects formulas and missing cells",()=>{
  const x="Sheet: Sales\nA1: sku\nB1: state\nC1: price\nA2: X\nB2: yes\nC2: 9007199254740993";
  const sum={...job,ext:"xlsx",sum:true};
  const r=summarizeTables(sum,[x]);
  expect(r.content).toBe("sku,sum_price\nX,9007199254740993\n");
  r.verify(r.content);
  for(const s of [x.replace("B2","D2"),x+"\nSheet: B",x.replace("C2: ","C2: formula=")])expect(()=>summarizeTables(sum,[s])).toThrow();
});
it("keeps explicit delegation and warm small jobs eligible",()=>{
  const stats={count:0,reviews:0,meanMs:0};
  expect(worthDelegating("Compare",3,800,stats,6000)).toBe(false);
  expect(worthDelegating("Compare",3,800,stats,0)).toBe(true);
  expect(worthDelegating("Delegate",3,800,stats,6000)).toBe(true);
});
it.each(["success","reject","tamper"])("uses actual tool receipts and approval for %s",async mode=>{
  const events:AgentEvent[]=[];
  let saved="";
  const chat=vi.fn(async()=>{throw Error("unexpected inference")});
  const parameters={type:"object" as const,properties:{path:{type:"string"},content:{type:"string"},checks:{type:"object",properties:{nonempty:{type:"boolean"}}}}};
  const tools=new ToolRegistry()
    .register({name:"files_list",description:"list",actionClass:"read",parameters,run:async()=>listing})
    .register({name:"files_read",description:"read",actionClass:"read",parameters,run:async({path}:{path:string})=>path===job.out?saved+(mode==="tamper"?"x":""):csv})
    .register({name:"files_write",description:"write",actionClass:"write-local",parameters,run:async({content}:{content:string},ctx)=>{ctx.produced?.({kind:"file",path:job.out});saved=content;return "Wrote /tmp/out.csv"}});
  const result=await runAgent({tools,goal,model:{id:"main",chat},automaticOutputChecks:true,emit:e=>events.push(e),requestApproval:async()=>mode==="reject"?{kind:"reject"}:{kind:"approve"}});
  expect(chat).not.toHaveBeenCalled();
  expect(result.status,result.detail).toBe(mode==="success"?"done":mode==="reject"?"stopped":"failed");
  expect(!!saved).toBe(mode!=="reject");
  expect(events.some(e=>e.type==="task.progress"&&e.status==="completed")).toBe(mode==="success");
});
