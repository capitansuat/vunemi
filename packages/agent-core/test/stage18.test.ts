import {DelegationHistory} from "../src/delegation.js";
import {expect,it} from "vitest";
import {tableJob} from "../src/table-route.js";

const goal='"/tmp/in" klasöründeki 2500 CSV dosyasını incele, yalnızca status=approved olan satırları item alanına göre grupla. kg için minimum ve maksimum değerleri farklı olan grupları artan grup sırasıyla "/tmp/out.csv" dosyasına kaydet ve doğrula.';
const review=" Sonuçları otomatik olarak incele. En yüksek farkı olan grupları listele. Eşitlikte en düşük değeri daha düşük olana öncelik ver ve gerekçelendir.";

import {ToolRegistry,runAgent,type AgentEvent} from "../src/index.js";

it("allows 10k table files only within the bounded route",()=>{
 expect(tableJob(goal.replace("2500","10000"))?.count).toBe(10000);
 expect(tableJob(goal.replace("2500","10001"))).toBeNull();
});
it.each(["ok","error","incomplete","both","main","worker","repeat","compound","compoundExplicit"])("bounds worker retries without repeating writes: %s",async mode=>{
 const events:AgentEvent[]=[];
 const count=12;
 const prefix=mode.startsWith("compound")?"item-12-":"item";
 let saved="";
 const parameters={type:"object" as const,properties:{path:{type:"string"},content:{type:"string"},tableListing:{type:"boolean"},checks:{type:"object",properties:{nonempty:{type:"boolean"}}}}};
 const tools=new ToolRegistry()
 .register({name:"files_list",description:"list",actionClass:"read",parameters,run:async()=>"/tmp/in (newest first):\n"+Array.from({length:count},(_,i)=>i+".csv\t64 B\t2026-01-01").join("\n")})
 .register({name:"files_read",description:"read",actionClass:"read",parameters,run:async({path}:{path:string})=>{
   if(path==="/tmp/out.csv")return saved;
   const id=prefix+path.split("/").pop()!.split(".")[0];
   return "item,kg,status\n"+id+",1,approved\n"+id+",9,approved\n";
 }})
 .register({name:"files_write",description:"write",actionClass:"write-local",parameters,run:async({content}:{content:string},ctx)=>{

   ctx.produced?.({kind:"file",path:"/tmp/out.csv"});
   saved=content;return "Wrote /tmp/out.csv";
 }});
 const usage={promptTokens:null,completionTokens:null,ttftMs:null,tokensPerSec:null};
 const calls:string[]=[];
 const complete=Array.from({length:12},(_,i)=>prefix+i).join(" ")+" 8";
 const provider=(id:string)=>({id,chat:async()=>{
   calls.push(id);
   if((mode==="error" && id==="small") || (mode==="both" && id!=="parent"))throw Error("unavailable");
   return {usage,toolCalls:[],text:mode==="repeat" && id==="small"?complete+" item99":mode==="incomplete" && id==="small"?"item0":complete};
 }});
 const instruction=review.replace("otomatik olarak",mode==="main"?"tek modelle":["worker","compoundExplicit"].includes(mode)?"alt ajan kullanarak":"otomatik olarak");
 const delegationHistory=new DelegationHistory();
 const run=()=>runAgent({delegationHistory,goal:goal.replace("2500","12")+instruction,maxSteps:16,automaticOutputChecks:true,tools,
   model:provider("parent"),subagentModel:provider("small"),rangeFallbackModel:provider("backup"),
   emit:e=>events.push(e),requestApproval:async()=>({kind:"approve"})});
 const result=await run();
 expect(result.status,result.detail).toBe("done");
 expect(calls).toEqual(["main","compound"].includes(mode)?["parent"]:["worker","ok","compoundExplicit"].includes(mode)?["small","parent"]:["small","backup","parent"]);
 expect(events.filter(e=>e.type==="tool.proposed" && e.tool==="files_write")).toHaveLength(1);
 expect(events.filter(e=>e.type==="approval.required")).toHaveLength(1);
 if(mode==="repeat"){
   calls.length=0;
   expect((await run()).status).toBe("done");
   expect(calls).toEqual(["backup","parent"]);
 }
});
