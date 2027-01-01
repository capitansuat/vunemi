import {expect,it,vi} from "vitest";
import {mkdirSync,mkdtempSync,realpathSync,readFileSync,writeFileSync,rmSync,renameSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {ToolRegistry,runAgent,tasksFromEvents,type AgentEvent,type RunOptions} from "@vunemi/agent-core";
import {t} from "@vunemi/i18n";
import {createFileTools,Roots,readRevision} from "@vunemi/files";
import {TableJournal} from "../../src/main/table-journal.js";

it("checks the current roots, inode and same-size replacements",()=>{
  const root=mkdtempSync(join(tmpdir(),"rev620-"));
  try {
    const roots=new Roots([root]),path=join(root,"a.txt");
    writeFileSync(path,"abc");
    const first=readRevision(roots,path);
    expect(first).toMatch(/^v1:/);
    expect(readRevision(new Roots([]),path)).toBeUndefined();
    expect(readRevision(roots,root)).toBeUndefined();
    writeFileSync(path+"2","def");
    renameSync(path+"2",path);
    expect(readRevision(roots,path)).not.toBe(first);
  } finally {rmSync(root,{recursive:true,force:true});}
});
it("resumes 500 real CSV inputs after a serialized checkpoint and one edit",async()=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),"csv620-")));
  try {
    const dir=join(root,"in"),out=join(root,"out.csv");
    mkdirSync(dir);
    const csv=(n:number)=>'sku,price,state,comment\nA,'+n+',yes,PRIVATE\nB,42,no,IGNORED\n';
    for(let i=0;i<500;i++)writeFileSync(join(dir,i+".csv"),csv(1));
    const reads:string[]=[],journalPath=join(root,"resume.bin");
    let journal=new TableJournal(journalPath);
    function registry(){
      const tools=new ToolRegistry();
      for(const tool of createFileTools({roots:new Roots([root]),shadowDir:join(root,"shadow")})){
        if(!["files_list","files_read","files_write"].includes(tool.name))continue;
        const run=tool.run;
        if(tool.name==="files_read")tool.run=async(args,ctx)=>{
          if(args.path!==out)ctx.tableRead=(version,load)=>journal.read(ctx.runId!,ctx.callId!,version,()=>{
            reads.push(String(args.path));return load();
          });
          return run(args,ctx);
        };
        tools.register(tool,tool.name==="files_write"?"files:write":"files:read");
      }
      return tools;
    }
    const events:AgentEvent[]=[],stop=new AbortController();
    const chat=vi.fn(async()=>{throw Error("unexpected model call")});
    const opts:RunOptions={goal:'"'+dir+'" dizinindeki 500 CSV dosyasını karşılaştır. Yalnız state=yes olan satırları sku sütununa göre grupla. price için toplamları artan grup sırasıyla "'+out+'" dosyasına yaz ve geri okuyup doğrula.',
      model:{id:"local",chat},tools:registry(),maxSteps:510,automaticOutputChecks:true,
      requestApproval:async()=>({kind:"approve"}),emit:e=>{
        journal.observe(e,"test");events.push(e);
        if(e.type==="task.progress" && reads.length>=210)stop.abort();
      }};
    const first=await runAgent({...opts,signal:stop.signal});
    expect(first.status,first.detail).toBe("stopped");
    const prior=reads.length;
    expect(prior).toBeGreaterThanOrEqual(210);
    const resumed=tasksFromEvents(JSON.parse(JSON.stringify(events)))[0]!;
    expect(JSON.stringify(resumed)).not.toContain("PRIVATE");
    expect(readFileSync(journalPath,"utf8")).not.toContain("PRIVATE");
    journal=new TableJournal(journalPath);
    writeFileSync(reads[0]!,csv(3));
    const result=await runAgent({...opts,tools:registry(),goal:t("app.recovery.goal"),resumeTask:resumed,history:first.messages});
    expect(result.status,result.detail).toBe("done");
    expect(reads).toHaveLength(501);
    expect(reads.filter(p=>p===reads[0])).toHaveLength(2);
    expect(events.filter(e=>e.type==="tool.proposed"&&e.batchSourceRead)).toHaveLength(prior+500);
    expect(readFileSync(out,"utf8")).toBe("sku,sum_price\nA,502\n");
    expect(chat).not.toHaveBeenCalled();
    console.info({prior,reused:prior-1,reads:reads.length,modelCalls:chat.mock.calls.length});
  } finally {rmSync(root,{recursive:true,force:true});}
},30000);

it("keeps the user's edit on disk, then inspects it without retrying the write",async()=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),"human620-")));
  try {
    const path=join(root,"note.txt"),events:AgentEvent[]=[];
    writeFileSync(path,"First");
    const tools=new ToolRegistry();
    for(const tool of createFileTools({roots:new Roots([root]),shadowDir:join(root,"shadow")})){
      if(["files_read","files_write"].includes(tool.name))tools.register(tool,tool.name==="files_write"?"files:write":"files:read");
    }
    const chat=vi.fn(async()=>({text:"",toolCalls:[{id:"save",name:"files_write",argumentsText:JSON.stringify({path,content:"Replacement"})}],
      usage:{promptTokens:8,completionTokens:8,ttftMs:null,tokensPerSec:null}}));
    const opts:RunOptions={goal:"Write Replacement to "+path,tools,model:{id:"controlled",chat},emit:e=>events.push(e),
      authorize:async()=>({kind:"ask",reason:"test"}),requestApproval:async req=>{
        if(req.tool==="files_write")writeFileSync(path,"HUMAN EDIT");
        return {kind:"approve"};
      }};
    const first=await runAgent(opts);
    expect(first.status,first.detail).toBe("stopped");
    expect(readFileSync(path,"utf8")).toBe("HUMAN EDIT");
    const resumeTask=tasksFromEvents(events)[0]!;
    expect(resumeTask.operations.at(-1)?.targetChanged).toBe(true);
    const inspection=await runAgent({...opts,resumeTask,goal:"Continue",history:first.messages,askBeyondRead:true,
      requestChoice:async()=>({index:0,text:""})});
    expect(inspection.status,inspection.detail).toBe("stopped");
    expect(events.flatMap(e=>e.type==="tool.proposed"?[e.tool]:[])).toEqual(["files_write","files_read"]);
    expect(events.some(e=>e.type==="tool.finished"&&e.ok&&e.output.includes("HUMAN EDIT"))).toBe(true);
    expect(readFileSync(path,"utf8")).toBe("HUMAN EDIT");
    expect(chat).toHaveBeenCalledOnce();
  } finally {rmSync(root,{recursive:true,force:true});}
});
