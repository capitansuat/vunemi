import {it,expect,vi} from "vitest";
import {runAgent,ToolRegistry,taskProgressTool,type AgentEvent,type RunOptions} from "../src/index.js";
import {validOrder,checkedAnswer,dateIssue,evidenceInputs,synthesize} from "../src/evidence-plan.js";

const goal='Compare "/Data/a.txt" and "/Data/b.txt" and give both figures.';
const docs=["Ready: 38. Due Tuesday.","Waiting: 7. No date confirmed."];
const valid={answer:"Ready: 38. Waiting: 7.",quotes:docs};

function setup(){
  const tools=new ToolRegistry().register(taskProgressTool(),"core");
  const run=vi.fn(async(args:Record<string,unknown>)=>docs[args.path==="/Data/a.txt"?0:1]!);
  tools.register({name:"files_read",description:"read",actionClass:"read",untrustedOutput:true,
    parameters:{type:"object",properties:{path:{type:"string"}},required:["path"]},run},"files:read");
  const events:AgentEvent[]=[];
  const queue:unknown[]=[{steps:[1,2]},{sources:[1,2],answer:"Ready: 99."},{answer:valid.answer,sources:[1,2]}];
  const chat=vi.fn(async()=>({text:JSON.stringify(queue.shift()),toolCalls:[],usage:{promptTokens:10,completionTokens:10,ttftMs:null,tokensPerSec:null},finishReason:"stop" as const}));
  const opts:RunOptions={tools,goal,model:{id:"local",chat},automaticOutputChecks:true,
    emit:e=>events.push(e),requestApproval:async()=>({kind:"approve"}),
    requestPlanApproval:async steps=>({kind:"go",steps})};
  return {opts,run,events,chat,queue};
}
it("binds only complete permutations",()=>{
  expect(validOrder({steps:[2,1]},2)).toEqual([1,0]);
  for(const plan of [{steps:[2,2]},{steps:[1]},{steps:[0,1]},{steps:[1,2],path:"/tmp"},{steps:[1,"2"]}])
    expect(validOrder(plan,2)).toBeUndefined();
});
it("declines writes, duplicate, hidden, relative and unknown inputs",()=>{
  const {opts}=setup();
  expect(evidenceInputs(goal,opts.tools)).toHaveLength(2);
  for(const g of [goal+" and send it.",goal.replace("b.txt","a.txt"),goal.replace("b.txt",".b.txt"),
    goal.replace("/Data/b","../b"),goal+" and the current tab",goal+' and "Calculator"'])
    expect(evidenceInputs(g,opts.tools)).toBeUndefined();
});
it("rejects unsupported dates, swapped figures and mismatched excerpts",()=>{
  expect(dateIssue("Friday, January 1, 2027","Friday")).toBeTruthy();
  expect(dateIssue("12 March 2025","Published 12 March 2025.")).toBeUndefined();
  for(const value of [{...valid,answer:"Waiting: 38. Ready: 7."},{...valid,answer:"Due Wednesday."},
    {...valid,quotes:[docs[1],docs[0]]},{...valid,quotes:["R","W"]}])
    expect(checkedAnswer(value,docs).issue).toBeTruthy();
});
it("limits synthesis repair to one attempt",async()=>{
  const call=vi.fn(async()=>null);
  await expect(synthesize(call,goal,docs,["a","b"])).rejects.toThrow("verification");
  expect(call).toHaveBeenCalledTimes(2);
});
it("repairs without rereading or exposing the unsupported draft",async()=>{
  const {opts,run,events,chat}=setup();
  await runAgent(opts);
  expect(events.at(-1)).toMatchObject({type:"run.finished",status:"done",detail:valid.answer});
  expect(events.filter(e=>e.type==="message.delta").map(e=>e.text).join("")).toBe(valid.answer);
  expect(run).toHaveBeenCalledTimes(2);
  expect(chat).toHaveBeenCalledTimes(3);
});
it("stops before any reads on edited plans",async()=>{
  const {opts,run,events}=setup();
  opts.requestPlanApproval=async()=>({kind:"go",steps:["different"]});
  await runAgent(opts);
  expect(events.at(-1)).toMatchObject({status:"stopped"});
  expect(run).not.toHaveBeenCalled();
});
it("never executes an invalid plan",async()=>{
  const {opts,run,events,queue}=setup();
  queue.splice(0,2,{steps:[1,1]},{steps:["files_write"]});
  await runAgent(opts);
  expect(events.at(-1)).toMatchObject({status:"failed"});
  expect(run).not.toHaveBeenCalled();
});
it("requires all three excerpts, with one model-only repair",async()=>{
  const sources=[...docs,"Depot: Green.".repeat(60)];
  const call=vi.fn(async(_:string,system:string)=>{
    expect(system).toContain("exactly 3 strings");
    return call.mock.calls.length===1?valid:{...valid,quotes:sources};
  });
  await expect(synthesize(call,goal,sources,["a","b","c"])).resolves.toBe(valid.answer);
  expect(call).toHaveBeenCalledTimes(2);
});
it("rejects wrong named values or extra operations",()=>{
  const quotes=["Gate: Orange.","Warehouse: North."];
  expect(checkedAnswer({answer:"Gate: Green.",quotes},quotes).issue).toBeTruthy();
  expect(checkedAnswer({...valid,write:"x"},docs).issue).toBeTruthy();
});
it("repairs a fabricated calendar date in the existing single-file path without a second read",async()=>{
  const {opts,run,events}=setup();
  const replies=[
    {text:"",toolCalls:[{id:"read",name:"files_read",argumentsText:JSON.stringify({path:"/Data/a.txt"})}]},
    {text:"Tuesday, January 5, 2027.",toolCalls:[]},
    {text:"Tuesday.",toolCalls:[]}
  ];
  delete opts.requestPlanApproval;
  opts.goal='Read "/Data/a.txt" and tell me which day is confirmed.';
  opts.model.chat=async(_,chunk)=>{
    const reply=replies.shift()!;
    if(reply.text)chunk({kind:"text",text:reply.text});
    return {...reply,usage:{promptTokens:1,completionTokens:1,ttftMs:null,tokensPerSec:null}};
  };
  await runAgent(opts);
  expect(events.at(-1)).toMatchObject({status:"done",detail:"Tuesday."});
  expect(run).toHaveBeenCalledOnce();
  expect(events.filter(e=>e.type==="message.delta").map(e=>e.text).join("")).not.toContain("2027");
});

it("accepts digits in an exact identifier but not as a quantity",()=>{
  const labels=["org.test.screen42","data.txt"];
  expect(checkedAnswer({...valid,answer:"org.test.screen42 reports 38."},docs,labels).answer).toBeTruthy();
  expect(checkedAnswer({...valid,answer:"org.test.screen42 reports 42."},docs,labels).issue).toBeTruthy();
});
it("checks compact source IDs before retaining the exact input texts",async()=>{
  const call=vi.fn().mockResolvedValueOnce({answer:"Wrong",sources:[1,1]})
    .mockResolvedValueOnce({answer:valid.answer,sources:[2,1]});
  await expect(synthesize(call,goal,docs,["a","b"])).resolves.toBe(valid.answer);
  expect(call).toHaveBeenCalledTimes(2);
});
it("does not claim the current page was absent after reading it",()=>{
  const result=checkedAnswer({...valid,answer:"Ready: 38. The browser tab content is not provided."},docs,["Current browser tab","b.txt"]);
  expect(result.issue).toBeTruthy();
});
