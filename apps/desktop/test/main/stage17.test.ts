import {it,expect,vi} from "vitest";
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {randomBytes} from "node:crypto";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {TableJournal} from "../../src/main/table-journal.js";

it("keeps plaintext out of recovery and discards a damaged or inaccessible entry",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"journal-"));
  const file=join(dir,"table");
  try{
    const secret=randomBytes(32);
    const csv=Buffer.from("secret,csv,data\n1,2,3\n");
    const source=vi.fn(async()=>csv);
    async function attempt(key:Buffer){
      const state=new TableJournal(file,async()=>key);
      state.observe({type:"run.started",runId:"r",taskId:"t",goal:"test",model:"local",at:1},"session");
      state.observe({type:"tool.proposed",runId:"r",stepId:"s",callId:"read",tool:"files_read",batchSourceRead:true,actionClass:"read",args:{}},"session");
      return state.read("r","read","version",source);
    }
    await attempt(secret);
    const raw=readFileSync(file,"utf8");
    expect(raw).not.toContain(csv.toString());
    expect(raw).not.toContain(csv.toString("base64"));
    expect(await attempt(secret)).toEqual(csv);
    expect(source).toHaveBeenCalledTimes(1);
    await attempt(randomBytes(32));
    expect(source).toHaveBeenCalledTimes(2);
    writeFileSync(file,raw.slice(0,-8)+"AAAAAAAA");
    await attempt(secret);
    expect(source).toHaveBeenCalledTimes(3);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
