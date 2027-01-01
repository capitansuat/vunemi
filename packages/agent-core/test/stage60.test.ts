import {expect,it,vi} from "vitest";
import {ToolRegistry,taskProgressTool,tasksFromEvents,runAgent,composeReadPlan,folderPlan,
  type AgentEvent,type RunOptions,type ToolContext} from "../src/index.js";

const goal='In "/Data, and More", list the PDF files alphabetically and count the MD files.';
const analysis='In "/Data", count the PDF files and the MD files, then read "A.txt" and "B.txt" to compare delivery dates.';
function fixture(){
  const events:AgentEvent[]=[];
  const tools=new ToolRegistry().register(taskProgressTool(),"core");
  const run=vi.fn(async(_:unknown,ctx:ToolContext):Promise<string>=>ctx.folderQuery?.kind==="list"?"```\nGuide.pdf\n```":"3");
  for(const name of ["files_list","files_read"])tools.register({name,description:name,
    parameters:{type:"object",properties:{path:{type:"string"}},required:["path"]},actionClass:"read",
    untrustedOutput:true,run},"files:read");
  const chat=vi.fn(async()=>{throw Error("unexpected model")});
  const opts:RunOptions={goal,composeReads:true,tools,model:{id:"local",chat},
    emit:e=>events.push(e),requestApproval:async()=>({kind:"approve"}),
    requestPlanApproval:async steps=>({kind:"go",steps})};
  return {opts,events,run,chat};
}
it("composes unseen names and independent actions",()=>{
  expect(folderPlan(analysis)?.steps.map(s=>s.path)).toEqual(["/Data","/Data","/Data/A.txt","/Data/B.txt"]);
  expect(folderPlan('How many files are in "/a"; List files in "/b".')?.steps).toHaveLength(2);
  expect(folderPlan('"~/Finans" klasöründeki PDF dosyalarını say ve LOG dosyalarını listele.')?.steps).toHaveLength(2);
  expect(folderPlan('In "/a", read "A.txt" and "B.txt" to compare their dates.')?.interpret).toBe(true);
});
it.each(['In "/Data", count the CSV files and delete everything.',
  'In "/Data", count the large files and list the TXT files.',
  'In "/Data", count the CSV files and read "../A.txt" to explain it.',
  'In "/Data", count the CSV files and read ".tokens.txt" to explain it.',
  'In "/Data", count the CSV files and read "A.txt" to explain it and copy to "/other".',
  'In "/Data", count the CSV files and list the TXT files recursively.',
  'In "/Data", count the CSV files, count the TXT files, count the PDF files, count the MD files, count the JPG files, count the ZIP files, count the LOG files.'
])("does not drop unrecognized instructions %s",text=>expect(folderPlan(text)).toBeUndefined());
it("retains policy boundaries",()=>{
  const {opts}=fixture();
  expect(composeReadPlan({...opts,planEveryTask:true})).toBeUndefined();
  expect(composeReadPlan({...opts,unattended:true})).toBeUndefined();
  expect(composeReadPlan({...opts,onlySources:["files:read"]})).toBeUndefined();
  opts.tools.unregister("files:read");
  expect(composeReadPlan(opts)).toBeUndefined();
});
it("completes every approved step with a separate receipt",async()=>{
  const {opts,events,run,chat}=fixture();
  const r=await runAgent(opts);
  expect(r.status).toBe("done");
  expect(run).toHaveBeenCalledTimes(2);
  expect(chat).not.toHaveBeenCalled();
  expect(tasksFromEvents(events)[0]!.steps.map(s=>s.evidence)).toEqual(["tool_result","tool_result"]);
});
it.each(["cancel","edited"])("never executes the original plan after %s",async kind=>{
  const {opts,run}=fixture();
  const r=await runAgent({...opts,requestPlanApproval:async()=>kind==="cancel"?{kind:"cancel"}:{kind:"go",steps:["Different goal"]}});
  expect(r.status).toBe("stopped");
  expect(run).not.toHaveBeenCalled();
});
it("refreshes the directory listing after an interruption",async()=>{
  const {opts,events,run}=fixture();
  const signal=new AbortController();
  const interrupted=await runAgent({...opts,signal:signal.signal,emit:e=>{
    events.push(e);
    if(e.type==="task.progress")signal.abort();
  }});
  expect(interrupted.status).toBe("stopped");
  expect(run).toHaveBeenCalledTimes(1);
  const resumeTask=tasksFromEvents(events)[0]!;
  const result=await runAgent({...opts,goal:"continue",resumeTask,history:interrupted.messages});
  expect(result.status).toBe("done");
  expect(run).toHaveBeenCalledTimes(3);
  expect(result.messages.at(-1)?.content).toContain("Guide.pdf");
});
it("fails closed on a missing second document and never asks the model to fill in gaps",async()=>{
  const {opts,events,run,chat}=fixture();
  run.mockResolvedValueOnce("2").mockResolvedValueOnce("3").mockResolvedValueOnce("first")
    .mockRejectedValueOnce(Error("missing document"));
  const result=await runAgent({...opts,goal:analysis});
  expect(result.status).toBe("failed");
  expect(chat).not.toHaveBeenCalled();
  expect(tasksFromEvents(events)[0]!.steps.at(-1)?.status).not.toBe("completed");
});
it("blocks tool calls smuggled through the final interpretation",async()=>{
  const {opts,run}=fixture();
  const result=await runAgent({...opts,goal:analysis,model:{id:"local",chat:async req=>{
    expect(req.tools).toEqual([]);
    return {text:"",toolCalls:[{name:"files_read",id:"extra",argumentsText:'{"path":"/unrequested.txt"}'}],
      usage:{promptTokens:1,completionTokens:1,ttftMs:1,tokensPerSec:1}};
  }}});
  expect(result.status).toBe("failed");
  expect(run).toHaveBeenCalledTimes(4);
});

