import {expect,it,vi} from "vitest";
import {ToolRegistry,type AgentEvent} from "@vunemi/agent-core";
import {AgentSession} from "../../src/main/session.js";

it("runs 100 files without a provider, keeps bounded receipts and prepares the next ordinary turn",async()=>{
 const events:AgentEvent[]=[];
 const prepareModel=vi.fn(async()=>{});
 const chat=vi.fn(async()=>({text:"Hello!",toolCalls:[],usage:{promptTokens:50,completionTokens:3,ttftMs:1,tokensPerSec:2}}));
 const modelFactory=vi.fn(()=>({id:"vunemi:test",chat}));
 const parameters={type:"object" as const,properties:{path:{type:"string"},content:{type:"string"},checks:{type:"object",properties:{nonempty:{type:"boolean"}}}}};
 let saved="";
 const tools=new ToolRegistry()
 .register({name:"files_list",description:"list",actionClass:"read",parameters,run:async()=>"/tmp/in (newest first):\n"+Array.from({length:100},(_,i)=>i+".csv\t64 B\t2026-01-01").join("\n")})
 .register({name:"files_read",description:"read",actionClass:"read",parameters,run:async({path}:{path:string})=>path==="/tmp/out.csv"?saved:"sku,price,state\nA,0.1,yes\n"})
 .register({name:"files_write",description:"write",actionClass:"write-local",parameters,run:async({content}:{content:string},ctx)=>{ctx.produced?.({kind:"file",path:"/tmp/out.csv"});saved=content;return "Wrote /tmp/out.csv"}});
 const session=new AgentSession({tools,modelFactory,prepareModel,emit:e=>events.push(e),authorize:async()=>({kind:"allow"}),onUntrustedOutput:()=>{},grants:new Set()});
 const goal='"/tmp/in" klasöründeki 100 CSV dosyasını incele, yalnızca state=yes olan satırları sku alanına göre grupla. price için toplamları artan grup sırasıyla "/tmp/out.csv" dosyasına yaz ve doğrula.';
 const status=await session.start(goal,"vunemi:test");
 expect(status,JSON.stringify(events.at(-1))).toBe("done");
 expect(saved).toBe("sku,sum_price\nA,10\n");
 expect(modelFactory).not.toHaveBeenCalled();
 expect(prepareModel).not.toHaveBeenCalled();
 const batches=events.flatMap(e=>e.type==="task.progress"?[e.evidenceCallIds]:[]);
 expect(batches.every(b=>b.length<=30)).toBe(true);
 expect(new Set(batches.flat()).size).toBe(103);
 await session.start("Hello","vunemi:test");
 expect(prepareModel).toHaveBeenCalledOnce();
 expect(chat).toHaveBeenCalled();
});
