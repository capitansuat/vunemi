import { expect, it } from "vitest";
import { LOCALES, tIn, type Locale } from "@vunemi/i18n";
import { tasksFromEvents, ToolRegistry, type ChatModel, type AgentEvent } from "@vunemi/agent-core";
import { AgentSession } from "../../src/main/session.js";

const commands = {
  tr:"Kaldığın yerden devam et!", en:"Resume.", de:"Mach weiter!", fr:"Continuez",
  it:"Continua", es:"Continúa", pt:"Prossiga", ru:"Продолжай", zh:"继续。", ja:"続けて！", ko:"계속해",
} satisfies Record<Locale,string>;

const usage={promptTokens:10,completionTokens:3,ttftMs:1,tokensPerSec:1};
for (const {code} of LOCALES) for (const switchModel of [false,true]) it(`recovers a failed session without duplicate effects in ${code}, switch model = ${switchModel}`, async () => {
  const events: AgentEvent[]=[];
  const applied:number[]=[];

  const tools=new ToolRegistry().register({
    name:"apply_change",description:"record an item",actionClass:"write-local",
    parameters:{type:"object",properties:{item:{type:"number"},count:{type:"number"}}},
    run:async({item}:{item:number})=>{applied.push(item);return "Recorded";},
  });
  let turn=0, snapshot="";
  const model:ChatModel={id:"test",contextWindow:async()=>65536,chat:async req=>{
    turn++;
    if(turn===2)throw Error("private failure detail");
    if(turn===3)snapshot=JSON.stringify(req.messages);
    const argumentsText=turn===1?'{"count":1,"item":1}':turn===3?'{"item":1,"count":1}':'{"item":2,"count":1}';
    return {usage,text:turn>4?"Both items recorded.":"",toolCalls:turn>4?[]:[
      {name:"apply_change",id:"c"+turn,argumentsText},
    ]};
  }};
  const called:string[]=[];
  const session=new AgentSession({modelFactory:id=>({...model,id,chat:(req,stream)=>{
      called.push(id);
      return model.chat(req,stream);
    }}),recoveryModels:()=>["vunemi:main","vunemi:other"], tools, emit:e=>{
      events.push(e);
      if(e.type==="approval.required")queueMicrotask(()=>session.resolveApproval(e.callId,{kind:"approve"},
        {runId:e.runId,requestId:e.requestId!}));
    },
    latestTask:()=>tasksFromEvents(events).at(-1), grants:new Set(),onUntrustedOutput:()=>{},
    authorize:()=>({kind:"allow"})});
  expect(await session.start("Record two items","vunemi:main")).toBe("failed");
  expect(applied).toEqual([1]);
  const command=switchModel?tIn(code,"chatTask.switchModel.command"):commands[code];
  expect(await session.start(command,"vunemi:main")).toBe("done");
  const expected=switchModel?"vunemi:other":"vunemi:main";
  expect(called).toEqual(["vunemi:main","vunemi:main",expected,expected,expected]);
  const tasks=tasksFromEvents(events);
  expect(tasks).toHaveLength(1);
  expect(tasks[0]?.modelHistory).toEqual(["vunemi:main",expected]);
  expect(tasks[0]?.runIds).toHaveLength(2);
  expect(tasks[0]?.operations.map(o=>o.status)).toEqual(["completed","failed","completed"]);
  expect(applied).toEqual([1,2]);
  expect(events.filter(e=>e.type==="approval.required")).toMatchObject([{callId:"c4"}]);
  expect(snapshot).toContain("Record two items");
  expect(snapshot).toContain("c1");
  expect(snapshot).not.toContain("private failure detail");
});
