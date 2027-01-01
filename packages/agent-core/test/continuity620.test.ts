import {expect,it,vi,afterEach} from "vitest";
import {LOCALES,setLocale,t} from "@vunemi/i18n";
import {ToolRegistry,taskProgressTool,runAgent,tasksFromEvents,canContinueTask,type AgentEvent,type RunOptions} from "../src/index.js";

afterEach(()=>setLocale("en"));
const params={type:"object" as const,properties:{path:{type:"string"},browser:{type:"string"},app:{type:"string"},match:{type:"string"}}};
function conflict(tool:string){
  const events:AgentEvent[]=[
    {type:"run.started",runId:"a",goal:"Original",model:"one",at:1},
    {type:"tool.proposed",tool,args:{},runId:"a",stepId:"s",callId:"c",actionClass:"write-local",filePath:"/test.txt"},
    {type:"tool.finished",runId:"a",callId:"c",ok:false,targetChanged:true,output:"changed",durationMs:1},
    {type:"run.finished",runId:"a",status:"stopped",detail:"changed",at:3}
  ];
  const resumeTask=tasksFromEvents(events)[0]!;
  expect(canContinueTask(resumeTask)).toBe(true);
  const tools=new ToolRegistry();
  const run=vi.fn(async()=> "current");
  for(const [name,source] of [["browser_tabs","apps:request"],["desktop_windows","desktop:read"],["files_read","files:read"]] as const)
    tools.register({name,parameters:params,description:name,actionClass:"read",alwaysAsk:true,run},source);
  const chat=vi.fn(async()=>{throw Error("unexpected chat")});
  const approve=vi.fn(async()=>({kind:"approve" as const}));
  const opts:RunOptions={goal:t("chatTask.switchModel.command"),tools,model:{id:"two",chat},resumeTask,askBeyondRead:true,
    requestApproval:approve,emit:e=>events.push(e)};
  return {events,run,chat,approve,opts};
}
for(const {code} of LOCALES)it(code+" offers localized inspection, skip and cancel without replay",async()=>{
  setLocale(code);
  for(const [tool,index,expected] of [["files_edit",0,"files_read"],["browser_step",0,"browser_tabs"],["browser_step",1,"browser_tabs"],
    ["desktop_background_document",0,"desktop_windows"],["files_write",1,null],["files_write",2,null]] as const){
    const {events,run,chat,approve,opts}=conflict(tool);
    const result=await runAgent({...opts,requestChoice:async({card})=>{
      if(card.kind!=="choice")throw Error();
      expect(card.question).toBe(t("agent.changedTarget"));
      expect(new Set(card.options).size).toBe(card.options.length);
      expect(card.allowOther).toBe(false);
      return {index,text:card.options[index]!};
    }});
    expect(result.status,result.detail).toBe("stopped");
    expect(events.slice(4).flatMap(e=>e.type==="tool.proposed"?[e.tool]:[])).toEqual(expected?[expected]:[]);
    expect(run).toHaveBeenCalledTimes(expected?1:0);
    expect(approve).toHaveBeenCalledTimes(expected?1:0);
    expect(chat).not.toHaveBeenCalled();
    if(expected)expect(result.detail).toBe(t("agent.specifyTarget"));
  }
});
it("blocks inspection when denied or unattended",async()=>{
  const {opts,run}=conflict("files_edit");
  const requestChoice=vi.fn(async()=>({index:0,text:""}));
  for(const unattended of [true,false]){
    const r=await runAgent({...opts,unattended,requestChoice,authorize:async()=>({kind:"deny",reason:"revoked"})});
    expect(r.status).toBe("stopped");
  }
  expect(requestChoice).toHaveBeenCalledOnce();
  expect(run).not.toHaveBeenCalled();
});
it("marks the actual browser conflict before any attempted retry",async()=>{
  const events:AgentEvent[]=[];
  const tools=new ToolRegistry().register({name:"browser_step",parameters:{type:"object",properties:{action:{type:"string"}}},
    description:"tab",alwaysAsk:true,actionClass:"write-local",run:async()=>{throw Error("Browser target changed.");}},"apps:request");
  await runAgent({goal:"New tab",tools,directAction:true,model:{id:"local",chat:async()=>{throw Error()}},emit:e=>events.push(e),requestApproval:async()=>({kind:"approve"})});
  expect(tasksFromEvents(events)[0]!.operations[0]?.targetChanged).toBe(true);
});

