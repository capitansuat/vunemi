import {it,expect,vi} from "vitest";
import {tasksFromEvents,runAgent,ToolRegistry,taskProgressTool,type AgentEvent,type RunOptions} from "../src/index.js";
import {acceptedOrder,evidenceInputs} from "../src/evidence-plan.js";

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
it.each([
  'Can you walk me through /Data/a.txt and /Data/b.txt?',
  'Please pull together ~/docs/İlk.md, /Data/b.csv and /Data/c.txt.',
  '/Data/a.txt ve /Data/b.txt içinde hangi sayılar var?',
])("recognizes explicit sources in %s",goal=>{
  const {opts}=setup();
  expect(evidenceInputs(goal,opts.tools)?.length).toBeGreaterThanOrEqual(2);
});
it.each(["and send it","and email them","and open Mail","and delete /Data/x.txt","and ../hidden.txt","and /other/.secret.txt"])("leaves other actions to normal routing: %s",suffix=>{
  const {opts}=setup();
  expect(evidenceInputs("Compare /a.txt and /b.txt "+suffix,opts.tools)).toBeUndefined();
});
it("recognizes only a single explicit HTTPS address without account or query parameters",()=>{
  const {opts}=setup();
  for(const name of ["page_goto","page_read"])opts.tools.register({name,description:name,parameters:{type:"object",properties:{}},actionClass:"read",run:async()=>""},"browser:read");
  const parse=(url:string)=>evidenceInputs("Compare /a.txt with "+url,opts.tools);
  expect(parse("https://example.org/")?.[1]?.navigate).toBe(true);
  for(const url of ["https://user@example.org/","http://example.org/","https://127.0.0.1/","https://example.org/?key=x","https://a.net/ and https://b.net/"])expect(parse(url)).toBeUndefined();
  expect(evidenceInputs("Using /a.txt and the web page I have open, what changed?",opts.tools,{url:"https://example.org/"})?.[1]?.url).toBe("https://example.org/");
});
it.each(["continue","Continue with another model"])("reuses only completed file reads on %s",async command=>{
  const {opts,events,run,queue,chat}=setup();
  opts.tools.get("files_read")!.readRevision=()=>"stable";
  const abort=new AbortController();
  queue.splice(0,queue.length,{answer:valid.answer,sources:[1,2]});
  const interrupted=await runAgent({...opts,signal:abort.signal,emit:e=>{
    events.push(e);
    if(e.type==="task.progress")abort.abort();
  }});
  expect(interrupted.status).toBe("stopped");
  expect(run).toHaveBeenCalledTimes(1);
  const task=tasksFromEvents(events)[0]!;
  expect(acceptedOrder(task.steps.map(s=>s.title),evidenceInputs(goal,opts.tools)!)).toEqual([0,1]);
  const result=await runAgent({...opts,goal:command,model:{id:"second",chat},history:interrupted.messages,resumeTask:task});
  expect(result.status).toBe("done");
  expect(run.mock.calls.map(([a])=>a.path)).toEqual(["/Data/a.txt","/Data/b.txt"]);
  expect(chat).toHaveBeenCalledTimes(1);
  expect(events.filter(e=>e.type==="plan.proposed")).toHaveLength(1);
});
it.each(["missing","truncated","wrong target"])("does not reuse %s evidence",async fault=>{
  const {opts,events,run,queue}=setup();
  const abort=new AbortController();
  opts.tools.get("files_read")!.readRevision=()=>"stable";
  queue.splice(0,queue.length,{answer:valid.answer,sources:[1,2]});
  const first=await runAgent({...opts,signal:abort.signal,emit:e=>{
    events.push(e);
    if(e.type==="task.progress")abort.abort();
  }});
  const history=structuredClone(first.messages);
  for(const m of history){
    if(m.role==="tool" && fault==="missing")m.content="";
    if(m.role==="tool" && fault==="truncated")m.content=m.content.replace("Ready","[… 200 characters trimmed …] Ready");
    if(m.role==="assistant" && fault==="wrong target" && m.toolCalls?.length)m.toolCalls[0]!.argumentsText='{"path":"/elsewhere"}';
  }
  const result=await runAgent({...opts,goal:"continue",history,resumeTask:tasksFromEvents(events)[0]});
  expect(result.status).toBe("done");
  expect(run.mock.calls.map(([a])=>a.path)).toEqual(["/Data/a.txt","/Data/a.txt","/Data/b.txt"]);
});

it("repairs a response in the page translation's script and respects explicit translation requests",async()=>{
  const {synthesize}=await import("../src/evidence-plan.js");
  const documents=["Stock ready.","A reference page. صفحة مرجعية للمثال."];
  const translated={answer:"هذه صفحة مرجعية للمثال.",sources:[1,2]};
  const english={answer:"The stock is ready. This is a reference page.",sources:[1,2]};
  const call=vi.fn().mockResolvedValueOnce(translated).mockResolvedValueOnce(english).mockResolvedValueOnce(translated);
  await expect(synthesize(call,"What is the purpose?",documents,["a","b"])).resolves.toBe(english.answer);
  await expect(synthesize(call,"What is the purpose? Answer in Arabic.",documents,["a","b"])).resolves.toBe(translated.answer);
});

it("binds page excerpts to existing paragraphs and checks claims against the selected text",async()=>{
  const {synthesize}=await import("../src/evidence-plan.js");
  const documents=["Ready: 38.",["Page description.","Stock: 22.","More information. ".repeat(20),"Other text. ".repeat(20)].join("\n\n")];
  for(const first of [[1,0],[1,1],[1,5],[2,1]]){
    const call=vi.fn().mockResolvedValueOnce({answer:"Stock: 22.",paragraphs:first})
      .mockResolvedValueOnce({answer:"Stock: 22.",paragraphs:[1,2]});
    await expect(synthesize(call,goal,documents,["a","Current browser tab"])).resolves.toBe("Stock: 22.");
    expect(call).toHaveBeenCalledTimes(2);
  }
});
