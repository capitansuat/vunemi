import {expect,it,vi} from "vitest";
import {ToolRegistry,tasksFromEvents,taskProgressTool,type AgentEvent,type ToolContext} from "@vunemi/agent-core";
import {AgentSession} from "../../src/main/session.js";

it("stops after the first verified step and continues from the existing session without repeating it",async()=>{
 const events:AgentEvent[]=[];
 const run=vi.fn(async(_:unknown,ctx:ToolContext)=>ctx.folderQuery?.kind==="count"?"2":"```\nMarch.pdf\n```");
 const tools=new ToolRegistry().register({name:"files_list",actionClass:"read",description:"List files",
  parameters:{type:"object",properties:{path:{type:"string"}}},run},"files:read").register(taskProgressTool(),"core");
 const prepareModel=vi.fn(async()=>{throw Error("unexpected preparation")});
 const modelFactory=vi.fn(()=>{throw Error("unexpected model")});
 let interrupt=true;
 const session=new AgentSession({tools,modelFactory,prepareModel,authorize:()=>({kind:"allow"}),grants:new Set(),onUntrustedOutput:()=>{},
  latestTask:()=>tasksFromEvents(events).at(-1),
  areas:()=>[{id:"files",summary:"files"}],emit:e=>{
   events.push(e);
   if(e.type==="plan.proposed")queueMicrotask(()=>session.resolvePlan({kind:"go",steps:e.steps},{runId:e.runId,requestId:e.requestId!}));
   if(e.type==="task.progress" && interrupt){
     interrupt=false;
     session.stop();
   }
  }});
 expect(await session.start('In "/Invoices", count the MD files and list the PDF files.',"vunemi:qwen")).toBe("stopped");
 expect(run).toHaveBeenCalledTimes(1);
 expect(await session.start("Continue","vunemi:qwen")).toBe("done");
 expect(run).toHaveBeenCalledTimes(2);
 expect(events.filter(e=>e.type==="plan.proposed")).toHaveLength(1);
 expect(tasksFromEvents(events)[0]!.steps.map(s=>s.status)).toEqual(["completed","completed"]);
 expect(prepareModel).not.toHaveBeenCalled();
 expect(modelFactory).not.toHaveBeenCalled();
});
