import {it,expect,vi} from "vitest";
import {runAgent} from "../src/agent.js";
import type {ChatModel} from "../src/provider.js";
import type {AgentEvent} from "../src/events.js";
import {ToolRegistry} from "../src/tools.js";
import {taskProgressTool} from "../src/tasks.js";
import {Subtasks} from "../src/subtask.js";

const usage={promptTokens:100,completionTokens:5,ttftMs:1,tokensPerSec:5};
const call=(id:string,name:string,args:unknown)=>({id,name,argumentsText:JSON.stringify(args)});
const analysis={id:"first",role:"analyze",sources:["r1","r2"],question:"List identifiers in source order"};
it.each(["allow","low","unavailable","invalid","misordered"])("schedules independent actions safely with %s",async mode=>{
 let n=0,busy=false;
 let release!:()=>void;
 const started=new Promise<void>(r=>release=r);
 const events:AgentEvent[]=[];
 const concurrent:boolean[]=[];
 const canOverlap=vi.fn(async()=>{if(mode==="unavailable")throw Error("No metrics");return mode!=="low";});
 const child:ChatModel={id:"child",canOverlap,chat:async req=>{
   concurrent.push(busy);release();
   expect(req.tools).toEqual([]);
   return {text:mode==="misordered" && concurrent.length===1?"KB-20 AA-10":"AA-10 KB-20",toolCalls:[],usage};
 }};
 const read=vi.fn(async({cursor}:{cursor:number})=>{
   if(cursor===9&&!["low","unavailable"].includes(mode)){busy=true;await started;busy=false;}
   return JSON.stringify({code:cursor===1?"AA-10":cursor===2?"KB-20":null,correct:!(cursor===9&&mode==="invalid"),next:cursor===10?null:cursor+1});
 });
 const tools=new ToolRegistry().register({name:"lookup",actionClass:"read",description:"read",parameters:{type:"object",properties:{cursor:{type:"integer"}}},run:read}).register(taskProgressTool());
 const parent:ChatModel={id:"main",chat:async req=>{
   n++;
   expect(req.messages.some(m=>m.content.includes("Progress receipts are recorded automatically"))).toBe(n===11);
   if(n>=9)expect(req.tools.some(t=>t.name==="task_update")).toBe(false);
   const toolCalls=n<=10?[call("r"+n,"lookup",{cursor:n})]:[];
   if(n===9||n===10)toolCalls.push(call("child"+n,"task_delegate",{...analysis,id:"a"+n}));
   return {text:n>10?"AA-10 KB-20":"",toolCalls,usage};
 }};
 const result=await runAgent({goal:"Read all pages until next is null.",model:parent,tools,subtasks:true,subagentModel:child,
   emit:e=>events.push(e),requestApproval:async()=>({kind:"approve"})});
 expect(result.status).toBe("done");
 expect(read).toHaveBeenCalledTimes(10);
 expect(events.filter(e=>e.type==="tool.finished"&&!e.ok)).toEqual([]);
 const parallel=mode!=="low"&&mode!=="unavailable";
 expect(events).toContainEqual(expect.objectContaining({type:"tool.started",callId:"child9",subagent:{model:"child",parallel}}));
 if(mode==="misordered"){
   expect(concurrent).toEqual([true,false,false]);
   expect(events).toContainEqual(expect.objectContaining({type:"tool.finished",callId:"child9",subtask:expect.objectContaining({serialRetry:true,summary:"AA-10 KB-20"})}));
 }
 expect(canOverlap).toHaveBeenCalledTimes(mode==="invalid"||mode==="misordered"?1:2);
 expect(events).toContainEqual(expect.objectContaining({type:"tool.started",callId:"child10",subagent:{model:"child",parallel:mode==="allow"}}));
});

it("limits rechecks and keeps unresolved references visible",async()=>{
 const pool=new Subtasks();
 pool.remember("r1","lookup","AA-10");pool.remember("r2","lookup","KB-20");
 const chat=vi.fn(async()=>({text:"AA-10",usage,toolCalls:[]}));
 const result=await pool.execute(analysis,{id:"child",chat},new AbortController().signal,()=>{},async x=>x,Promise.resolve());
 expect(result.checkSources).toEqual(["r2"]);
 expect(chat).toHaveBeenCalledTimes(2);
 expect(pool.readyForReadOverlap(JSON.stringify({...analysis,id:"later"}))).toBe(false);
});
