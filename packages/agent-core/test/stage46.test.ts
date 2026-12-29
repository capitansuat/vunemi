import { expect, it, vi } from "vitest";
import { directTableAnswer, runAgent } from "../src/agent.js";
import { tableAnswer } from "../src/table-query.js";
import { ToolRegistry } from "../src/tools.js";
import { Subtasks } from "../src/subtask.js";
import { cases } from "../../../research/stage46/cases.js";

const sample="\ncode,delta,group\nR1,0.1,A\nR2,-3.50,B\nR3,0.2,A\nR4,0.1,B";
it.each([
  ["Sum: delta; Filter: group = A","0.3"],
  ["Minimum: delta","-3.5"],
  ["Maximum: delta; Filter: delta <= 0.1","0.1"],
  ["Sum: delta; Filter: delta > 10","0"],
  ["Count: code; Filter: group != B","2"],
  ["List: code; Ascending: delta",'["R2","R1","R4","R3"]'],
  ["List: group; Filter: delta < -3.5; JSON","[]"],
  ["Listele: code; Filtre: delta >= 0.1; Azalan: delta",'["R3","R1","R4"]'],
])("handles alternate tables and stable ordering %s",(line,expected)=>{
  expect(tableAnswer(line+sample)).toBe(expected);
});

it("keeps exact fixed point precision and supports localized headers",()=>{
  expect(tableAnswer("合計：価格\n価格\t品目\n999999999999999999.999999\tX\n0.000001\tY")).toBe("1000000000000000000");
  expect(tableAnswer("Suma: precio\nprecio;orden\n-0.000001;A")).toBe("-0.000001");
});
it.each([
  "Sum: cost\ncost,cost\n1,2","Sum: cost\ncost\n2.1234567","Sum: cost\ncost\n2e3",
  "Sum: cost\ncost\n=4+1","Sum: cost\ncost\n1\n[truncated]","Sum: cost\ncost,ref\n1",
  "List: x; Ascending: x\nx\nA","Count: x; Filter: x > apple\nx\nA",
  "Sum: delta; Filter: missing = A"+sample,"Sum: delta; JSON"+sample,
  "Sum: delta; Filter: group = A; Filter: group = B"+sample,
  "List: code; Descending: delta; send mail"+sample,"Minimum: delta; Filter: delta > 1"+sample,
  "Sum: x\nx"+"\n1".repeat(501),
])("leaves unsupported requests to the existing path %#",goal=>expect(tableAnswer(goal)).toBeUndefined());

it("excludes quoted, scheduled, permission-bound and contextual tasks",()=>{
 const goal="Sum: delta"+sample;
 for(const guard of [{planEveryTask:true},{unattended:true},{onlySources:[]},{attachments:[{}]},{mentions:[{}]},
   {openPage:{}},{standingGrant:{}},{quotedSource:{}},{resumeTask:{}}]){
   expect(directTableAnswer({goal,...guard} as Parameters<typeof directTableAnswer>[0])).toBeUndefined();
 }
});
it("bypasses only the isolated inference, still redacts and records dependencies",async()=>{
 const sub=new Subtasks(undefined,true);
 const chat=vi.fn(async()=>{throw Error("unexpected inference");});
 for(const id of ["A","B"])sub.remember(id,"files_read","quantity,status\n-9,approved\n100,pending");
 const redact=vi.fn(async (s:string)=>s);
 const args={role:"analyze",question:cases[1]!.work,sources:["A","B"]};
 const out=await sub.execute({...args,id:"prior"},{id:"a",chat},new AbortController().signal,()=>{},redact);
 expect(out.summary).toBe("-18, A, B");
 expect(redact).toHaveBeenCalledWith(out.summary);
 expect(chat).not.toHaveBeenCalled();
 await expect(sub.execute({...args,id:"next",dependsOn:["prior"]},{id:"a",chat},new AbortController().signal,()=>{},redact)).rejects.toThrow("unexpected inference");
});
it("does not publish a stopped direct answer",async()=>{
 const ctrl=new AbortController();
 const emit=vi.fn();
 const out=await runAgent({goal:cases[0]!.rank,directTables:true,lightChat:true,model:{id:"mock",chat:async()=>{throw Error("unexpected inference");}},
   tools:new ToolRegistry(),areas:[],shownTools:new Set(),contextWindow:2048,signal:ctrl.signal,
   whenUnpaused:async()=>{ctrl.abort();},emit,requestApproval:async()=>({kind:"reject"})});
 expect(out.status).toBe("stopped");
 expect(emit.mock.calls.some(([e])=>e.type==="message.delta")).toBe(false);
});
