import {expect,it,vi} from "vitest";
import {runAgent,ToolRegistry,DelegationHistory,type ChatModel,type AgentEvent} from "../src/index.js";
import {preparedSource} from "../src/independent.js";
import {answerIssue} from "../src/answer-check.js";
import {worthDelegating} from "../src/delegation.js";

it("projects only the supported status filter without altering original data",()=>{
  const source={id:"one",tool:"read",text:"example.csv\nitem,status,kg\nX1,draft,123\nX2,approved,42"};
  const q="Analyze each file independently. Extract the approved row only.";
  expect(preparedSource(source,q).text).toBe("example.csv\nitem,status,kg\nX2,approved,42");
  expect(source.text).toContain("draft");
  for(const ambiguous of ["Compare all rows",q+" Also list drafts.","Do not extract the approved row only.","Extract draft or approved rows only."])
    expect(preparedSource(source,ambiguous)).toBe(source);
  for(const bad of ['"X"', "X1,approved,3", "Z3,draft,bad"]){
    const input={...source,text:source.text+"\n"+bad};
    expect(preparedSource(input,q)).toBe(input);
  }
});

it("uses pair history for scheduling and skips discretionary analysis on a lookup",()=>{
  const h=new DelegationHistory();
  const stats=()=>h.stats("main","child");
  expect(worthDelegating("Analyze notes and return only the last id",12,5000,stats())).toBe(false);
  expect(worthDelegating("Delegate and return only the last id",12,5000,stats())).toBe(true);
  for(let i=0;i<2;i++)h.record("main","child",11000,false);
  expect(worthDelegating("Collect items",12,3500,stats())).toBe(false);
  h.record("main","child",11000,false);
  expect(h.allowOverlap("main","child")).toBe(false);
  expect(h.allowOverlap("other","child")).toBe(true);
  for(let i=0;i<8;i++)h.record("main","child",800,false);
  expect(h.allowOverlap("main","child")).toBe(true);
});

it("detects missing results and malformed explicitly requested output",()=>{
  expect(answerIssue("Report","Görevi tamamlayacağım.")).toBeTruthy();
  expect(answerIssue("Report","I'll complete the task.")).toBeTruthy();
  expect(answerIssue("CSV report with header a,b","a,b\n1")).toBeTruthy();
  expect(answerIssue("CSV report with header a,b","a,b\n1,2")).toBeUndefined();
  expect(answerIssue("Last line: FINAL then numbers","FINAL,7")).toBeTruthy();
  expect(answerIssue("Last line: FINAL then numbers","FINAL 7")).toBeUndefined();
  expect(answerIssue("Summary","I'll complete the task. Findings follow.")).toBeUndefined();
});

it.each(["correct","promise","call"])("bounds read-only answer repair with %s",async mode=>{
 const events:AgentEvent[]=[];
 const lookup=vi.fn(async()=>"42");
 const tools=new ToolRegistry().register({name:"lookup",description:"read",actionClass:"read",
   parameters:{type:"object",properties:{}},run:lookup});
 let n=0;
 const toolsOffered:number[]=[];
 const model:ChatModel={id:"main",chat:async(req,cb)=>{
   toolsOffered.push(req.tools.length);
   n++;
   const call=n===1 || (n>2 && mode==="call");
   const text=call?"":n>2 && mode==="correct"?"42":"I'll complete the task.";
   if(text)cb({kind:"text",text});
   return {usage:{promptTokens:40,completionTokens:6,ttftMs:2,tokensPerSec:3},text,
    toolCalls:call?[{id:"r"+n,name:"lookup",argumentsText:"{}"}]:[]};
 }};
 const result=await runAgent({model,tools,goal:"Read the record and return the result",emit:e=>events.push(e),requestApproval:async()=>({kind:"reject"})});
 expect(result.status).toBe(mode==="correct"?"done":"failed");
 expect(lookup).toHaveBeenCalledTimes(1);
 expect(toolsOffered.slice(2)).toEqual(mode==="promise"?[0,0]:[0]);
 expect(events.some(e=>e.type==="message.delta"&&e.text.includes("complete the task"))).toBe(false);
});

it("rejects an annotated response when the user requested space-separated identifiers",()=>{
  const goal="Return only the flags in batch order separated by spaces.";
  expect(answerIssue(goal,"Here are the results:\n**PINE-47 MINT-29**\n- Batch 3: PINE-47")).toBeTruthy();
  expect(answerIssue(goal,"PINE-47 MINT-29 JADE-64 SAGE-85")).toBeUndefined();
  expect(answerIssue("Explain the flags","Here are the results:\n- PINE-47")).toBeUndefined();
});
