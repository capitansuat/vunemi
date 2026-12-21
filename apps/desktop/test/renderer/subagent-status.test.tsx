import {it,expect} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {setLocale} from "@vunemi/i18n";
import type {AgentEvent} from "@vunemi/agent-core";
import {foldEvent,type RunView} from "../../src/renderer/src/lib/fold.js";
import {memoryForAgent,SubagentStatus} from "../../src/renderer/src/components/SubagentStatus.js";

it("uses only the corresponding built-in process's memory",()=>{
 const view={available:10,total:40,last:null,chatModel:"vunemi:main",
  residents:[{id:"chat" as const,loaded:true,bytes:20}],subagent:{model:"vunemi:child",bytes:5}};
 expect(memoryForAgent(view,"vunemi:child")).toBe(5);
 expect(memoryForAgent(view,"vunemi:main")).toBe(20);
 expect(memoryForAgent(view,"ollama:child")).toBeNull();
 expect(memoryForAgent(view,"vunemi:other")).toBeNull();
});
it("shows the running model and scheduling mode then preserves review information without stale memory",()=>{
 setLocale("tr");
 const events:AgentEvent[]=[
  {type:"run.started",runId:"r",goal:"compare",model:"vunemi:main",at:0},
  {type:"step.started",runId:"r",stepId:"s",index:0,at:1},
  {type:"tool.proposed",runId:"r",stepId:"s",callId:"a",tool:"task_delegate",args:{},actionClass:"read"},
  {type:"tool.started",runId:"r",callId:"a",at:3,subagent:{model:"vunemi:gemma",parallel:true}},
 ];
 const render=()=>{
   const call=events.reduce(foldEvent,[] as RunView[])[0]!.steps[0]!.calls[0]!;
   return renderToStaticMarkup(<SubagentStatus agent={call.subagent!} live={call.status==="running"}/>);
 };
 expect(render()).toContain("Paralel");
 expect(render()).toContain("gemma");
 expect(render()).toContain("RAM");
 events.push({type:"tool.finished",runId:"r",callId:"a",ok:true,durationMs:100,output:"result",
   subtask:{id:"case",role:"review",sources:["r1"],dependsOn:[],summary:"check",serialRetry:true,checkSources:["r1"]}});
 expect(render()).toContain("Sıralı tekrar");
 expect(render()).toContain("Kaynakları kontrol");
 expect(render()).not.toContain("RAM");
});
