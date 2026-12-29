import {expect,it} from "vitest";
import type {AgentEvent} from "../src/events.js";
import {canContinueTask, taskResumeContext, tasksFromEvents, taskProgressTool} from "../src/tasks.js";
import {runAgent} from "../src/agent.js";
import {ToolRegistry} from "../src/tools.js";

const start:AgentEvent={type:"run.started",runId:"old",model:"local",goal:"Read and summarize",at:1};
const steps=["Read","Summarize"];
const propose:AgentEvent={type:"tool.proposed",runId:"old",stepId:"s",tool:"lookup",callId:"r",actionClass:"read",args:{}};
const finish:AgentEvent={type:"tool.finished",runId:"old",callId:"r",ok:true,output:"private data",durationMs:1};
const end:AgentEvent={type:"run.finished",runId:"old",status:"failed",at:4,detail:"private error"};
const plan:AgentEvent[]=[start,{type:"plan.proposed",runId:"old",steps,at:2},
  {type:"plan.resolved",runId:"old",decision:{kind:"go",steps}},propose,finish,
  {type:"task.progress",runId:"old",step:1,status:"completed",evidenceCallIds:["r"],at:3}];

it("keeps verified steps and targets the first step without evidence",()=>{
  const task=tasksFromEvents([...plan,{type:"task.progress",runId:"old",step:2,status:"completed",evidenceCallIds:[],at:3},end])[0]!;
  expect(canContinueTask(task)).toBe(true);
  expect(JSON.parse(taskResumeContext(task))).toMatchObject({remainingSteps:[2],nextStep:2,successful:[{callId:"r"}]});
  expect(taskResumeContext(task)).not.toContain("private");
});
it("never treats uncertain delivery as a pending step to replay",()=>{
  const task=tasksFromEvents([...plan,{...propose,callId:"w",tool:"send",actionClass:"outbound"},
    {type:"tool.started",runId:"old",callId:"w",at:3},end])[0]!;
  const snapshot=JSON.parse(taskResumeContext(task));
  expect(snapshot).toMatchObject({reviewFirst:true,recheckBeforeActing:[{callId:"w",doNotRepeat:true}]});
  expect(snapshot.nextStep).toBeUndefined();
});
it("distinguishes retryable reads from bare errors and failed mutations",()=>{
  expect(canContinueTask(tasksFromEvents([start,end])[0]!)).toBe(false);
  for(const actionClass of ["read","write-local"] as const){
    const task=tasksFromEvents([start,{...propose,actionClass},{...finish,ok:false,retryable:true},end])[0]!;
    expect(canContinueTask(task)).toBe(actionClass==="read");
    expect(JSON.parse(taskResumeContext(task)).lastFailures).toEqual([{tool:"lookup",callId:"r",retryableRead:actionClass==="read"}]);
  }
});
it("bounds failure context and never includes raw arguments or errors",()=>{
  const events:AgentEvent[]=[...plan];
  for(let i=0;i<20;i++){
    const callId="x"+i;
    events.push({...propose,callId,args:{secret:"private"}},{...finish,callId,ok:false});
  }
  const snapshot=taskResumeContext(tasksFromEvents([...events,end])[0]!);
  expect(JSON.parse(snapshot).lastFailures.map((x:{callId:string})=>x.callId)).toEqual(["x15","x16","x17","x18","x19"]);
  expect(snapshot).not.toContain("private");
});
it("prevents model progress updates from erasing a completed receipt on resume",async()=>{
  const events:AgentEvent[]=[...plan,end];
  const tools=new ToolRegistry().register(taskProgressTool());
  await runAgent({runId:"new",resumeTask:tasksFromEvents(events)[0]!,goal:"Continue",tools,maxSteps:1,
    emit:e=>events.push(e),requestApproval:async()=>({kind:"approve"}),
    model:{id:"local",chat:async()=>({text:"",usage:{promptTokens:1,completionTokens:1,ttftMs:1,tokensPerSec:1},
      toolCalls:[{id:"reset",name:"task_update",argumentsText:'{"step":1,"status":"pending"}'}]})}});
  expect(events.find(e=>e.type==="tool.finished"&&e.callId==="reset")).toMatchObject({ok:false});
  expect(tasksFromEvents(events)[0]?.steps[0]).toMatchObject({status:"completed",receipts:[{runId:"old",callId:"r"}]});
});
