import {it,expect,vi} from "vitest";
import {directLocalAction,runAgent,ToolRegistry,type TaskRecord} from "../src/index.js";
import {launchPhrases} from "../src/local-actions.js";
import {evidenceMismatch} from "../src/brief-risk.js";
import {priorResult,plannedId} from "../src/folder-plan.js";

for(const [lang,phrases] of Object.entries(launchPhrases))phrases.forEach((phrase,i)=>{
 it(lang+" "+phrase,async()=>{
  const run=vi.fn(async()=>"✓ verified");
  const tools=new ToolRegistry().register({name:"desktop_launch",description:"Open a system app",actionClass:"write-local",alwaysAsk:true,run,
   parameters:{type:"object",properties:{app:{type:"string"}},required:["app"]}},"desktop:act");
  const chat=vi.fn(async()=>{throw Error("unexpected inference")});
  const goal=phrase+".";
  expect(directLocalAction({tools,goal:phrase+" + other"})).toBeUndefined();
  expect(directLocalAction({tools,goal,unattended:true})).toBeUndefined();
  expect(directLocalAction({tools,goal})).toMatchObject({args:{app:["Calculator","Calendar","TextEdit"][i]}});
  const approve=vi.fn(async()=>({kind:"approve" as const}));
  await runAgent({tools,goal,directAction:true,model:{id:"local",chat},emit:()=>{},requestApproval:approve});
  expect(chat).not.toHaveBeenCalled();
  expect(approve).toHaveBeenCalledOnce();
  expect(run).toHaveBeenCalledOnce();
 });
});
it.each([
 ["The distance was 12 kg.","The distance was 12 km."],
 ["The region measured 27 miles.","The region measured 27 kilometers."],
 ["It was measured in 1961 as captured in 2015.","In 1961 this was recorded. The photograph is from 2015."],
 ["The probe observed a rock.","Artist impression of a probe near a rock."],
 ["The entire area was completely lost.","Images cover an area of coast."],
])("rejects unsupported assertions: %s",(claim,source)=>expect(evidenceMismatch(claim,source)).toBe(true));
it("accepts equivalent units and preserves a matching receipt across JSON reformatting",()=>{
 expect(evidenceMismatch("La distance est de 27 kilomètres.","A length of 27 km.")).toBe(false);
 const id=plannedId("first",0);
 const task={runIds:["first"],operations:[{callId:id,runId:"first",status:"completed",tool:"files_read",actionClass:"read"}]} as unknown as TaskRecord;
 const reuse=(args:string)=>priorResult(task,[
  {role:"assistant",content:"",toolCalls:[{id,name:"files_read",argumentsText:args}]},
  {role:"tool",toolName:"files_read",toolCallId:id,content:'data\n[Vunemi successful call receipt: "'+id+'"]'}
 ],{name:"files_read",path:"/a"},0);
 expect(reuse('{ "path": "/a" }')?.value).toBe("data");
 for(const args of ['{"path":"/b"}','{"path":"/b","path":"/a"}','{"path":"/a","offset":1}'])expect(reuse(args)).toBeUndefined();
});
it("guards an unsupported second country without requiring identical translation",()=>{
 expect(evidenceMismatch("일본과 프랑스에서 연구했다.","A study in France.","ko")).toBe(true);
 expect(evidenceMismatch("일본과 프랑스에서 연구했다.","A study in France and Japan.","ko")).toBe(false);
});
it("separates caption rankings and damage from what an image shows",()=>{
 const caption="This image is an observation of a galaxy. It is the most massive galaxy in the group.";
 expect(evidenceMismatch("An image shows that it is the most massive galaxy.",caption,"en")).toBe(true);
 expect(evidenceMismatch("An image shows a galaxy.",caption,"en")).toBe(false);
 const coast="These images show a 27 kilometer stretch of coast. Vegetation was stripped away in places.";
 expect(evidenceMismatch("Die Bilder zeigen eine 27 Kilometer lange Küste, wo die Vegetation zerstört wurde.",coast,"de")).toBe(true);
 expect(evidenceMismatch("Die Bilder zeigen einen Küstenabschnitt.",coast,"de")).toBe(false);
});
