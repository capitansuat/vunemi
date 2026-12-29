import {it,expect,vi} from "vitest";
import {prompts} from "../../../research/stage45/prompts.js";
import {approvedTotal,stockList} from "../src/structured-check.js";
import {Subtasks} from "../src/subtask.js";
import {runAgent} from "../src/agent.js";
import {ToolRegistry} from "../src/tools.js";
import {tasksFromEvents} from "../src/tasks.js";
import type {AgentEvent} from "../src/events.js";

const data="\nSKU | stock\nA-10 | 8\nK-01 | 0\nX-34 | 67";
const inputs=[{id:"R1",tool:"files_read",text:"status,quantity\napproved,90\napproved,-7\npending,120"},
  {id:"R2",tool:"files_read",text:"quantity,status\n-2,approved"}];
const usage={promptTokens:1,completionTokens:1,ttftMs:1,tokensPerSec:1};
const result=(text:string)=>({text,usage,toolCalls:[]});
const args={id:"test",role:"analyze",question:"Compare",sources:["R1","R2"]};
for(const [lang,[chat,work]] of Object.entries(prompts)) {
  it("checks new quantities before streaming and redacting in "+lang,async()=>{
    const events:AgentEvent[]=[];
    const outcome=await runAgent({goal:chat+data,model:{id:"local",chat:async(_,send)=>{
      send({kind:"text",text:"wrong"});return result("wrong");
    }},tools:new ToolRegistry(),areas:[],shownTools:new Set(),pickAreas:async()=>[],lightChat:true,maxSteps:1,
    contextWindow:2048,signal:new AbortController().signal,emit:e=>events.push(e),requestApproval:async()=>({kind:"reject"})});
    expect(outcome.detail).toBe("- X-34 | 67\n- A-10 | 8");
    expect(events.filter(e=>e.type==="message.delta").map(e=>e.text).join("")).toBe(outcome.detail);
    expect(tasksFromEvents(events)[0]?.quality).toMatchObject({instructions:{contentCorrect:true,formatCorrect:true},satisfaction:{work:null,answer:null}});
    const sub=new Subtasks();
    for(const r of inputs)sub.remember(r.id,r.tool,r.text);
    const redact=vi.fn(async(text:string)=>text);
    const out=await sub.execute({...args,question:work},{id:"local",chat:async()=>result("bad")},new AbortController().signal,()=>{},redact);
    expect(redact).toHaveBeenCalledWith("81, R1, R2");
    expect(out.summary).toBe("81, R1, R2");
  });
}
it("rejects ambiguous, truncated or unsafe sources",()=>{
  for(const extra of ["\nA-10 | 4","\nX | 5","\n[truncated]","\nX | -1"])expect(stockList(prompts.en[0]+data+extra)).toBeUndefined();
  for(const extra of ["pending,abc","unknown,3","approved,1.2","approved,9007199254740992","approved,9007199254740990","[truncated]"]) {
    expect(approvedTotal(prompts.en[1]!,[inputs[0]!,{...inputs[0]!,id:"R2",text:inputs[0]!.text+"\n"+extra}])).toBeUndefined();
  }
});
it.each(["vunemi:backup","remote","vunemi:small"])("limits retry to distinct local backup %s",async id=>{
  const sub=new Subtasks();
  sub.remember("R1","files_read","SKU-44");
  sub.remember("R2","files_read","SKU-99");
  const chat=vi.fn(async()=>result("SKU-44 SKU-99"));
  const meter=vi.fn();
  const out=await sub.execute(args,{id:"vunemi:small",chat:async()=>result("SKU-44")},new AbortController().signal,meter,async x=>x,undefined,undefined,{id,chat});
  const retry=id==="vunemi:backup";
  expect(chat).toHaveBeenCalledTimes(retry?1:0);
  expect(meter).toHaveBeenCalledTimes(retry?2:1);
  expect(out.checkSources).toEqual(retry?undefined:["R2"]);
});
it("accepts equivalent requests but leaves additional constraints to the normal path",()=>{
  expect(stockList("List only in-stock products in descending stock as 2 bullets, one code and quantity per line."+data)).toBe("- X-34 | 67\n- A-10 | 8");
  expect(approvedTotal("Add approved quantities from both sources. Exclude pending items. Return only total and source IDs.",inputs)).toBe("81, R1, R2");
  for (const [chat,work] of Object.values(prompts)) {
    expect(stockList(chat+" Format JSON."+data)).toBeUndefined();
    expect(approvedTotal(work+" Exclude negatives.",inputs)).toBeUndefined();
  }
});
it.each(["incomplete","exception","tool","cancel"])("does not accept invalid backup or bypass cancellation (%s)",async mode=>{
  const sub=new Subtasks();
  sub.remember("R1","files_read","SKU-44");
  sub.remember("R2","files_read","SKU-99");
  const stop=new AbortController();
  const worker={id:"vunemi:worker",chat:async()=>result("SKU-44")};
  const backup={id:"vunemi:backup",chat:async()=>{
    if(mode==="exception")throw Error("unavailable");
    if(mode==="cancel")stop.abort();
    if(mode==="tool")return {...result("SKU-44 SKU-99"),toolCalls:[{id:"c",name:"files_write",argumentsText:"{}"}]};
    return result("no ids");
  }};
  const call=sub.execute(args,worker,stop.signal,()=>{},async x=>x,undefined,undefined,backup);
  if(mode==="cancel")await expect(call).rejects.toThrow();
  else expect(await call).toMatchObject({summary:"SKU-44",checkSources:["R2"],serialRetry:true});
});
