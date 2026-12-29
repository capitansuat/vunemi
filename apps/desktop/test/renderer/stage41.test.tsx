import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LOCALES, setLocale, t } from "@vunemi/i18n";
import { tasksFromEvents, type AgentEvent } from "@vunemi/agent-core";
import { useStore } from "../../src/renderer/src/store.js";
import { Turn } from "../../src/renderer/src/components/Turn.js";
import { foldEvent, type RunView } from "../../src/renderer/src/lib/fold.js";
vi.hoisted(()=>vi.stubGlobal("localStorage",{getItem:()=>null,setItem:()=>{},removeItem:()=>{}}));

const save=vi.fn(async (..._args: unknown[])=>{});
function fixture(work=true) {
  const events:AgentEvent[]=[
    {type:"run.started",runId:"r",model:"local",goal:"Summarize",at:1},
    {type:"step.started",runId:"r",stepId:"s",index:0,at:2},
  ];
  if(work)events.push(
    {type:"tool.proposed",runId:"r",stepId:"s",tool:"file_read",callId:"a",args:{},actionClass:"read"},
    {type:"tool.finished",runId:"r",callId:"a",output:"data",ok:true,durationMs:1},
    {type:"step.started",runId:"r",stepId:"s2",index:1,at:3});
  events.push({type:"message.delta",stepId:work?"s2":"s",runId:"r",text:"Answer"},
    {type:"run.finished",runId:"r",status:"done",detail:"Answer",at:4});
  useStore.setState({sessions:{current:"session",sessions:[],projects:[]},running:false,
    runs:events.reduce(foldEvent,[] as RunView[]),tasks:tasksFromEvents(events)});
}
function html(){
  const {runs,tasks}=useStore.getState();
  return renderToStaticMarkup(<Turn run={runs[0]!} task={tasks[0]} />);
}
beforeEach(()=>{
  save.mockClear();
  vi.stubGlobal("window",{vunemi:{rateRun:save}});
  fixture();
});
afterEach(()=>vi.unstubAllGlobals());
for(const {code} of LOCALES)it(`rates the work and answer independently in ${code}`,async()=>{
  setLocale(code);
  const {rateRun}=useStore.getState();
  const initial=html();
  for(const target of ["work","answer"] as const)for(const value of ["up","down"] as const){
    const label=t(`chatTask.feedback.${target}`)+" · "+t(`chatTask.feedback.${value}`);
    expect(label).not.toContain("chatTask.");
    expect(initial).toContain(label);
  }
  await rateRun("session","r","work","up");
  await rateRun("session","r","answer","down");
  expect(html().match(/aria-pressed="true"/g)).toHaveLength(2);
  expect(html()).toContain(t("chatTask.feedback.remove"));
  expect(useStore.getState().tasks[0]?.quality?.satisfaction).toEqual({work:"up",answer:"down"});
  await rateRun("session","r","work",null);
  expect(useStore.getState().runs[0]?.satisfaction).toEqual({work:null,answer:"down"});
  expect(save).toHaveBeenLastCalledWith("session","r","work",null);
  fixture(false);
  expect(html()).not.toContain(t("chatTask.feedback.work")+" · ");
  expect(html()).toContain(t("chatTask.feedback.answer")+" · ");
});
it("does not show an unsaved rating on an IPC error",async()=>{
  save.mockRejectedValueOnce(Error("disk full"));
  await expect(useStore.getState().rateRun("session","r","work","down")).rejects.toThrow();
  expect(useStore.getState().tasks[0]?.quality?.satisfaction.work).toBeNull();
});
it("ignores late responses after navigation",async()=>{
  const pending=useStore.getState().rateRun("session","r","work","up");
  useStore.setState({sessions:{current:"new",sessions:[],projects:[]}});
  await pending;
  expect(useStore.getState().runs[0]?.satisfaction).toBeUndefined();
});
