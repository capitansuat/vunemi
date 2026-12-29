import {it,expect,vi} from "vitest";
import {ToolRegistry} from "@vunemi/agent-core";
import {BrowserController,createBrowserTools} from "@vunemi/browser";
import {AgentSession} from "../../src/main/session.js";

vi.mock("../../src/main/models/memory.js",()=>{
 const monitor=()=>({pressure:async()=>1,available:async()=>12*1024**3});
 return {macMemory:monitor,linuxMemory:monitor};
});
const main="vunemi:qwen4-35b-a3b",worker="vunemi:gemma-3-4b-it";
it.each([true,false])("audits a local worker without changing standalone call count (worker=%s)",async available=>{
 const tools=new ToolRegistry();
 const search=vi.fn(async()=>[
  {title:"Tides",url:"https://en.wikipedia.org/wiki/Tides",body:"Ocean levels rise and fall under gravitational forces."},
  {title:"Coast",url:"https://images.nasa.gov/details/TEST001",body:"A satellite image shows tidal flats near the coast."}]);
 const browser=new BrowserController(async()=>{throw Error("unexpected browser");});
 for(const tool of createBrowserTools(browser,{briefSearch:search}))tools.register(tool,"browser");
 const calls:string[]=[];
 const modelFactory=(id:string)=>({id,chat:async(req:{tools?:unknown[]})=>{
  expect(req.tools).toEqual([]);
  const audit=calls.length===3;
  calls.push(id);
  const text=available&&calls.length===2?'{"accept":false}':audit?JSON.stringify({overview:"supported",example:id===worker?"contradicted":"supported",conflict:false}):
   JSON.stringify({overview:"Tides change sea levels.",example:id===worker?"Tidal flats were destroyed.":"A satellite recorded tidal flats."});
  return {text,toolCalls:[],usage:{promptTokens:12,completionTokens:8,ttftMs:1,tokensPerSec:3}};
 }});
 const session=new AgentSession({tools,modelFactory,subagentFactory:modelFactory,prepareModel:async()=>{},subagentSpec:()=>"auto-local",
  tableModels:()=>available?[worker]:[],grants:new Set(),emit:()=>{},authorize:()=>({kind:"allow"}),onUntrustedOutput:()=>{}});
 expect(await session.start("Research “Tides” and summarize two sources",main)).toBe("done");
 expect(calls).toEqual(available?[worker,main,main,main]:[main]);
 expect(search).toHaveBeenCalledOnce();
});