it("shows folder results once in the same step as the corrected response",async()=>{
  const {opts,events,run}=fixture();
  run.mockResolvedValueOnce("2").mockResolvedValueOnce("3").mockResolvedValueOnce("Wednesday").mockResolvedValueOnce("Friday");
  const replies=["Friday, January 5, 2027.","Friday."];
  await runAgent({...opts,automaticOutputChecks:true,goal:analysis.replace("compare delivery dates","explain the delay"),model:{id:"local",chat:async(_,chunk)=>{
    const text=replies.shift()!;
    chunk({kind:"text",text});
    return {text,toolCalls:[],usage:{promptTokens:1,completionTokens:1,ttftMs:null,tokensPerSec:null}};
  }}});
  expect(replies).toHaveLength(0);
  const messages=events.filter(e=>e.type==="message.delta");
  expect(messages).toHaveLength(1);
  expect(messages[0]).toMatchObject({text:expect.stringMatching(/PDF.*2.*MD.*3.*Friday\./s)});
});

it("withholds invented totals and percentages from the UI, reuses the checked reads",async()=>{
  const {opts,events,run}=fixture();
  run.mockResolvedValueOnce("2").mockResolvedValueOnce("3").mockResolvedValueOnce("Wednesday cancelled. Friday confirmed.").mockResolvedValueOnce("Paid 34; unpaid 9");
  const replies=["34 paid, 9 unpaid. Total 51 (66.7% paid).","34 paid, 9 unpaid."];
  const result=await runAgent({...opts,automaticOutputChecks:true,goal:analysis.replace("compare delivery dates","summarize the payment figures"),model:{id:"local",chat:async(_,chunk)=>{
    const text=replies.shift()!;
    chunk({kind:"text",text});
    return {text,toolCalls:[],usage:{promptTokens:1,completionTokens:1,ttftMs:null,tokensPerSec:null}};
  }}});
  expect(result.status,result.detail).toBe("done");
  expect(replies).toHaveLength(0);
  expect(run).toHaveBeenCalledTimes(4);
  expect(events.filter(e=>e.type==="message.delta")).toMatchObject([{text:expect.stringContaining("34 paid, 9 unpaid.")}]);
  expect(JSON.stringify(result.messages)).not.toContain("Total 51");
});
