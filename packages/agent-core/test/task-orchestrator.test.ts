import {expect,it,vi} from "vitest";
import {runAgent,type RunOptions} from "../src/agent.js";
import {ToolRegistry} from "../src/tools.js";
import {tasksFromEvents} from "../src/tasks.js";
import type {AgentEvent} from "../src/events.js";

function research(end:number, options:Partial<RunOptions>={}, writeAt=0) {
  const events:AgentEvent[]=[];
  let turn=0;
  const save=vi.fn(async()=>{});
  const read=vi.fn(async({page}:{page:number})=>"page "+page);
  const write=vi.fn(async()=>"saved");
  const tools=new ToolRegistry()
    .register({name:"lookup",description:"read",actionClass:"read",parameters:{type:"object",properties:{page:{type:"number"}}},run:read})
    .register({name:"store",description:"store",actionClass:"write-local",parameters:{type:"object",properties:{}},run:write});
  const promise=runAgent({
    goal:"Compare sources",runId:"one",tools,emit:event=>events.push(event),maxSteps:30,
    requestApproval:async()=>({kind:"approve"}),continuation:{save,current:()=>true},
    model:{id:"test",chat:async()=>{
      const n=++turn;
      return {text:n>end?"Compared":"",toolCalls:n>end?[]:[{id:"c"+n,name:n===writeAt?"store":"lookup",argumentsText:n===writeAt?"{}":JSON.stringify({page:n})}],
        usage:{promptTokens:1000,completionTokens:20,ttftMs:1,tokensPerSec:1}};
    }},...options,
  });
  return {promise,events,save,read,write};
}

it("finishes 65 reads under one owner with two acknowledged checkpoints",async()=>{
  const {promise,events,save,read}=research(65);
  expect((await promise).status).toBe("done");
  expect(save).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenCalledTimes(65);
  expect(events.filter(e=>e.type==="run.finished")).toHaveLength(1);
  expect(events.some(e=>e.type==="step.started"&&e.segment===3)).toBe(true);
  expect(tasksFromEvents(events)[0]?.runIds).toEqual(["one"]);
});
it("returns to manual continuation after three segments",async()=>{
  const {promise,read,save}=research(100);
  expect((await promise).status).toBe("max_steps");
  expect(read).toHaveBeenCalledTimes(90);
  expect(save).toHaveBeenCalledTimes(2);
});
it.each(["queue","save","unattended","time","mutation"] as const)("does not extend on %s",async reason=>{
  const {promise,read}=research(40,{
    unattended:reason==="unattended",
    now:reason==="time"?(()=>{let n=0;return ()=>n+=60000;})():Date.now,
    continuation:{current:()=>reason!=="queue",save:async()=>{if(reason==="save") throw Error("disk");}},
  },reason==="mutation"?20:0);
  expect((await promise).status).toBe("max_steps");
  expect(read).toHaveBeenCalledTimes(reason==="mutation"?29:30);
});
it("does not dispatch after Stop during checkpoint acknowledgement",async()=>{
  const ctrl=new AbortController();
  const {promise,read}=research(40,{signal:ctrl.signal,continuation:{current:()=>true,save:async()=>ctrl.abort()}});
  expect((await promise).status).toBe("stopped");
  expect(read).toHaveBeenCalledTimes(30);
});
it("requires a new approval for a write proposed after the boundary",async()=>{
  const approve=vi.fn(async()=>({kind:"reject" as const}));
  const {promise,write}=research(32,{authorize:()=>({kind:"allow"}),requestApproval:approve},31);
  await promise;
  expect(approve).toHaveBeenCalledOnce();
  expect(write).not.toHaveBeenCalled();
});

it("does not skip an expired token, tool or time budget",async()=>{
 const {TaskOrchestrator,CONTINUATION_LIMITS}=await import("../src/task-orchestrator.js");
 const owner={current:()=>true,save:async()=>{}};
 let now=0;
 const calls=new TaskOrchestrator(owner,()=>now);
 for(let i=0;i<CONTINUATION_LIMITS.calls;i++)calls.record({type:"tool.proposed",tool:"read",runId:"r",stepId:"s",callId:String(i),args:{},actionClass:"read"});
 expect(calls.withinBudget(1)).toBe(false);
 for(const tokens of [null,CONTINUATION_LIMITS.tokens]) {
   const meter=new TaskOrchestrator(owner,()=>now);
   meter.record({type:"usage",runId:"r",stepId:"s",promptTokens:tokens,completionTokens:0,ttftMs:null,tokensPerSec:null});
   expect(meter.withinBudget()).toBe(false);
 }
 const clock=new TaskOrchestrator(owner,()=>now);
 now=CONTINUATION_LIMITS.ms;
 expect(clock.withinBudget()).toBe(false);
});
