import {expect,it,vi} from "vitest";
import {runAgent} from "../src/agent.js";
import type {AgentEvent} from "../src/events.js";
import type {ChatModel, ChatRequest} from "../src/provider.js";
import {Subtasks,DELEGATE} from "../src/subtask.js";
import {tasksFromEvents,validateTaskProgress} from "../src/tasks.js";
import {ToolRegistry} from "../src/tools.js";

const usage={promptTokens:100,completionTokens:20,ttftMs:1,tokensPerSec:1};
const first={id:"compare",role:"analyze",question:"Compare",sources:["r1","r3"]};
const review={id:"check",role:"review",question:"Check",sources:["r3"],dependsOn:["compare"]};
const call=(id:string,name:string,args:unknown)=>({id,name,argumentsText:JSON.stringify(args)});

it("runs isolated dependent analyses serially and returns results without fabricating receipts",async()=>{
 const events:AgentEvent[]=[];
 const children:ChatRequest[]=[];
 let turn=0;
 const tools=new ToolRegistry().register({name:"lookup",description:"read",actionClass:"read",parameters:{type:"object",properties:{page:{type:"number"}}},run:async({page}:{page:number})=>"source-"+page});
 const model:ChatModel={id:"local",chat:async req=>{
   if (!req.tools.length) {
     children.push(req);
     return {usage,text:children.length===1?"analysis-A":"review-B",toolCalls:[]};
   }
   const n=++turn;
   if(n<=8)return {usage,text:"",toolCalls:[call("r"+n,"lookup",{page:n})]};
   if(n===9)return {usage,text:"",toolCalls:[call("s1",DELEGATE,first),call("s2",DELEGATE,review)]};
   return {usage,text:"Final answer",toolCalls:[]};
 }};
 const result=await runAgent({runId:"test",model,tools,subtasks:true,goal:"Compare data",instructions:"parent-private",
  emit:e=>events.push(e),requestApproval:async()=>({kind:"approve"})});
 expect(result.status).toBe("done");
 expect(children).toHaveLength(2);
 expect(children[0]!.messages).toHaveLength(2);
 expect(JSON.stringify(children[0]!.messages)).not.toMatch(/parent-private|source-2/);
 expect(children[0]!.messages[1]!.content).toContain("source-3");
 expect(children[1]!.messages[1]!.content).toContain("analysis-A");
 expect(result.messages.some(m=>m.role==="tool" && m.content.includes("review-B"))).toBe(true);
 const task=tasksFromEvents(events.filter(e=>e.type!=="run.finished"))[0]!;
 expect(task.operations.at(-1)?.subtask).toMatchObject({id:"check",dependsOn:["compare"]});
 expect(()=>validateTaskProgress(task,"test",{step:1,status:"completed",evidenceCallIds:["s2"]})).toThrow();
 expect(events.filter(e=>e.type==="usage" && e.subtaskCallId)).toHaveLength(2);
 expect(tools.getAny(DELEGATE)).toBeUndefined();
});

function worker(){
 const pool=new Subtasks();
 pool.remember("r1","lookup","source one");
 pool.remember("r3","lookup","source three");
 return pool;
}
const redact=async (text:string)=>text.replace("sensitive","masked");
const signal=new AbortController().signal;
it("rejects unknown references, cycles, duplicate names and excessive work",async()=>{
 const pool=worker();
 const model={id:"local",chat:vi.fn(async()=>({usage,text:"sensitive",toolCalls:[]}))};
 const run=(input:Record<string,unknown>)=>pool.execute(input,model,signal,()=>{},redact);
 await expect(run(review)).rejects.toThrow(/dependencies/);
 await expect(run({...first,sources:["foreign"]})).rejects.toThrow();
 await expect(run(first)).resolves.toMatchObject({summary:"masked"});
 await expect(run(first)).rejects.toThrow(/duplicate/);
 await expect(run(review)).rejects.toThrow(/unavailable/);
 expect(model.chat).toHaveBeenCalledOnce();
});
it("never executes child calls or accepts work returned after cancellation",async()=>{
 const pool=worker();
 const ctrl=new AbortController();
 const model={id:"local",chat:async()=>({usage,text:"",toolCalls:[call("m","send",{})]})};
 await expect(pool.execute(first,model,signal,()=>{},redact)).rejects.toThrow(/cannot call tools/);
 const stopped={id:"local",chat:async()=>{ctrl.abort();return {usage,text:"late",toolCalls:[]};}};
 await expect(pool.execute(first,stopped,ctrl.signal,()=>{},redact)).rejects.toThrow();
 expect(pool.references()).not.toContain("compare");
});

it("restores a completed dependency but cannot retrieve a previous run's private source cache",async()=>{
 const prior=tasksFromEvents([
   {type:"run.started",runId:"a",goal:"Compare",model:"local",at:0},
   {type:"tool.proposed",runId:"a",stepId:"s",callId:"aa",tool:DELEGATE,actionClass:"read",args:first},
   {type:"tool.finished",runId:"a",callId:"aa",ok:true,durationMs:10,output:"Analysis",subtask:{...first,role:"analyze",dependsOn:[],summary:"old findings"}},
 ])[0]!;
 const pool=new Subtasks(prior);
 pool.remember("r3","lookup","new page");
 pool.remember("r4","lookup","other");
 const model:ChatModel={id:"m",chat:async req=>({text:req.messages[1]!.content.includes("old findings")?"used dependency":"missing",toolCalls:[],usage})};
 await expect(pool.execute({...review,sources:["r1"]},model,signal,()=>{},redact)).rejects.toThrow();
 await expect(pool.execute(review,model,signal,()=>{},redact)).resolves.toMatchObject({summary:"used dependency"});
});
