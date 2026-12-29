import { afterEach, expect, it, vi } from "vitest";
import { LOCALES, getLocale, setLocale, tIn } from "@vunemi/i18n";
import { routeKey, tasksFromEvents, ToolRegistry, type AgentEvent } from "@vunemi/agent-core";
import { AgentSession, type SessionOptions } from "../../src/main/session.js";
import { preferenceChoice } from "../../src/main/preference-memory.js";
import type { PreferenceRow } from "../../src/shared/ipc.js";

const memory = vi.hoisted(() => ({gb:12, pressure:1 as number|null}));
vi.mock("../../src/main/models/memory.js", () => {
  const monitor = () => ({pressure:async()=>memory.pressure,available:async()=>memory.gb*1024**3});
  return {macMemory:monitor, linuxMemory:monitor};
});
const locale=getLocale();
afterEach(()=>{memory.gb=12;memory.pressure=1;setLocale(locale);});
const main="vunemi:qwen", a="vunemi:gemma-3-1b-it", b="vunemi:gemma-3-4b-it";
const goal='"/tmp/first.txt" ve "/tmp/second.txt" dosyalarını karşılaştır.';
const work: PreferenceRow[] = [
  {task:"files",target:"work",primary:main,workers:[a],up:1,down:2},
  {task:"files",target:"work",primary:main,workers:[b],up:3,down:0},
];
const answers: PreferenceRow[]=work.map(row=>({...row,target:"answer",primary:row.workers[0]!,workers:[]}));
function setup(options:Partial<SessionOptions>={}){
  const events:AgentEvent[]=[];
  const tools=new ToolRegistry();
  for(const name of ["files_read","page_goto","page_read"]) tools.register({
    name,actionClass:"read",description:name,parameters:{type:"object",properties:{path:{type:"string"}}},
    run:async()=>{throw Error("synthetic source unavailable");},
  });
  const modelFactory=(id:string)=>({id,contextWindow:async()=>65536,chat:async()=>({
    text:"Answer",toolCalls:[],usage:{promptTokens:10,completionTokens:2,ttftMs:1,tokensPerSec:2},
  })});
  const subagentFactory=vi.fn(modelFactory);
  const session=new AgentSession({
    tools,modelFactory,subagentFactory,subagentSpec:()=>"auto-local",tableModels:()=>[a,b],
    recoveryModels:()=>[main,a,b],preferenceRows:()=>[...work,...answers],
    emit:e=>events.push(e),grants:new Set(),authorize:()=>({kind:"allow"}),onUntrustedOutput:()=>{},
    ...options,
  });
  return {session,events,subagentFactory};
}
const previous=tasksFromEvents([
  {type:"run.started",runId:"r",model:main,goal:"Read both files",at:1},
  {type:"tool.proposed",runId:"r",stepId:"s",callId:"c",tool:"files_read",actionClass:"read",args:{}},
  {type:"tool.finished",runId:"r",callId:"c",output:"example",durationMs:1,ok:true},
  {type:"run.finished",runId:"r",status:"failed",detail:"",at:2},
])[0]!;
for(const {code} of LOCALES){
  it(`uses only work votes for the existing local file route with UI in ${code}`,async()=>{
    setLocale(code);
    const {session,events,subagentFactory}=setup({preferenceRows:()=>work});
    await session.start(goal,main);
    expect(subagentFactory.mock.calls.map(([id])=>id)).toEqual([b,a]);
    expect(events.find(e=>e.type==="run.started")).toMatchObject({model:main,preferredWorker:b});
    expect(tIn(code,"chatTask.preferences.description")).not.toContain("chatTask.");
  });
  it(`uses answer votes for an explicit switch in ${code}`,async()=>{
    const {session,events}=setup({latestTask:()=>previous,preferenceRows:()=>answers});
    await session.start(tIn(code,"chatTask.switchModel.command"),main);
    expect(events.find(e=>e.type==="run.started")).toMatchObject({taskId:"r",model:b});
  });
}
it("abstains for sparse, mixed, close, negative or unrelated votes",()=>{
  for(const rows of [[],answers,work.slice(1),work.slice(0,1),
    work.map(r=>({...r,up:2,down:0})),work.map(r=>({...r,primary:"vunemi:other"})),
    work.map(r=>({...r,task:"research" as const})),work.map(r=>({...r,workers:[a,b]})),
    [work[0]!,{...work[1]!,up:2,down:2}],
    [{...work[0]!,up:6,down:4},{...work[1]!,up:7,down:3}],
  ]) expect(preferenceChoice(rows,"files",[a,b],main)).toBeUndefined();
  expect(preferenceChoice(work,"files",[a,"remote:b"],main)).toBeUndefined();
});
it.each([null,2,4])("preserves the original route under pressure %s",async pressure=>{
  memory.pressure=pressure;
  const {session,subagentFactory}=setup();
  await session.start(goal,main);
  expect(subagentFactory.mock.calls[0]?.[0]).toBe(a);
});
it("keeps the original worker with low available RAM",async()=>{
  memory.gb=5;
  const {session,subagentFactory}=setup();
  await session.start(goal,main);
  expect(subagentFactory.mock.calls.map(([id])=>id)).toEqual([a]);
});
it("does not bypass a skipped default or promote a skipped alternate",async()=>{
  for(const worker of [a,b]){
    const {session,subagentFactory}=setup({skippedRoutes:()=>[routeKey(goal,main,worker)!]});
    await session.start(goal,main);
    expect(subagentFactory.mock.calls.map(([id])=>id)).toEqual(worker===a?[]:[a]);
  }
});
it("leaves the single model, manual worker and selected recovery model in control",async()=>{
  for(const child of [undefined,a]){
    const {session,subagentFactory}=setup({subagentSpec:()=>child});
    await session.start(goal,main);
    expect(subagentFactory.mock.calls[0]?.[0]).toBe(child);
  }
  const {session,events}=setup({latestTask:()=>previous});
  await session.start("Continue with another model",a);
  expect(events.find(e=>e.type==="run.started")).toMatchObject({model:a});
});
it("never applies file votes to a web route or uses an uninstalled worker",async()=>{
  const {session,subagentFactory}=setup();
  await session.start('"https://a.example/a" ve "https://b.example/b" kaynaklarını karşılaştır.',main);
  expect(subagentFactory.mock.calls[0]?.[0]).toBe(a);
  const single=setup({tableModels:()=>[a]});
  await single.session.start(goal,main);
  expect(single.subagentFactory.mock.calls.map(([id])=>id)).toEqual([a]);
});
