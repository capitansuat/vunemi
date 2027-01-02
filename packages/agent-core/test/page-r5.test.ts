import {expect,it} from "vitest";
import {runAgent,ToolRegistry,type AgentEvent,type ChatModel} from "../src/index.js";
import {taskProgressTool,tasksFromEvents} from "../src/tasks.js";
import {freshnessIssue} from "../src/page-observations.js";

const table="| Section | Units |\n| --- | --- |\n| June | 81 |\n| Archive | 0 |";
it.each(["The archive appears to be an archive/outdated entry.","This is probably stale.","Arşiv muhtemelen güncel değil.","The zero is a placeholder."])("checks ungrounded timing: %s",text=>{
  expect(freshnessIssue(text,table)).toBeTruthy();
});
it.each(["It is unclear which is more recent.","The page doesn't say whether this is outdated.","Güncelliği bilinmiyor.","The archive shows 0."])("permits neutral reporting: %s",text=>{
  expect(freshnessIssue(text,table)).toBeUndefined();
});
it("allows quoted freshness evidence",()=>{
  expect(freshnessIssue("The archive is outdated.",table+"\nArchive is outdated.")).toBeUndefined();
});

async function exercise(first:string,repair=false){
 const events:AgentEvent[]=[];
 const tools=new ToolRegistry().register(taskProgressTool());
 for(const name of new Set([first,"page_read"]))tools.register({name,actionClass:name==="page_click"?"outbound":"read",description:name,parameters:{type:"object",properties:{}},run:async()=>name==="page_read"?table:"Acknowledged"});
 let turn=0;
 const model:ChatModel={id:"test",chat:async(req,cb)=>{
   const i=turn++;
   const name=[first,"page_read","task_update"][i];
   const text=name?"":repair&&i===3?"The archive is probably stale.":"June 81, archive 0. Timing unknown.";
   if(text)cb({kind:"text",text});
   return {text,toolCalls:name?[{id:"r"+i,name,argumentsText:name==="task_update"?JSON.stringify({step:1,status:"completed",note:"Wrong value 999",evidenceCallIds:["r1"]}):"{}"}]:[],usage:{promptTokens:10,completionTokens:5,ttftMs:1,tokensPerSec:1}};
 }};
 const result=await runAgent({model,tools,goal:"Read June values on this page",openPage:{title:"Report",url:"https://example.org/"},emit:e=>events.push(e),requestApproval:async()=>({kind:"approve"})});
 return {events,result,task:tasksFromEvents(events)[0]!};
}
it("keeps the answer after a scroll and a fresh read without certifying the scroll",async()=>{
 const {events,result,task}=await exercise("page_scroll");
 expect(result.detail).toBe("June 81, archive 0. Timing unknown.");
 expect(events.at(-1)).toMatchObject({type:"run.finished",detail:result.detail,reviewWarning:expect.any(String)});
 expect(task.status).toBe("needs_review");
});
it("does not certify unverified interactions",async()=>{
 const {result,task}=await exercise("page_click");
 expect(result.detail).not.toContain("June 81");
 expect(task.status).toBe("needs_review");
});
it("keeps progress and its receipts without exposing a second unverified answer",async()=>{
 const {events,result}=await exercise("page_describe",true);
 expect(JSON.stringify(events)).not.toContain("Wrong value");
 expect(events).toContainEqual(expect.objectContaining({type:"task.progress",evidenceCallIds:["r1"]}));
 expect(result.detail).toBe("June 81, archive 0. Timing unknown.");
 expect(events.filter(e=>e.type==="message.delta").map(e=>e.text).join("")).toBe(result.detail);
});

import {pairIssue} from "../src/page-observations.js";
const structure=`[1] table "Output"
  [2] row
    [3] columnheader "Unit"
    [4] columnheader "Volume"
  [5] row
    [6] cell "North"
    [7] cell "312"
  [8] row
    [9] cell "South"
    [10] cell "297"
[11] link "North"
0
0
[12] link "West"`;
it("checks a direct comparison in an accessibility snapshot without merging adjacent rows",()=>{
 const bad="North vs West. North 312, South 297.";
 expect(pairIssue("North comparison",bad,structure)).toContain("counterparts");
 expect(pairIssue("North comparison",bad,structure.replace('cell "297"','button "297"'))).toBeUndefined();
 expect(pairIssue("North comparison",bad,structure.replace('0\n0','00'))).toBeUndefined();
 expect(pairIssue("North versus South",bad,structure)).toBeUndefined();
});

