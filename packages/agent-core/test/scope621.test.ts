import {expect,it} from "vitest";
import {pairIssue, scopedEvidence} from "../src/page-observations.js";

const table="| Unit | Total |\n| --- | --- |\n| North | 312 |\n| East | 297 |";
const page=table+"\n\n- [North](https://example.org/n) 5 | 4 [West](https://example.org/w)";
it("separates a direct comparison from unrelated table values even in one paragraph",()=>{
  expect(pairIssue("North: which side leads?", "North 312, East 297. West is the actual counterpart.",page)).toContain("counterparts");
  expect(pairIssue("Compare North and East", "North 312, East 297. West is also shown.",page)).toBeUndefined();
  expect(pairIssue("North: which side leads?", "North 312. West 4. East is unrelated.",page)).toBeUndefined();
});
const detail="## North devices\n\nSensor Z 14 kWh\n\nNorth archive\n\n| Date | kWh |\n| --- | --- |\n| June | 0 |";
it.each(["Z tüketimi","Sensor Z","Z の値","Z 的读数","Z Messung","Z consumo","Z relevé","датчик Z","Z 값"])("keeps local identifiers apart from group observations: %s",goal=>{
 const data=scopedEvidence(goal,detail);
 expect(data).toBeDefined();
 expect(JSON.parse(data!).details).toEqual([["## North devices","Sensor Z 14 kWh"]]);
 expect(JSON.parse(data!).tables).toEqual([[["North archive"],[["Date","June"],["kWh","0"]]]]);
});
it("supports multiple periods without moving observations between them",()=>{
 const data=JSON.parse(scopedEvidence("Z", detail+"\n\n## July\n\nSensor Z 9 kWh")!);
 expect(data.details[1]).toEqual(["## July","Sensor Z 9 kWh"]);
});
it("avoids incidental matches, malformed rows and oversized context",()=>{
 expect(scopedEvidence("Zone",detail)).toBeUndefined();
 expect(scopedEvidence("Z",detail.replace("June | 0","June |"))).toBeUndefined();
 expect(scopedEvidence("Z",detail.replace("Z 14","Z "+"a".repeat(400)+" 14"))).toBeUndefined();
 expect(scopedEvidence("Z",detail.replace("14","none"))).toBeUndefined();
});

it("rejects a new pairing invented from adjacent entries, including in an aside",()=>{
  const answer="North – West, status unknown.\n\nAnother pair (North–East).";
  expect(pairIssue("Compare North to its partner",answer,page)).toContain("counterparts");
  expect(pairIssue("North and East, compare all", answer,page)).toBeUndefined();
  expect(pairIssue("North", "North – West. East: 297", page)).toBeUndefined();
  expect(pairIssue("North", "North – West. North–Eastern region", page)).toBeUndefined();
});

import {runAgent,ToolRegistry,type ChatModel,type AgentEvent} from "../src/index.js";
import {taskProgressTool} from "../src/tasks.js";
it.each(["progress","read","invalid"])("limits page correction to verified plan progress: %s",async mode=>{
  let turn=0, reads=0;
  const events:AgentEvent[]=[];
  const tools=new ToolRegistry().register(taskProgressTool()).register({name:"page_read",description:"Read the page",actionClass:"read",parameters:{type:"object",properties:{}},run:async()=>{reads++;return page;}});
  const offered:string[][]=[];
  const model:ChatModel={id:"test",chat:async(req,cb)=>{
    offered.push(req.tools.map(t=>t.name));
    const n=turn++;
    const text=n===0?"1. Read North values\n2. Identify the partner":n===2?"North vs West. Another pair (North–East).":n>=4?"North 312. West is the partner.":"";
    const toolCalls=n===1 || (n===3 && mode==="read")?[{id:"r"+n,name:"page_read",argumentsText:"{}"}]:n===3?[1,2].map(step=>({id:"p"+step,name:"task_update",argumentsText:JSON.stringify({step,status:"completed",evidenceCallIds:[mode==="invalid"?"missing":"r1"]})})):[];
    if(text)cb({kind:"text",text});
    return {text,toolCalls,usage:{promptTokens:20,completionTokens:10,ttftMs:1,tokensPerSec:1}};
  }};
  const result=await runAgent({goal:"Read North and identify its partner",openPage:{title:"Units",url:"https://example.org/"},model,tools,emit:e=>events.push(e),requestApproval:async()=>({kind:"approve"}),requestPlanApproval:async steps=>({kind:"go",steps})});
  expect(offered[3]).toEqual(["task_update"]);
  expect(reads).toBe(1);
  expect(result.status).toBe(mode==="progress"?"done":"failed");
  expect(events.filter(e=>e.type==="task.progress"&&e.status==="completed")).toHaveLength(mode==="progress"?2:0);
  if(mode==="progress")expect(offered[4]).toEqual([]);
});