const pairs={
 en:'Compare A and B',tr:'A ve B içinde hangi sayılar var?',de:'Vergleiche A und B',
 fr:'Compare A et B',es:'Compara A y B',it:'Confronta A e B',pt:'Compare A e B',
 ru:'Сравни A и B',zh:'比较A和B',ja:'AとBを比較して',ko:'A와 B를 비교해 줘'
};
for(const {code} of LOCALES)it(code+" resumes under another model and refreshes changed evidence",async()=>{
  setLocale(code);
  const goal=pairs[code].replace("A",'"/a.txt"').replace("B",'"/b.txt"');
  for(const changed of [true,false]){
    let value="38";
    const events:AgentEvent[]=[];
    const run=vi.fn(async({path}:{path:string})=>path==="/a.txt"?value:"7");
    const tools=new ToolRegistry().register(taskProgressTool(),"core").register({name:"files_read",description:"read",parameters:{type:"object",properties:{path:{type:"string"}}},
      actionClass:"read",untrustedOutput:true,readRevision:path=>path==="/a.txt"?value:"b",run},"files:read");
    const abort=new AbortController();
    const chat=vi.fn(async()=>({text:JSON.stringify({answer:value+" > 7",sources:[1,2]}),toolCalls:[],usage:{
      promptTokens:10,completionTokens:10,ttftMs:null,tokensPerSec:null},finishReason:"stop" as const}));
    const opts:RunOptions={tools,goal,automaticOutputChecks:true,model:{id:"one",chat},emit:e=>{
      events.push(e);
      if(e.type==="task.progress")abort.abort();
    },requestApproval:async()=>({kind:"approve"}),requestPlanApproval:async steps=>({kind:"go",steps})};
    const first=await runAgent({...opts,signal:abort.signal});
    expect(first.status,first.detail).toBe("stopped");
    expect(run).toHaveBeenCalledOnce();
    if(changed)value="42";
    const result=await runAgent({...opts,goal:t("chatTask.switchModel.command"),model:{id:"two",chat},
      resumeTask:tasksFromEvents(events)[0],history:first.messages});
    expect(result.status,result.detail).toBe("done");
    expect(result.detail).toContain(value);
    expect(run).toHaveBeenCalledTimes(changed?3:2);
    expect(chat).toHaveBeenCalledOnce();
  }
});

it("progress tracking cannot disable the date check on read-only answers",async()=>{
  const events:AgentEvent[]=[];
  const tools=new ToolRegistry().register(taskProgressTool(),"core").register({
    name:"files_read",description:"read",actionClass:"read",parameters:{type:"object",properties:{path:{type:"string"}}},
    run:async()=>"Cancelled Wednesday. Shipping confirmed Friday."
  },"files:read");
  const replies=[
    {text:"",toolCalls:[{id:"read",name:"files_read",argumentsText:'{"path":"/memo.txt"}'}]},
    {text:"",toolCalls:[{id:"track",name:"task_update",argumentsText:'{"step":1,"status":"completed","evidenceCallIds":["read"]}'}]},
    {text:"Friday, 1 January 2027.",toolCalls:[]},
    {text:"Friday.",toolCalls:[]}
  ];
  const result=await runAgent({goal:"Read /memo.txt and tell me which day is confirmed.",tools,
    model:{id:"local",chat:async(_,chunk)=>{
      const reply=replies.shift()!;
      if(reply.text)chunk({kind:"text",text:reply.text});
      return {...reply,usage:{promptTokens:1,completionTokens:1,ttftMs:null,tokensPerSec:null}};
    }},automaticOutputChecks:true,emit:e=>events.push(e),requestApproval:async()=>({kind:"approve"})});
  expect(result.detail).toBe("Friday.");
  expect(events.filter(e=>e.type==="message.delta")).toMatchObject([{text:"Friday."}]);
  expect(events.some(e=>e.type==="tool.proposed" && e.tool==="task_update")).toBe(true);
});