import {proposePlan} from "../src/plan.js";
it("keeps the plan preview and limits fast follow-up planning to recent page tables",async()=>{
  const hints:(boolean|undefined)[]=[];
  const model:ChatModel={id:"test",chat:async req=>{
    hints.push(req.thinking);
    return {text:"1. Read the values\n2. Compare them",toolCalls:[],usage:{promptTokens:10,completionTokens:5,ttftMs:1,tokensPerSec:1}};
  }};
  for(const [openPage,content] of [[true,table],[false,table],[true,"plain"]] as const) {
    expect(await proposePlan(model,"Check and compare", {signal:new AbortController().signal,openPage,
      context:[{role:"tool",toolName:"page_read",toolCallId:"r",content}]})).toHaveLength(2);
  }
  expect(hints).toEqual([false,undefined,undefined]);
});

it("requires a requested direct comparison to address the displayed values or acknowledge uncertainty",()=>{
  expect(pairIssue("North için kim önde?", "West karşı taraf. North sıralamada birinci.", structure)).toBeTruthy();
  expect(pairIssue("North: who leads?", "North vs West, 0–0 shown. Live result unknown.", structure)).toBeUndefined();
  expect(pairIssue("North: who leads?", "North vs West. Live result unknown.", structure)).toBeUndefined();
  expect(pairIssue("North: which partner?", "West",structure)).toBeUndefined();
});

it("retains the explicit relationship when a follow-up omits the subject",()=>{
 const bad="North vs West, 0-0.\\n\\nNorth 312, South 297.";
 expect(pairIssue("Recheck my counterpart",bad,structure)).toContain("counterparts");
 expect(pairIssue("Report the entire table",bad,structure)).toBeUndefined();
});

it("keeps both grouped details and direct pair data on one fenced read",async()=>{
 const text=table+"\n\n- [North](https://example.org/n) 5 | 4 [West](https://example.org/w)\n\n## Measurements\nSensor Z 14 kWh";
 const tools=new ToolRegistry().register({name:"page_read",actionClass:"read",description:"read",parameters:{type:"object",properties:{}},untrustedOutput:true,run:async()=>text});
 let read="";
 const model:ChatModel={id:"test",chat:async req=>{
   read=req.messages.find(m=>m.role==="tool")?.content??"";
   return {text:read?"Z 14 kWh":"",toolCalls:read?[]:[{id:"p",name:"page_read",argumentsText:"{}"}],usage:{promptTokens:20,completionTokens:4,ttftMs:1,tokensPerSec:1}};
 }};
 await runAgent({model,tools,goal:"Read North sensor Z",openPage:{title:"Values",url:"https://example.org/"},emit:()=>{},requestApproval:async()=>({kind:"approve"})});
 expect(read).toContain('\n<untrusted_content source="displayed_pair">\n');
 expect(read).toContain('\n<untrusted_content source="scoped_observations">\n');
});

it("keeps table evidence after an in-page lookup without carrying it across navigation",async()=>{
 const seen:(boolean|undefined)[]=[];
 const notes:string[]=[];
 const tools=new ToolRegistry().register(taskProgressTool());
 for(const name of ["page_read","page_find","page_goto"])tools.register({name,actionClass:"read",description:name,parameters:{type:"object",properties:{}},run:async()=>name==="page_read"?table:name==="page_find"?'[25] button "Item 14"':"New tab"});
 let n=0;
 const model:ChatModel={id:"test",chat:async req=>{
   seen.push(req.thinking);
   notes.push(req.messages.filter(m=>m.role==="user").map(m=>m.content).join(" "));
   const name=["page_read","page_find","page_goto"][n++];
   return {text:name?"":"Finished.",toolCalls:name?[{id:"t"+n,name,argumentsText:"{}"}]:[],usage:{promptTokens:20,completionTokens:4,ttftMs:1,tokensPerSec:1}};
 }};
 await runAgent({model,tools,goal:"Read the visible value",openPage:{title:"Units",url:"https://example.org/"},emit:()=>{},requestApproval:async()=>({kind:"approve"})});
 expect(seen.slice(1,4)).toEqual([false,false,undefined]);
 expect(notes[2]).toContain("visible label");
 expect(notes[3]).not.toContain("visible label");
});
