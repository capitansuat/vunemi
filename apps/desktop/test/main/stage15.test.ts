import {expect,it,vi} from "vitest";
import {ToolRegistry,tasksFromEvents,type AgentEvent} from "@vunemi/agent-core";
import {AgentSession} from "../../src/main/session.js";

it("rebuilds a stopped 1000-file job from current sources without duplicate writes",async()=>{
 const events:AgentEvent[]=[];
 const prepareModel=vi.fn(async()=>{});
 const chat=vi.fn(async()=>({text:"Hello!",toolCalls:[],usage:{promptTokens:50,completionTokens:3,ttftMs:1,tokensPerSec:2}}));
 const modelFactory=vi.fn(()=>({id:"vunemi:test",chat}));
 const parameters={type:"object" as const,properties:{tableListing:{type:"boolean"},path:{type:"string"},content:{type:"string"},checks:{type:"object",properties:{nonempty:{type:"boolean"}}}}};
 let saved="",reads=0,writes=0,stop=true;
 const tools=new ToolRegistry()
 .register({name:"files_list",description:"list",actionClass:"read",parameters,run:async()=>"/tmp/in (newest first):\n"+Array.from({length:1000},(_,i)=>i+".csv\t64 B\t2026-01-01").join("\n")})
 .register({name:"files_read",description:"read",actionClass:"read",parameters,run:async({path}:{path:string})=>{
    if(path==="/tmp/out.csv")return saved;
    if(++reads===101 && stop)session.stop();
    return "sku,price,state\nA,"+(stop?"0.1":"0.2")+",yes\n";
  }})
 .register({name:"files_write",description:"write",actionClass:"write-local",parameters,run:async({content}:{content:string},ctx)=>{ctx.produced?.({kind:"file",path:"/tmp/out.csv"});writes++;saved=content;return "Wrote /tmp/out.csv"}});
 const session=new AgentSession({tools,modelFactory,prepareModel,emit:e=>events.push(e),authorize:async()=>({kind:"allow"}),onUntrustedOutput:()=>{},grants:new Set()});
 const goal='"/tmp/in" klasöründeki 1000 CSV dosyasını incele, yalnızca state=yes olan satırları sku alanına göre grupla. price için toplamları artan grup sırasıyla "/tmp/out.csv" dosyasına yaz ve doğrula.';
 const first=await session.start(goal,"vunemi:test");
 expect(first,JSON.stringify(events.at(-1))).toBe("stopped");
 const previous=tasksFromEvents(events)[0]!;
 expect(writes).toBe(0);
 expect(reads).toBeLessThan(1000);
 stop=false;
 reads=0;
 const resumed=session.start("devam et","vunemi:test",[],{resumeTask:previous,askBeyondRead:true});
 await vi.waitFor(()=>expect(events.at(-1)?.type).toBe("approval.required"),{timeout:45000});
 const card=events.at(-1)!;
 if(card.type!=="approval.required" || card.tool!=="files_write" || !card.requestId)throw Error("Unexpected approval");
 expect(writes).toBe(0);
 expect(session.resolveApproval(card.callId,{kind:"approve"},{runId:card.runId,requestId:card.requestId})).toBe(true);
 const status=await resumed;
 expect(reads).toBe(1000);
 expect(writes).toBe(1);
 expect(status,JSON.stringify(events.at(-1))).toBe("done");
 expect(saved).toBe("sku,sum_price\nA,200\n");
 expect(modelFactory).not.toHaveBeenCalled();
 expect(prepareModel).not.toHaveBeenCalled();
 expect(tasksFromEvents(events)[0]!.status).toBe("completed");
},60000);
