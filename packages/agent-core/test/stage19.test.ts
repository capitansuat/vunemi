import {it,expect} from "vitest";
import {foldTasks,type AgentEvent} from "../src/index.js";
import {tableAccumulator,tableJob,tablePaths,tableWidth} from "../src/table-route.js";

const goal='"/tmp/in" klasöründeki 2 PDF dosyasını incele. Sadece status=approved satırlarını item alanına göre grupla. kg için minimum ve maksimum değerleri farklı olan grupları artan grup sırasıyla "/tmp/result.csv" dosyasına kaydet ve doğrula.';
const cite=" Uç değerlerin kaynak dosyalarını da belirt.";
it.each([["PDF","pdf"],["Word","docx"],["DOCX","docx"],["Excel","xlsx"],["XLSX","xlsx"]] as const)("restricts %s to the requested sources",(label,ext)=>{
  const job=tableJob(goal.replace("PDF",label)+cite)!;
  expect(job.ext).toBe(ext);
  expect(tableWidth(ext,12,8*1024**3)).toBe(2);
  const listing="/tmp/in (newest first):\n"+["skip.txt","a."+ext,"b."+ext].map(f=>f+"\t2 B\t2026-01-01").join("\n");
  const files=tablePaths(job,listing);
  expect(files).toEqual(["/tmp/in/a."+ext,"/tmp/in/b."+ext]);
  const acc=tableAccumulator(job);
  for(const [i,file] of files.entries()){
    acc.add(ext==="xlsx"?"Sheet: Sheet\nA1: item\nB1: kg\nC1: status\nA2: P\nB2: "+(7-i)+"\nC2: approved":
      "\nitem,kg,status\n\nP,"+(7-i)+",approved\nP,999,draft\n",file);
  }
  const result=acc.finish();
  expect(result.citations).toBe("P — min b."+ext+", max a."+ext);
  result.verify("item,min_kg,max_kg\nP,6,7\n");
  expect(()=>result.verify("item,min_kg,max_kg\nP,6,999\n")).toThrow();
});
it("never extends a source request or admits a partial document",()=>{
  expect(tableJob(goal+cite+" Sil.")).toBeNull();
  expect(tableJob(goal.replace("PDF","PPTX"))).toBeNull();
  expect(()=>tableAccumulator(tableJob(goal)!).add("unstructured text")).toThrow();
  expect(()=>tableAccumulator(tableJob(goal+cite)!).add("item,kg,status\nP,1,approved")).toThrow();
});
it("does not share appended call IDs across immutable history branches",()=>{
  const start=foldTasks([],{type:"run.started",goal,runId:"r",model:"m",at:1} as AgentEvent);
  const read=(callId:string)=>({type:"tool.proposed",runId:"r",stepId:callId,callId,tool:"files_read",args:{path:"/tmp/test"},preview:"read",batchSourceRead:true,actionClass:"read"} as AgentEvent);
  const base=foldTasks(start,read("a"));
  const left=foldTasks(base,read("b"));
  const right=foldTasks(base,read("c"));
  expect(base[0]!.operations).toHaveLength(1);
  expect(foldTasks(left,read("b"))[0]!.operations).toHaveLength(2);
  expect(foldTasks(right,read("b"))[0]!.operations.map(o=>o.callId)).toEqual(["a","c","b"]);
});
it("rejects extra winners, wrong order, numbers inside IDs and unsupported prose",()=>{
  const acc=tableAccumulator(tableJob(goal)!);
  for(const values of [[33,57,19],[41,65,23]]){
    acc.add("item,kg,status\n"+["CX-34","EZ-56","AC-12"].map((id,i)=>id+","+values[i]+",approved").join("\n"));
  }
  const result=acc.finish();
  expect(result.reviewSummary("8|CX-34|EZ-56")).not.toContain("doğrulanamadı");
  for(const candidate of ["8|CX-34|EZ-56|AC-12","8|EZ-56|CX-34","8|CX-34","4|CX-34|EZ-56","8|CX-34|EZ-56 extra"]){
    const answer=result.reviewSummary(candidate);
    expect(answer).toContain("doğrulanamadı");
    expect(answer).toContain("CX-34 (33), EZ-56 (57)");
    expect(answer).not.toContain("AC-12");
  }
});
