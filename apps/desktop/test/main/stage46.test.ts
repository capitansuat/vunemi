import { it, expect, vi } from "vitest";
import { ToolRegistry, tasksFromEvents, type AgentEvent } from "@vunemi/agent-core";
import { cases } from "../../../../research/stage46/cases.js";
import { AgentSession } from "../../src/main/session.js";

for (const row of cases) it("skips model preparation for standalone tables and restores normal chat in "+row.lang,async()=>{
 const events:AgentEvent[]=[];
 const prepareModel=vi.fn(async()=>{});
 const chat=vi.fn(async()=>({text:"normal",toolCalls:[],usage:{promptTokens:1,completionTokens:1,ttftMs:1,tokensPerSec:1}}));
 const modelFactory=vi.fn((id:string)=>({id,chat}));
 const session=new AgentSession({tools:new ToolRegistry(),modelFactory,prepareModel,emit:e=>events.push(e),
   authorize:()=>({kind:"deny",reason:"test"}),grants:new Set(),onUntrustedOutput:()=>{}});
 for(const [goal,answer] of [[row.chat,"- BK-09 | 23\n- AX-42 | 7"],[row.amount,"17.3"],[row.rank,'["C5","B1","D4"]']] as const) {
   expect(await session.start(goal,"vunemi:model")).toBe("done");
   const task=tasksFromEvents(events).at(-1)!;
   expect(task.summary).toBe(answer);
   expect(task.quality).toMatchObject({instructions:{contentCorrect:true,formatCorrect:true},satisfaction:{work:null,answer:null}});
 }
 expect(prepareModel).not.toHaveBeenCalled();
 expect(modelFactory).not.toHaveBeenCalled();
 expect(events.filter(e=>e.type==="message.delta")).toHaveLength(3);
 expect(await session.start(row.text,"vunemi:model")).toBe("done");
 expect(prepareModel).toHaveBeenCalled();
 expect(chat).toHaveBeenCalled();
});

it("retains normal preparation when a page supplies context",async()=>{
 const prepareModel=vi.fn(async()=>{});
 const chat=vi.fn(async()=>({text:"normal",toolCalls:[],usage:{promptTokens:1,completionTokens:1,ttftMs:1,tokensPerSec:1}}));
 const session=new AgentSession({tools:new ToolRegistry(),prepareModel,modelFactory:id=>({id,chat}),
   openPage:()=>({title:"Context",url:"https://example.org"}),emit:()=>{},
   authorize:()=>({kind:"deny",reason:"test"}),grants:new Set(),onUntrustedOutput:()=>{}});
 expect(await session.start(cases[0]!.amount,"vunemi:model")).toBe("done");
 expect(prepareModel).toHaveBeenCalled();
 expect(chat).toHaveBeenCalled();
});
