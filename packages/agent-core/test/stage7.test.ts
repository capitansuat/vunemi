import {expect,it} from "vitest";
import {runAgent} from "../src/agent.js";
import {Pagination} from "../src/pagination.js";
import {ScreenProgress} from "../src/screen-progress.js";
import {checkCoverage,needsAnalysis} from "../src/subtask.js";
import {assessRequirements,taskResumeContext,tasksFromEvents} from "../src/tasks.js";
import {ToolRegistry} from "../src/tools.js";
import type {AgentEvent} from "../src/events.js";
import type {ChatModel} from "../src/provider.js";

it("skips simple sequential reads unless comparison or delegation is requested",()=>{
 expect(needsAnalysis("Read one page at a time")).toBe(false);
 expect(needsAnalysis("Kayıtları sırayla oku")).toBe(false);
 expect(needsAnalysis("Kayıtları sırayla oku ve karşılaştır")).toBe(true);
 expect(needsAnalysis("Verify each document sequentially")).toBe(true);
});

it("flags omitted and invented identifiers without adding the raw records",()=>{
 const sources=[{id:"r1",text:"private AC-233"},{id:"r2",text:"INV-988"}];
 expect(checkCoverage(sources,"AC-233")).toEqual(["r2"]);
 expect(checkCoverage(sources,"AC-233 INV-988")).toEqual([]);
 expect(checkCoverage(sources,"AC-233 INV-988 PAY-44")).toEqual(["r1","r2"]);
});

it.each(["desktop_describe","desktop_background_describe"])("ignores rotating IDs and permits changed %s observations",async tool=>{
 const guard=new ScreenProgress();
 const press=async(n:number,label="Next")=>{
  await guard.observe(tool,tool==="desktop_describe" ? "snapshotId="+n+"; windowId=8\n"+label :
   JSON.stringify({snapshotId:n,windowId:8,targets:[{label,role:"button",targetId:n+":1"}]}));
  return guard.blocked(tool.replace("describe","click"),{app:"Mail",ref:1,label:"Next",snapshotId:n});
 };
 expect(await press(1)).toBe(false);
 expect(await press(2)).toBe(false);
 expect(await press(3)).toBe(true);
 expect(await press(4,"Changed")).toBe(false);
});

it("requires a real receipt per requirement and marks ambiguous delivery for recovery",()=>{
 const task=tasksFromEvents([{type:"run.started",runId:"r",model:"local",goal:"Inspect",at:1}])[0]!;
 task.steps[0]={title:"Read",status:"completed",evidence:"tool_result",receipts:[{runId:"r",callId:"old"}]};
 task.operations.push({tool:"send",actionClass:"outbound",runId:"r",callId:"lost",status:"unknown"});
 expect(assessRequirements(task).remaining).toHaveLength(1);
 expect(JSON.parse(taskResumeContext(task)).recheckBeforeActing).toEqual([{tool:"send",callId:"lost",doNotRepeat:true}]);
 task.operations.push({tool:"read",actionClass:"read",runId:"r",callId:"old",status:"completed"});
 expect(assessRequirements(task).remaining).toEqual([]);
 expect(assessRequirements(task).uncertain).toHaveLength(1);
});

it.each([false,true])("overlaps only an independent separate-model analysis (dependent=%s)",async dependent=>{
 const events:AgentEvent[]=[];
 let reading=false,overlap=false,turn=0,release!:()=>void;
 const childStarted=new Promise<void>(r=>release=r);
 const tools=new ToolRegistry().register({name:"lookup",actionClass:"read",description:"read",parameters:{type:"object",properties:{page:{type:"number"}}},
   run:async({page}:{page:number})=>{
    if(page===9&&!dependent){reading=true;await childStarted;reading=false;}
    return "data"+page;
   }});
 const usage={promptTokens:100,completionTokens:5,ttftMs:1,tokensPerSec:1};
 const child:ChatModel={id:"small",chat:async req=>{
   overlap=reading;release();
   expect(req.tools).toEqual([]);
   expect(JSON.stringify(req.messages).includes("data9")).toBe(dependent);
   return {usage,toolCalls:[],text:"A finding"};
 }};
 const model:ChatModel={id:"large",chat:async req=>{
   expect(JSON.stringify(req.messages)).not.toContain("analysis_refs");
   const n=++turn;
   const toolCalls=n<=9?[{name:"lookup",id:"read"+n,argumentsText:JSON.stringify({page:n})}]:[];
   if(n===9)toolCalls.push({name:"task_delegate",id:"child",argumentsText:JSON.stringify({
     id:"report",role:"analyze",question:"Compare",sources:["read1",dependent?"read9":"read5"]})});
   return {usage,toolCalls,text:n>9?"Finished":""};
 }};
 const result=await runAgent({model,tools,goal:"Compare data",subtasks:"auto",subagentModel:child,emit:e=>events.push(e),requestApproval:async()=>({kind:"approve"})});
 expect(result.status).toBe("done");
 expect(overlap).toBe(!dependent);
 expect(events.filter(e=>e.type==="tool.finished"&&e.ok)).toHaveLength(10);
 expect(result.messages.filter(m=>m.role==="tool").slice(-2).map(m=>m.toolCallId)).toEqual(["read9","child"]);
});

