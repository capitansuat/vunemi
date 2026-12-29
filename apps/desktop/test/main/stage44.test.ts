import { expect, it } from "vitest";
import { LOCALES, tIn, type Locale } from "@vunemi/i18n";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolRegistry, taskResumeContext } from "@vunemi/agent-core";
import { SessionStore } from "../../src/main/sessions.js";
import { AgentSession } from "../../src/main/session.js";

// Cross-stage regression: restart, role-specific preferences, recovery, format
// checks, independent votes and deletion. No real profile or inference.
const requests = {
  tr:"Sadece JSON döndür",en:"Return only JSON",de:"Nur JSON",fr:"JSON uniquement",
  it:"Solo JSON",es:"Solo JSON",pt:"Apenas JSON",ru:"Только JSON",
  zh:"只输出JSON",ja:"JSONのみ",ko:"JSON만 출력",
} satisfies Record<Locale,string>;

for (const {code} of LOCALES) it(`restores a rated task and switches without losing receipts in ${code}`,async()=>{
  const dir=mkdtempSync(join(tmpdir(),"vunemi-44-"));
  try {
    let store=new SessionStore(dir);
    const id=store.currentId;
    const request=requests[code];
    function begin(runId:string,model:string) {
      store.record({type:"run.started",goal:request,runId,model,at:1});
      store.record({type:"step.started",stepId:"s",runId,index:0,at:2});
      store.record({type:"tool.proposed",runId,stepId:"s",callId:"same-id",tool:"files_read",actionClass:"read",args:{}});
      store.record({type:"tool.finished",runId,callId:"same-id",ok:true,output:"private source",durationMs:1});
    }
    for(const model of ["vunemi:a","vunemi:b"])for(let i=0;i<3;i++){
      const runId=model+i;
      begin(runId,model);
      store.record({type:"message.delta",runId,stepId:"s",text:"{}"});
      store.record({type:"run.finished",runId,status:"done",detail:"{}",at:3});
      store.rateRun(id,runId,"answer",model==="vunemi:b"?"up":"down");
      store.rateRun(id,runId,"work",model==="vunemi:b"?"down":"up");
    }
    begin("old","vunemi:main");
    store.record({type:"run.finished",runId:"old",status:"failed",detail:"private failure",at:4});
    store=new SessionStore(dir);
    store.open(id);
    const session=new AgentSession({
      tools:new ToolRegistry(),latestTask:()=>store.tasks().at(-1),
      preferenceRows:()=>store.preferenceMemory(),recoveryModels:()=>["vunemi:a","vunemi:b"],
      emit:event=>store.record(event),authorize:()=>({kind:"deny",reason:"isolated"}),
      grants:new Set(),onUntrustedOutput:()=>{},
      modelFactory:model=>({id:model,contextWindow:async()=>16384,chat:async(req,stream)=>{
        expect(JSON.stringify(req.messages)).not.toMatch(/private source|private failure|satisfaction/);
        stream({kind:"text",text:"{}"});
        return {text:"{}",toolCalls:[],usage:{promptTokens:5,completionTokens:1,ttftMs:1,tokensPerSec:1}};
      }}),
    });
    expect(await session.start(tIn(code,"chatTask.switchModel.command"),"vunemi:main")).toBe("done");
    const task=store.tasks().at(-1)!;
    expect(task.id).toBe("old");
    expect(task.modelHistory).toEqual(["vunemi:main","vunemi:b"]);
    expect(task.quality).toMatchObject({instructions:{json:true},technical:{completed:1},satisfaction:{work:null,answer:null}});
    expect(JSON.parse(taskResumeContext(task)).successful).toEqual([{tool:"files_read",callId:"same-id",runId:"old"}]);
    store.rateRun(id,task.activeRunId,"answer","down");
    expect(store.preferenceMemory()).toContainEqual({task:"files",primary:"vunemi:b",workers:[],target:"answer",up:3,down:1});
    store.remove(id);
    expect(new SessionStore(dir).preferenceMemory()).toEqual([]);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
