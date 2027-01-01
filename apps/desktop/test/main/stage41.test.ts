import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { taskResumeContext, type AgentEvent } from "@vunemi/agent-core";
import { SessionStore } from "../../src/main/sessions.js";

let dir: string;
let store: SessionStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(),"vunemi-feedback-"));
  store = new SessionStore(dir);
});
afterEach(() => rmSync(dir,{force:true,recursive:true}));

function record(work=true) {
  const events:AgentEvent[]=[
    {type:"run.started",runId:"r",goal:"Summarize",model:"main",at:1},
    {type:"step.started",runId:"r",stepId:"s",index:0,at:2},
  ];
  if(work) events.push(
    {type:"tool.proposed",runId:"r",stepId:"s",callId:"c",tool:"file_read",actionClass:"read",args:{}},
    {type:"tool.finished",runId:"r",callId:"c",ok:true,output:"content",durationMs:1},
  );
  events.push({type:"message.delta",runId:"r",stepId:"s",text:"Answer"},
    {type:"run.finished",runId:"r",detail:"Answer",status:"done",at:3});
  for (const event of events) store.record(event);
  store.setHistory([{role:"assistant",content:"Answer"}]);
  return store.currentId;
}
it("survives a cold reopen without changing technical checks, history or the resume prompt",()=>{
  const id=record();
  const before=store.tasks()[0]!;
  store.rateRun(id,"r","work","up");
  store.rateRun(id,"r","answer","down");
  const expected={work:"up",answer:"down"};
  expect(store.tasks()[0]?.quality?.satisfaction).toEqual(expected);
  const other=new SessionStore(dir);
  const {events,history}=other.open(id);
  expect(history).toEqual([{role:"assistant",content:"Answer"}]);
  expect(events.at(-1)).toMatchObject({satisfaction:expected});
  const after=other.tasks()[0]!;
  expect(after.quality).toEqual({...before.quality,satisfaction:expected});
  expect(taskResumeContext(after)).toEqual(taskResumeContext(before));
  other.rateRun(id,"r","answer","up");
  other.rateRun(id,"r","work",null);
  expect(other.tasks()[0]?.quality?.satisfaction).toEqual({work:null,answer:"up"});
  other.rateRun(id,"r","answer",null);
  expect(other.open(id).events.at(-1)).not.toHaveProperty("satisfaction");
});
it("keeps a prior vote on its own run after resuming",()=>{
  const id=record();
  store.rateRun(id,"r","work","up");
  store.record({type:"run.started",runId:"next",taskId:"r",goal:"Continue",model:"second",at:4});
  expect(()=>store.rateRun(id,"r","answer","down")).toThrow();
  store.record({type:"run.finished",runId:"next",status:"failed",detail:"failure",at:5});
  store.rateRun(id,"r","answer","down");
  expect(store.tasks()[0]?.quality?.satisfaction).toEqual({work:null,answer:null});
  expect(()=>store.rateRun(id,"next","answer","up")).toThrow();
  expect(store.open(id).events.find(e=>e.type==="run.finished")).toMatchObject({satisfaction:{work:"up",answer:"down"}});
});
it("rejects invalid scopes, values, stale sessions and missing results",()=>{
  const id=record(false);
  for(const args of [[id,"r","work","up"],[id,"r","answer","yes"],[id,"r","__proto__","down"],[id,"other","answer","down"]])
    expect(()=>store.rateRun(...args as [string,string,string,string])).toThrow();
  store.create();
  expect(()=>store.rateRun(id,"r","answer","down")).toThrow();
  expect(store.open(id).events.at(-1)).not.toHaveProperty("satisfaction");
});
it("does not accept votes supplied by the agent",()=>{
  store.record({type:"run.started",runId:"r",goal:"hello",model:"m",at:0});
  store.record({type:"run.finished",runId:"r",status:"done",detail:"ok",at:1,satisfaction:{work:"up",answer:"up"}});
  expect(store.tasks()[0]?.quality?.satisfaction).toEqual({work:null,answer:null});
});
it("keeps the last saved votes if the atomic write fails",()=>{
  const id=record();
  store.rateRun(id,"r","answer","up");
  vi.spyOn(store as any,"write").mockImplementationOnce(()=>{throw Error("disk full");});
  expect(()=>store.rateRun(id,"r","answer","down")).toThrow("disk full");
  expect(store.tasks()[0]?.quality?.satisfaction.answer).toBe("up");
  expect(store.peek(id)?.events.at(-1)).toMatchObject({satisfaction:{answer:"up"}});
});

it("resets only one routing role across restart, retaining votes and allowing new feedback",()=>{
 const id=record();
 store.rateRun(id,"r","work","up");
 store.rateRun(id,"r","answer","down");
 expect(store.resetPreference("answer").map(r=>r.target)).toEqual(["work"]);
 const reopened=new SessionStore(dir);
 expect(reopened.preferenceMemory().map(r=>r.target)).toEqual(["work"]);
 expect(reopened.open(id).events.find(e=>e.type==="run.finished")).toMatchObject({satisfaction:{answer:"down",work:"up"}});
 reopened.rateRun(id,"r","answer","up");
 expect(reopened.resetPreference("work")).toMatchObject([{target:"answer",up:1}]);
 expect(new SessionStore(dir).preferenceMemory()).toMatchObject([{target:"answer",up:1}]);
 expect(()=>reopened.resetPreference("all")).toThrow();
});
