import {it,expect,vi} from "vitest";
import {existsSync,mkdtempSync,realpathSync,writeFileSync,rmSync,statSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createFileTools,Roots} from "@vunemi/files";
import type {ToolContext} from "@vunemi/agent-core";
import {TableJournal} from "../../src/main/table-journal.js";

it("reopens a checkpoint only for the same task and unchanged, authorized CSV",async()=>{
  const dir=realpathSync(mkdtempSync(join(tmpdir(),"table-test-")));
  try{
    const file=join(dir,"input.csv"),journal=join(dir,"recovery");
    writeFileSync(file,"a,b\n1,2\n");
    const tools=createFileTools({roots:new Roots([dir]),shadowDir:join(dir,"shadow")});
    const read=tools.find(t=>t.name==="files_read")!;
    const disk=vi.fn();
    const start=(runId:string,session="session",taskId="original")=>{
      const state=new TableJournal(journal);
      state.observe({type:"run.started",runId,taskId,goal:"test",model:"local",at:0},session);
      const callId=runId+".table1.call";
      state.observe({type:"tool.proposed",runId,stepId:"step",callId,tool:"files_read",args:{path:file},actionClass:"read",batchSourceRead:true},session);
      const ctx={runId,callId,signal:new AbortController().signal,tableRead:(key:string,load:()=>Promise<Uint8Array>)=>
        state.read(runId,callId,key,async()=>{disk();return load();})} as ToolContext;
      return {state,run:()=>read.run({path:file,checks:{nonempty:true}},ctx)};
    };
    const a=start("original");
    expect(await a.run()).toContain("1,2");
    expect(existsSync(journal)).toBe(true);
    if(process.platform!=="win32")expect(statSync(journal).mode&0o077).toBe(0);
    a.state.observe({type:"run.finished",runId:"original",at:1,status:"stopped",detail:""}, "session");
    expect(await start("resume").run()).toContain("1,2");
    expect(disk).toHaveBeenCalledTimes(1);
    writeFileSync(file,"a,b\n1,3\n");
    expect(await start("changed").run()).toContain("1,3");
    expect(disk).toHaveBeenCalledTimes(2);
    const other=start("other","different");
    expect(await other.run()).toContain("1,3");
    expect(disk).toHaveBeenCalledTimes(3);
    other.state.observe({type:"tool.proposed",runId:"other",stepId:"write",callId:"w",tool:"files_write",args:{},actionClass:"write-local"},"different");
    expect(existsSync(journal)).toBe(false);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

import {ToolRegistry,type ChatModel,type AgentEvent} from "@vunemi/agent-core";
import {AgentSession} from "../../src/main/session.js";

it.each(["tek modelle","alt ajanla","otomatik olarak"])("honors %s during a bounded review",async strategy=>{
  const events:AgentEvent[]=[];
  const order:string[]=[];
  let saved="";
  const parameters={type:"object" as const,properties:{path:{type:"string"},content:{type:"string"},checks:{type:"object",properties:{nonempty:{type:"boolean"}}}}};
  const tools=new ToolRegistry()
    .register({name:"files_list",description:"list",actionClass:"read",parameters,run:async()=>"/tmp/in (newest first):\na.csv\t64 B\t2026-01-01"})
    .register({name:"files_read",description:"read",actionClass:"read",parameters,run:async({path}:{path:string})=>{
      if(path==="/tmp/out.csv"){order.push("verify");return saved;}
      return "sku,kg,state\nZ,1,yes\nZ,9,yes\nA,2,yes\nA,10,yes\nX,3,no\n";
    }})
    .register({name:"files_write",description:"write",actionClass:"write-local",parameters,run:async({content}:{content:string},ctx)=>{
      saved=content;
      ctx.produced?.({kind:"file",path:"/tmp/out.csv"});
      return "Wrote /tmp/out.csv";
    }});
  const modelFactory=(id:string):ChatModel=>({id,chat:async req=>{
    order.push(id);
    expect(req.tools).toEqual([]);
    expect(JSON.stringify(req.messages)).not.toContain("X,3,no");
    return {text:"Z ve A fark 8",toolCalls:[],usage:{promptTokens:10,completionTokens:4,ttftMs:2,tokensPerSec:3}};
  }});
  const session=new AgentSession({tools,modelFactory,subagentSpec:()=>"vunemi:child",
    prepareModel:async(_,afterWorker)=>{order.push(afterWorker?"switch":"prepare");},
    emit:e=>events.push(e),authorize:async()=>({kind:"allow"}),onUntrustedOutput:()=>{},grants:new Set()});
  const goal='"/tmp/in" klasöründeki 1 CSV dosyasını incele, yalnızca state=yes olan satırları sku alanına göre grupla. kg için minimum ve maksimum değerleri farklı olan grupları artan grup sırasıyla "/tmp/out.csv" dosyasına kaydet ve doğrula. Sonucu '+strategy+' değerlendir. En büyük farkı paylaşan grupları belirt, eşitlikte minimumu düşük olana öncelik ver ve nedenini açıkla.';
  const pending=session.start(goal,"vunemi:main",[],{askBeyondRead:true});
  await vi.waitFor(()=>expect(events.at(-1)?.type).toBe("approval.required"),{timeout:5000});
  const card=events.at(-1)!;
  if(card.type!=="approval.required" || card.tool!=="files_write" || !card.requestId)throw Error("Unexpected approval");
  session.resolveApproval(card.callId,{kind:"approve"},{runId:card.runId,requestId:card.requestId});
  expect(await pending,JSON.stringify(events.at(-1))).toBe("done");
  expect(order).toEqual(strategy==="tek modelle" ? ["prepare","verify","vunemi:main"] :
    strategy==="alt ajanla" ? ["verify","vunemi:child","switch","vunemi:main"] : ["verify","switch","vunemi:main"]);
},10000);
