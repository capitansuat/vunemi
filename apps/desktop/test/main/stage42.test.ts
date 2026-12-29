import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOCALES, type Locale } from "@vunemi/i18n";
import type { AgentEvent } from "@vunemi/agent-core";
import { SessionStore } from "../../src/main/sessions.js";

let dir: string;
let store: SessionStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(),"vunemi-preferences-"));
  store = new SessionStore(dir);
});
afterEach(() => rmSync(dir,{force:true,recursive:true}));

const goals = {
  en:"Summarize this file",tr:"Dosyayı özetle",de:"Fasse die Datei zusammen",fr:"Résume le fichier",
  it:"Riassumi il file",es:"Resume el archivo",pt:"Resuma o arquivo",ru:"Сделай краткое изложение файла",
  ja:"ファイルを要約して",zh:"总结文件",ko:"파일을 요약해 줘",
} satisfies Record<Locale,string>;

function run(goal:string, tools:string[]=[], runId="r", model="main",workers:string[]=[], taskId?:string) {
  const events:AgentEvent[]=[{type:"run.started",runId,model,goal,taskId,at:1},
    {type:"step.started",runId,stepId:"s",index:0,at:2}];
  tools.forEach((tool,i)=>{
    const callId="c"+i;
    events.push({type:"tool.proposed",tool,runId,stepId:"s",callId,args:{path:"private-path"},actionClass:"read"},
      {type:"tool.finished",runId,callId,output:"private-output",ok:true,durationMs:1});
  });
  events.push({type:"message.delta",runId,stepId:"s",text:"private-answer"},
    {type:"run.finished",runId,detail:"private-answer",status:"done",at:3,
      modelRoles:{primary:model,workers:workers.map(model=>({model,calls:3}))}});
  events.forEach(e=>store.record(e));
  return store.currentId;
}
for(const {code} of LOCALES) it(`keeps team and conversation feedback separate for ${code}`,()=>{
  const id=run(goals[code],["files_read","files_read"],"r","main",["small","main","small"]);
  expect(store.preferenceMemory()).toEqual([]);
  store.rateRun(id,"r","work","up");
  store.rateRun(id,"r","answer","down");
  const rows=store.preferenceMemory();
  expect(rows).toEqual([
    {task:"files",target:"answer",primary:"main",workers:[],up:0,down:1},
    {task:"files",target:"work",primary:"main",workers:["small"],up:1,down:0},
  ]);
  expect(JSON.stringify(rows)).not.toContain(goals[code]);
  expect(JSON.stringify(rows)).not.toContain("private");
  expect(new SessionStore(dir).preferenceMemory()).toEqual(rows);
});
it("counts a run once across edits, rollback, restart, deletion and clear",()=>{
  const first=run("Hello");
  store.rateRun(first,"r","answer","down");
  store.rateRun(first,"r","answer","up");
  store.rateRun(first,"r","answer","up");
  store.create();
  const second=run("Hello again");
  store.rateRun(second,"r","answer","down");
  expect(store.preferenceMemory()).toEqual([{task:"chat",target:"answer",primary:"main",workers:[],up:1,down:1}]);
  const snapshot=store.preferenceMemory();
  snapshot[0]!.workers.push("fake");
  expect(new SessionStore(dir).preferenceMemory()).toEqual(store.preferenceMemory());
  store.rateRun(second,"r","answer",null);
  expect(store.preferenceMemory()[0]).toMatchObject({up:1,down:0});
  store.rateRun(second,"r","answer","down");
  store.remove(first);
  expect(store.preferenceMemory()[0]).toMatchObject({up:0,down:1});
  store.clear();
  expect(store.preferenceMemory()).toEqual([]);
  expect(new SessionStore(dir).preferenceMemory()).toEqual([]);
});
it("retains task category after a switch without transferring votes between models",()=>{
  const id=run("Read",["files_read"],"one","first");
  store.rateRun(id,"one","work","up");
  run("Continue",[],"two","second",[],"one");
  store.rateRun(id,"two","answer","down");
  expect(store.preferenceMemory()).toEqual([
    {task:"files",target:"answer",primary:"second",workers:[],up:0,down:1},
    {task:"files",target:"work",primary:"first",workers:[],up:1,down:0},
  ]);
});
it.each([
  [["page_read","files_write"],"research"],[["files_read","sheet_make"],"office"],
  [["lookup"],"general"],[["web_search","document_make"],"mixed"],[["task_update"],"chat"],
] as const)("categorizes %j as %s",(tools,category)=>{
  const id=run("Task",[...tools]);
  store.rateRun(id,"r","answer","up");
  expect(store.preferenceMemory()[0]?.task).toBe(category);
});
it("excludes imported answers and does not publish failed saves",()=>{
  const id=run("Imported",[],"a","Claude");
  store.rateRun(id,"a","answer","up");
  run("local",[],"b");
  vi.spyOn(store as any,"write").mockImplementationOnce(()=>{ throw Error("disk full"); });
  expect(()=>store.rateRun(id,"b","answer","up")).toThrow();
  expect(store.preferenceMemory()).toEqual([]);
});
