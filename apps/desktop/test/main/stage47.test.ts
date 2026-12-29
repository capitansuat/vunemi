import {afterEach,it,expect,vi} from "vitest";
import {routeKey,ToolRegistry,tasksFromEvents,type AgentEvent,type ChatRequest} from "@vunemi/agent-core";
import {getLocale,setLocale,type Locale} from "@vunemi/i18n";
import {AgentSession,type SessionOptions} from "../../src/main/session.js";
import {cases} from "../../../../research/stage47/cases.js";

const memory=vi.hoisted(()=>({gb:12,level:1 as number|null}));
vi.mock("../../src/main/models/memory.js",()=>{
  const monitor=()=>({pressure:async()=>memory.level,available:async()=>memory.gb*1024**3});
  return {macMemory:monitor,linuxMemory:monitor};
});
const initial=getLocale();
afterEach(()=>{memory.gb=12;memory.level=1;setLocale(initial);});
const main="vunemi:qwen",small="vunemi:gemma-3-1b-it",large="vunemi:gemma-3-4b-it";
function setup(custom:Partial<SessionOptions>={}) {
  const events:AgentEvent[]=[];
  const calls:string[]=[];
  const prepareModel=vi.fn(async()=>{});
  const modelFactory=(id:string)=>({id,chat:async(req:ChatRequest)=>{
    calls.push(id);
    expect(req.tools).toEqual([]);
    expect(req.messages).toHaveLength(2);
    expect(JSON.stringify(req.messages)).not.toMatch(/Green|Blue|Red|V1/);
    return {text:'{"op":"sum"}',toolCalls:[],usage:{promptTokens:3,completionTokens:2,ttftMs:1,tokensPerSec:2}};
  }});
  const session=new AgentSession({tools:new ToolRegistry(),modelFactory,prepareModel,subagentFactory:modelFactory,
    subagentSpec:()=>"auto-local",tableModels:()=>[large,small],emit:e=>events.push(e),
    authorize:()=>({kind:"deny",reason:"test"}),grants:new Set(),onUntrustedOutput:()=>{},...custom});
  return {events,session,calls,prepareModel};
}
for(const row of cases) it("plans locally without preparing parent in "+row.lang,async()=>{
  setLocale(row.lang as Locale);
  const {events,session,calls,prepareModel}=setup();
  expect(await session.start(row.teams,main)).toBe("done");
  expect(calls).toEqual([large]);
  expect(prepareModel).not.toHaveBeenCalled();
  const task=tasksFromEvents(events).at(-1)!;
  expect(task.summary).toBe('[["Blue",1],["Red",2],["Green",3]]');
  expect(task.quality).toMatchObject({instructions:{contentCorrect:true,formatCorrect:true},satisfaction:{work:null,answer:null}});
  expect(events.filter(e=>e.type==="message.delta")).toHaveLength(1);
  expect(events.filter(e=>e.type==="usage")).toHaveLength(1);
  expect(events.find(e=>e.type==="run.finished")).toMatchObject({modelRoles:{primary:main,workers:[{model:large,calls:1}]}});
});
it.each([null,2])("does not dispatch extra models with pressure level %s",async level=>{
  memory.level=level;
  const {session,calls}=setup();
  expect(await session.start(cases[0]!.teams,main)).toBe("done");
  expect(calls).toEqual([main]);
});
it("honours manual selection, excluded routes and limited headroom",async()=>{
  const goal=cases[0]!.teams;
  const manual=setup({subagentSpec:()=>small});
  await manual.session.start(goal,main);
  expect(manual.calls).toEqual([small]);
  const skipped=setup({skippedRoutes:()=>[routeKey(goal,main,large,true)!]});
  await skipped.session.start(goal,main);
  expect(skipped.calls).toEqual([main]);
  memory.gb=3;
  const constrained=setup();
  await constrained.session.start(goal,main);
  expect(constrained.calls).toEqual([main]);
});
