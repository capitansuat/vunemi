import {it,expect,vi} from "vitest";
import {ToolRegistry,type AgentEvent} from "@vunemi/agent-core";
import {AgentSession} from "../../src/main/session.js";

it.each(["approve","reject"] as const)("routes a transcribed request through normal approval (%s)",async kind=>{
 const events:AgentEvent[]=[];
 const run=vi.fn(async()=> "Opened https://www.google.com/ in Google Chrome.");
 const tools=new ToolRegistry().register({name:"browser_open_url",actionClass:"write-local",onDemand:"browsers",alwaysAsk:true,
  description:"Open a URL",parameters:{type:"object",properties:{url:{type:"string"},browser:{type:"string"}}},run},"apps:request");
 const prepareModel=vi.fn(async()=>{throw Error("unexpected preparation")});
 const modelFactory=vi.fn(()=>{throw Error("unexpected model")});
 const authorize=vi.fn(()=>({kind:"ask" as const,reason:"browser"}));
 const session=new AgentSession({tools,modelFactory,prepareModel,authorize,grants:new Set(),onUntrustedOutput:()=>{},
  areas:()=>[{id:"browsers",summary:"web"}],emit:e=>{
    events.push(e);
    if(e.type==="approval.required")queueMicrotask(()=>session.resolveApproval(e.callId,{kind},{runId:e.runId,requestId:e.requestId!}));
  }});
 expect(await session.start("Chrome'u aç ve Google'a git.","vunemi:qwen")).toBe(kind==="approve"?"done":"stopped");
 expect(events.filter(e=>e.type==="approval.required")).toHaveLength(1);
 expect(authorize).toHaveBeenCalledWith(expect.objectContaining({tool:"browser_open_url",alwaysAsk:true}));
 expect(run).toHaveBeenCalledTimes(kind==="approve"?1:0);
 expect(prepareModel).not.toHaveBeenCalled();
 expect(modelFactory).not.toHaveBeenCalled();
});