it.each([true,false])("requires terminal pagination evidence across the 30-turn boundary (recovers=%s)",async recovers=>{
 const events:AgentEvent[]=[];
 let n=0,early=0;
 const checkpoints:number[]=[];
 const tools=new ToolRegistry().register({name:"read_page",description:"Read",actionClass:"read",
  parameters:{type:"object",properties:{cursor:{type:"string"}}},
  run:async({cursor}:{cursor:string})=>{
    if(cursor!=="p"+n)throw Error("wrong cursor");
    return JSON.stringify({next:++n===32?null:"p"+n});
  }});
 const model:ChatModel={id:"local",chat:async(_req,cb)=>{
  const usage={promptTokens:20,completionTokens:3,ttftMs:1,tokensPerSec:1};
  if(n===29 && (!recovers || !early++)){
    cb({kind:"text",text:"premature"});
    return {usage,text:"premature",toolCalls:[]};
  }
  return {usage,text:n===32?"complete":"",toolCalls:n===32?[]:[{id:"r"+n,name:"read_page",argumentsText:JSON.stringify({cursor:"p"+n})}]};
 }};
 const result=await runAgent({goal:"Read all pages until next is null.",model,tools,maxSteps:30,
   continuation:{current:()=>true,save:async()=>{checkpoints.push(n)}},
   emit:e=>events.push(e),requestApproval:async()=>({kind:"approve"})});
 expect(n).toBe(recovers?32:29);
 expect(result.status==="done").toBe(recovers);
 expect(checkpoints).toEqual([29]);
 expect(events.some(e=>e.type==="message.delta"&&e.text==="premature")).toBe(false);
});

it("restores incomplete pagination without exposing cursor values or accepting an unrelated terminal page",async()=>{
 const goal="Read all pages";
 const pages=new Pagination(goal);
 const hash=await pages.observe("fetch_page",{cursor:null},JSON.stringify({next:"opaque-private-token"}));
 expect(hash).toMatch(/^[a-f0-9]{64}$/);
 const task=tasksFromEvents([
  {type:"run.started",runId:"old",model:"local",goal,at:1},
  {type:"tool.proposed",runId:"old",stepId:"s",callId:"r1",tool:"fetch_page",args:{cursor:null},actionClass:"read"},
  {type:"tool.finished",runId:"old",callId:"r1",output:"",ok:true,durationMs:1,nextCursorHash:hash},
  {type:"run.finished",runId:"old",status:"stopped",at:3,detail:"stopped"},
 ])[0]!;
 expect(JSON.stringify(task)).not.toContain("opaque-private-token");
 const resumed=new Pagination(goal,task);
 expect(resumed.incomplete).toBe(true);
 for (const cursor of ["wrong","opaque-private-token"]) {
   await resumed.observe("fetch_page",{cursor},'{"next":null}');
   expect(resumed.incomplete).toBe(cursor==="wrong");
 }
 const partial=new Pagination("Read the first page");
 await partial.observe("fetch_page",{cursor:"a"},'{"next":"b"}');
 expect(partial.incomplete).toBe(false);
});

it("resets the key repeat counter on a changed foreground tree or a different key",async()=>{
 const guard=new ScreenProgress();
 const key=(combo:string)=>guard.blocked("desktop_key",{app:"Editor",combo});
 await guard.observe("desktop_describe","snapshotId=a; windowId=9\nEditor (1 lines):\nA");
 expect(key("left")).toBe(false);
 await guard.observe("desktop_key","snapshotId=b; windowId=9\nObserved\nCurrent tree (use only these refs):\nA");
 expect(key("left")).toBe(false);
 expect(key("right")).toBe(false);
 expect(key("right")).toBe(false);
 expect(key("right")).toBe(true);
 await guard.observe("desktop_key","snapshotId=c; windowId=9\nObserved\nCurrent tree (use only these refs):\nB");
 expect(key("right")).toBe(false);
});
