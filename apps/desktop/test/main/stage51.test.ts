import {it,expect,vi} from "vitest";
import {ToolRegistry,tasksFromEvents,type AgentEvent} from "@vunemi/agent-core";
import {BrowserController,createBrowserTools} from "@vunemi/browser";
import {AgentSession} from "../../src/main/session.js";

vi.mock("../../src/main/models/memory.js",()=>{
 const monitor=()=>({pressure:async()=>1,available:async()=>12*1024**3});
 return {macMemory:monitor,linuxMemory:monitor};
});
const main="vunemi:qwen4-35b-a3b",worker="vunemi:gemma-3-4b-it";
const goal="Research “Tides” and summarize two sources";
it.each([true,false])("uses an approved two-source receipt and assesses output format (valid=%s)",async valid=>{
 const calls:string[]=[],events:AgentEvent[]=[];
 const tools=new ToolRegistry();
 const browser=new BrowserController(async()=>{throw Error("unexpected visible browser");});
 const briefSearch=vi.fn(async()=>[
  {title:"Tides",url:"https://en.wikipedia.org/wiki/Tides",body:"The ocean rises and falls under gravitational forces."},
  {title:"Coast",url:"https://images.nasa.gov/details/TEST001",body:"A satellite image shows tidal flats near the coast."}]);
 for(const tool of createBrowserTools(browser,{briefSearch}))tools.register(tool,"browser");
 const modelFactory=(id:string)=>({id,chat:async()=>{
  calls.push(id);
  return {text:calls.length===3?'{"overview":"supported","example":"supported","conflict":false}':id===worker||!valid?"{}":'{"overview":"Tides raise and lower sea levels.","example":"Satellites can observe tidal flats."}',toolCalls:[],usage:{promptTokens:12,completionTokens:8,ttftMs:1,tokensPerSec:3}};
 }});
 const session=new AgentSession({tools,modelFactory,subagentFactory:modelFactory,prepareModel:async()=>{},subagentSpec:()=>"auto-local",
  tableModels:()=>[worker],grants:new Set(),emit:e=>events.push(e),authorize:()=>({kind:"allow"}),onUntrustedOutput:()=>{}});
 expect(await session.start(goal,main)).toBe("done");
 expect(calls).toEqual(valid?[worker,main,main]:[worker,main]);
 expect(briefSearch).toHaveBeenCalledOnce();
 const q=tasksFromEvents(events).at(-1)!.quality!;
 expect(q.instructions.formatCorrect).toBe(valid);
 expect(q.instructions.contentCorrect).toBeUndefined();
 expect(q.satisfaction).toEqual({work:null,answer:null});
});
