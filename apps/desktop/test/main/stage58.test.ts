import {it,expect,vi} from "vitest";
import {ToolRegistry,type AgentEvent} from "@vunemi/agent-core";
import {AgentSession} from "../../src/main/session.js";

it.each(["approve","reject"] as const)("routes a folder question through normal approval (%s)",async kind=>{
 const events:AgentEvent[]=[];
 const run=vi.fn(async()=> "4");
 const tools=new ToolRegistry().register({name:"files_list",actionClass:"read",alwaysAsk:true,
  description:"List files",parameters:{type:"object",properties:{path:{type:"string"}}},run},"files:read");
 const prepareModel=vi.fn(async()=>{throw Error("unexpected preparation")});
 const modelFactory=vi.fn(()=>{throw Error("unexpected model")});
 const authorize=vi.fn(()=>({kind:"ask" as const,reason:"files"}));
 const session=new AgentSession({tools,modelFactory,prepareModel,authorize,grants:new Set(),onUntrustedOutput:()=>{},
  areas:()=>[{id:"files",summary:"files"}],emit:e=>{
    events.push(e);
    if(e.type==="approval.required")queueMicrotask(()=>session.resolveApproval(e.callId,{kind},{runId:e.runId,requestId:e.requestId!}));
  }});
 expect(await session.start("How many files are in \"/Test\"?","vunemi:qwen")).toBe(kind==="approve"?"done":"stopped");
 expect(events.filter(e=>e.type==="approval.required")).toHaveLength(1);
 expect(authorize).toHaveBeenCalledWith(expect.objectContaining({tool:"files_list",alwaysAsk:true}));
 expect(run).toHaveBeenCalledTimes(kind==="approve"?1:0);
 expect(events.filter(e=>e.type==="task.progress" && e.status==="completed")).toHaveLength(kind==="approve"?1:0);
 if(kind==="approve") expect(run).toHaveBeenCalledWith({path:"/Test"},expect.objectContaining({folderQuery:expect.objectContaining({kind:"count"})}));
 expect(prepareModel).not.toHaveBeenCalled();
 expect(modelFactory).not.toHaveBeenCalled();
});
