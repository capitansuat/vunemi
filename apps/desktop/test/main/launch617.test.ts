import {it,expect,vi} from "vitest";
import {ToolRegistry,type AgentEvent} from "@vunemi/agent-core";
import {AgentSession} from "../../src/main/session.js";
it.each(["approve","reject"] as const)("routes a disabled system launch through normal approval (%s)",async kind=>{
 const events:AgentEvent[]=[];
 const run=vi.fn(async()=> "✓ /Test");
 const tools=new ToolRegistry().register({name:"desktop_launch",actionClass:"write-local",alwaysAsk:true,
  description:"Launch app",parameters:{type:"object",properties:{app:{type:"string"}}},run},"desktop:act");
 const prepareModel=vi.fn(async()=>{throw Error("unexpected preparation")});
 const modelFactory=vi.fn(()=>{throw Error("unexpected model")});
 const authorize=vi.fn(()=>({kind:"ask" as const,reason:"files"}));
 tools.setEnabled("desktop:act",false);
 const session=new AgentSession({tools,switchedOff:()=>({label:"Control"}),modelFactory,prepareModel,authorize,grants:new Set(),onUntrustedOutput:()=>{},
  areas:()=>[{id:"files",summary:"files"}],emit:e=>{
    events.push(e);
    if(e.type==="approval.required")queueMicrotask(()=>session.resolveApproval(e.callId,{kind},{runId:e.runId,requestId:e.requestId!}));
  }});
 expect(await session.start("Open Calculator.","vunemi:qwen")).toBe(kind==="approve"?"done":"stopped");
 expect(events.filter(e=>e.type==="approval.required")).toHaveLength(1);
 expect(tools.isSwitchedOff("desktop_launch")).toBe(true);
 expect(run).toHaveBeenCalledTimes(kind==="approve"?1:0);
 expect(events.filter(e=>e.type==="task.progress" && e.status==="completed")).toHaveLength(kind==="approve"?1:0);
 if(kind==="approve") expect(run).toHaveBeenCalledWith({app:"Calculator"},expect.objectContaining({signal:expect.anything()}));
 expect(prepareModel).not.toHaveBeenCalled();
 expect(modelFactory).not.toHaveBeenCalled();
});
