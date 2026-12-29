import {it,expect,vi,afterEach} from "vitest";
import {ToolRegistry,tasksFromEvents,type AgentEvent,type ChatRequest} from "@vunemi/agent-core";
import {BrowserController,createBrowserTools} from "@vunemi/browser";
import {AgentSession,type SessionOptions} from "../../src/main/session.js";

const memory=vi.hoisted(()=>({level:1 as number|null}));
vi.mock("../../src/main/models/memory.js",()=>{
 const monitor=()=>({pressure:async()=>memory.level,available:async()=>12*1024**3});
 return {macMemory:monitor,linuxMemory:monitor};
});
afterEach(()=>{memory.level=1;});
const main="vunemi:qwen4-35b-a3b",small="vunemi:gemma-3-1b-it",large="vunemi:gemma-3-4b-it";
const goal='Compare "M87" in "light-years" across two web sources';
async function run(bad=false,options:Partial<SessionOptions>={}){
 const calls:string[]=[],events:AgentEvent[]=[];
 const tools=new ToolRegistry();
 const browser=new BrowserController(async()=>{throw Error("unexpected browser launch");});
 for(const tool of createBrowserTools(browser,{publicReader:async()=>"M87 is 55 million light-years from Earth. "+"The telescope measured visible light. ".repeat(7)}))tools.register(tool,"browser");
 const prepareModel=vi.fn(async()=>{});
 const modelFactory=(id:string)=>({id,chat:async(req:ChatRequest)=>{
  calls.push(id);
  expect(req.tools).toEqual([]);
  return {text:bad&&id!==main?"{}":'{"S1":1,"S2":1}',toolCalls:[],usage:{promptTokens:13,completionTokens:8,ttftMs:1,tokensPerSec:3}};
 }});
 const session=new AgentSession({tools,modelFactory,subagentFactory:modelFactory,prepareModel,subagentSpec:()=>"auto-local",
  tableModels:()=>[large,small],grants:new Set(),emit:e=>events.push(e),authorize:()=>({kind:"allow"}),onUntrustedOutput:()=>{},...options});
 const status=await session.start(goal,main);
 expect(status,JSON.stringify(tasksFromEvents(events).at(-1)?.summary)).toBe("done");
 return {calls,prepareModel};
}
it("defers loading the parent and consults it only if needed",async()=>{
 const first=await run();
 expect(first.calls).toEqual([small]);
 expect(first.prepareModel).not.toHaveBeenCalled();
 const retry=await run(true);
 expect(retry.calls).toEqual([small,main]);
 expect(retry.prepareModel).toHaveBeenCalledTimes(1);
});
it("reorders admitted workers by research work feedback",async()=>{
 const result=await run(false,{preferenceRows:()=>[
  {task:"research",primary:main,workers:[small],up:0,down:3,target:"work"},
  {task:"research",primary:main,workers:[large],up:3,down:0,target:"work"}]});
 expect(result.calls).toEqual([large]);
});
it("respects single-model operation and unknown or high pressure",async()=>{
 expect((await run(false,{subagentSpec:()=>undefined})).calls).toEqual([main]);
 for(const level of [null,2]){
  memory.level=level;
  expect((await run()).calls).toEqual([main]);
 }
});
