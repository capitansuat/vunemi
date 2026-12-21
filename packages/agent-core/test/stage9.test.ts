import {it,expect} from "vitest";
import {conflictingClaims,DelegationHistory,worthDelegating} from "../src/delegation.js";
import {runAgent,ToolRegistry,type ChatModel} from "../src/index.js";
import {Subtasks} from "../src/subtask.js";

const usage={promptTokens:12,completionTokens:6,ttftMs:2,tokensPerSec:3};
const measures=[
  {id:"a",text:'{"id":"west","value":12,"unit":"kg"}'},
  {id:"b",text:'{"id":"east","value":5,"unit":"kg"}'},
];
it("checks attribution, direction and units without treating free text as evidence",()=>{
  expect(conflictingClaims(measures,"west: 12 kg\neast: 5 kg\nwest > east")).toEqual([]);
  expect(conflictingClaims(measures,"west: 5 kg\neast: 12 kg")).toEqual(["a","b"]);
  expect(conflictingClaims(measures,"east is greater than west")).toEqual(["b","a"]);
  expect(conflictingClaims(measures,"east: 5 g")).toEqual(["b"]);
  expect(conflictingClaims(measures,"No comparison possible.")).toEqual([]);
});
it("flags a swapped assignment even when every identifier was present",async()=>{
  const pool=new Subtasks();
  pool.remember("a","read",'{"batch":2,"flag":null}');
  pool.remember("b","read",'{"batch":3,"flag":"AA-10"}');
  const result=await pool.execute({id:"extract",role:"analyze",sources:["a","b"],question:"extract flags"},
    {id:"child",chat:async()=>({text:"Batch 2: AA-10\nBatch 3: null",usage,toolCalls:[]})},
    new AbortController().signal,()=>{},async x=>x);
  expect(result.checkSources).toEqual(["a","b"]);
});
it("bounds measurements per pair and allows recovery",()=>{
  const h=new DelegationHistory();
  for(let i=0;i<3;i++)h.record("a","b",200,true);
  expect(worthDelegating("compare",8,50,h.stats("a","b"))).toBe(false);
  expect(worthDelegating("compare",8,50,h.stats("b","a"))).toBe(true);
  expect(worthDelegating("alt ajan kullan",2,5,h.stats("a","b"))).toBe(true);
  expect(worthDelegating("compare",2,6000,h.stats("a","b"))).toBe(true);
  for(let i=0;i<9;i++)h.record("a","b",100,false);
  expect(h.stats("a","b")).toEqual({count:8,meanMs:100,reviews:0});
  for(let i=0;i<16;i++)h.record("a",String(i),100,false);
  expect(h.stats("a","b").count).toBe(0);
});
it.each([["Collect items",false,false],["Compare items",false,true],["Compare items",true,false],["Delegate items",true,true]] as const)(
 "offers optional analysis for %s (slow history %s)",async(goal,slow,offer)=>{
  const history=new DelegationHistory();
  if(slow)for(let i=0;i<3;i++)history.record("main","child",12000,false);
  let n=0;
  const offered:boolean[]=[];
  const model:ChatModel={id:"main",chat:async req=>{
    n++;
    offered.push(req.tools.some(t=>t.name==="task_delegate"));
    const call=n<=12 ? {id:"r"+n,name:"lookup",argumentsText:JSON.stringify({page:n})} :
      n===13 && offered.at(-1) ? {id:"c",name:"task_delegate",argumentsText:JSON.stringify({id:"result",role:"analyze",sources:["r1","r2"],question:"Compare"})} : null;
    return {usage,text:call?"":"Done",toolCalls:call?[call]:[]};
  }};
  const tools=new ToolRegistry().register({name:"lookup",actionClass:"read",description:"read",
    parameters:{type:"object",properties:{page:{type:"number"}}},run:async()=>"item"});
  await runAgent({model,tools,subtasks:"auto",goal,delegationHistory:history,requestApproval:async()=>({kind:"reject"}),emit:()=>{},
    subagentModel:{id:"child",chat:async()=>({usage,text:"Compared",toolCalls:[]})}});
  expect(offered[8]).toBe(offer);
  expect(offered[12]).toBe(!slow||offer);
  expect(history.stats("main","child").count).toBe((slow?3:0)+Number(!slow||offer));
});
