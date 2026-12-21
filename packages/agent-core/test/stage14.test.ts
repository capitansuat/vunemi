import {expect,it,vi} from "vitest";
import {ToolRegistry,runAgent,tasksFromEvents,type AgentEvent} from "../src/index.js";
import {tableJob,tableAccumulator} from "../src/table-route.js";
import {needsAnalysis} from "../src/subtask.js";
import {worthDelegating} from "../src/delegation.js";
const goal='"/tmp/in" dizinindeki 500 CSV dosyasını karşılaştır. Yalnız state=yes olan satırları sku sütununa göre grupla. price için toplamları artan grup sırasıyla "/tmp/out.csv" dosyasına yaz ve geri okuyup doğrula.';
it("bounds streaming input and refuses incomplete results",()=>{
 const job=tableJob(goal)!;
 expect(job.count).toBe(500);
 expect(tableJob(goal.replace("500","10001"))).toBeNull();
 const acc=tableAccumulator(job);
 acc.add("sku,state,price\nA,yes,1");
 expect(()=>acc.finish()).toThrow();
});
it("honors single-model choices and recent startup costs",()=>{
 expect(needsAnalysis("Compare reports without subagents")).toBe(false);
 expect(needsAnalysis("Raporları karşılaştır, alt ajan kullanma")).toBe(false);
 const stats={meanMs:500,count:2,reviews:0};
 expect(worthDelegating("Compare records",4,1200,stats,2000)).toBe(false);
 expect(worthDelegating("Delegate to subagents",4,1200,stats,2000)).toBe(true);
});
it.each(["ok","failed","reject"])("drains bounded batches and preserves approvals: %s",async mode=>{
 const events:AgentEvent[]=[];
 let live=0,peak=0,saved="",checkpoints=0;
 const count=mode==="ok"?500:20;
 const parameters={type:"object" as const,properties:{path:{type:"string"},content:{type:"string"},tableListing:{type:"boolean"},checks:{type:"object",properties:{nonempty:{type:"boolean"}}}}};
 const tools=new ToolRegistry()
 .register({name:"files_list",description:"list",actionClass:"read",parameters,run:async()=>"/tmp/in (newest first):\n"+Array.from({length:count},(_,i)=>i+".csv\t64 B\t2026-01-01").join("\n")})
 .register({name:"files_read",description:"read",actionClass:"read",parameters,run:async({path}:{path:string})=>{
   if(path==="/tmp/out.csv")return saved;
   peak=Math.max(peak,++live);
   await new Promise(r=>setTimeout(r,1));
   live--;
   if(mode==="failed" && path.endsWith("/1.csv"))throw Error("broken");
   return "sku,price,state\nA,0.1,yes\n";
 }})
 .register({name:"files_write",description:"write",actionClass:"write-local",parameters,run:async({content}:{content:string},ctx)=>{
   expect(live).toBe(0);
   ctx.produced?.({kind:"file",path:"/tmp/out.csv"});
   saved=content;return "Wrote /tmp/out.csv";
 }});
 const chat=vi.fn(async()=>{throw Error("no model")});
 const result=await runAgent({goal:goal.replace("500",String(count)),maxSteps:count+4,automaticOutputChecks:true,model:{id:"local",chat},tools,
   emit:e=>events.push(e),onCheckpoint:()=>checkpoints++,requestApproval:async()=>mode==="reject"?{kind:"reject"}:{kind:"approve"}});
 expect(result.status,result.detail).toBe(mode==="ok"?"done":mode==="reject"?"stopped":"failed");
 expect(chat).not.toHaveBeenCalled();
 expect(peak).toBe(7);
 expect(live).toBe(0);
 expect(checkpoints).toBeLessThan(15);
 expect(saved).toBe(mode==="ok"?"sku,sum_price\nA,50\n":"");
 if(mode==="ok"){
   expect(tasksFromEvents(events)[0]?.status).toBe("completed");
   expect(events.filter(e=>e.type==="tool.finished"&&e.ok)).toHaveLength(503);
 }
});
