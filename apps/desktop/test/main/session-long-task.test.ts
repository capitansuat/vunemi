import {expect,it,vi} from "vitest";
import {ToolRegistry,tasksFromEvents,type AgentEvent,type ChatModel} from "@vunemi/agent-core";
import {AgentSession} from "../../src/main/session.js";

it.each([undefined, "local", "vunemi:small"])("keeps one session owner and routes delegation to %s",async childSpec=>{
 const events:AgentEvent[]=[];
 const settled=vi.fn(async()=>{});
 const saved=vi.fn(async()=>{});
 const tools=new ToolRegistry().register({name:"lookup",description:"read",actionClass:"read",parameters:{type:"object",properties:{page:{type:"number"}}},run:async({page}:{page:number})=>"source-"+page});
 let turn=0;
 const model:ChatModel={id:"local",contextWindow:async()=>65536,chat:async req=>{
   const usage={promptTokens:5000,completionTokens:12,ttftMs:1,tokensPerSec:1};
   if (!req.tools.length) return {usage,text:"Compared sources",toolCalls:[]};
   const n=++turn;
   if (n<=30) return {usage,text:"",toolCalls:[{id:"r"+n,name:"lookup",argumentsText:JSON.stringify({page:n})}]};
   if (n===31 && req.tools.some(t=>t.name==="task_delegate")) return {usage,text:"",toolCalls:[{id:"child",name:"task_delegate",argumentsText:JSON.stringify({id:"compare",role:"analyze",question:"Compare these two",sources:["r29","r30"]})}]};
   return {usage,text:"Report ready",toolCalls:[]};
 }};
 const child=vi.fn<ChatModel["chat"]>(async req=>{
   expect(req.tools).toEqual([]);
   return {usage:{promptTokens:100,completionTokens:10,ttftMs:1,tokensPerSec:1},text:"Small model analysis",toolCalls:[]};
 });
 const factory=vi.fn((id:string)=>({id,chat:child}));
 const session=new AgentSession({subagentSpec:()=>childSpec,subagentFactory:factory,modelFactory:()=>model,tools,emit:e=>events.push(e),
   onCheckpoint:()=>{},saveSegment:saved,onRunSettled:settled,authorize:async()=>({kind:"allow"}),
   onUntrustedOutput:()=>{},grants:new Set()});
 const status=await session.start("Compare the data","local");
 expect(status).toBe("done");
 expect(saved).toHaveBeenCalledOnce();
 expect(settled).toHaveBeenCalledOnce();
 expect(tasksFromEvents(events)[0]?.operations.at(-1)?.subtask?.summary).toBe(childSpec==="vunemi:small"?"Small model analysis":"Compared sources");
 expect(factory).toHaveBeenCalledTimes(childSpec==="vunemi:small"?1:0);
 expect(child).toHaveBeenCalledTimes(childSpec==="vunemi:small"?1:0);
 expect(events.filter(e=>e.type==="run.finished")).toHaveLength(1);
});
