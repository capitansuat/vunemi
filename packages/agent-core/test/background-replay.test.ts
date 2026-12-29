import {it,expect,vi} from "vitest";
import {runAgent} from "../src/agent.js";
import {ToolRegistry} from "../src/tools.js";
import {backgroundFallback,singleBackgroundPress} from "../src/background-intent.js";

it.each([
 "Arka planda düğmeye bir kez bas", "Click the button once in the background",
 "Klicke im Hintergrund einmal", "Clique une seule fois en arrière-plan",
 "Haz clic una sola vez en segundo plano", "Fai clic una sola volta in background",
 "Clique uma única vez em segundo plano", "Нажми один раз в фоновом режиме",
 "在后台点击一次", "バックグラウンドで一度だけクリック", "백그라운드에서 한 번만 클릭"
])("prevents focus fallback and recognizes single press: %s",goal=>{
 expect(backgroundFallback("browser_open_url",goal)).toBe(true);
 expect(backgroundFallback("desktop_focus",goal)).toBe(true);
 expect(backgroundFallback("desktop_background_describe",goal)).toBe(false);
 expect(singleBackgroundPress(goal)).toBe(true);
});
it.each([false,true])("never dispatches a duplicate background press on the same snapshot (lost=%s)",async lost=>{
 const run=vi.fn(async()=>{
  if(lost)throw Object.assign(Error("no acknowledgement"),{deliveryUnknown:true});
  return "delivered";
 });
 const tools=new ToolRegistry().register({name:"desktop_background_click",actionClass:"outbound",alwaysAsk:true,
 description:"press",parameters:{type:"object",properties:{snapshotId:{type:"string"},ref:{type:"integer"},app:{type:"string"},label:{type:"string"}}},run});
 const approval=vi.fn(async()=>({kind:"approve" as const}));
 let turn=0;
 const model={id:"local",chat:async()=>{
  turn++;
  const args={app:"Demo",snapshotId:"snap",ref:4,label:"Go"};
  return {text:turn>2?"Finished":"",toolCalls:turn>2?[]:[{id:"c"+turn,name:"desktop_background_click",argumentsText:JSON.stringify(turn===1?args:{...args,label:"Go "})}],
   usage:{promptTokens:5,completionTokens:3,ttftMs:1,tokensPerSec:1}};
 }};
 const result=await runAgent({tools,model,goal:"Press Go in the background",emit:()=>{},requestApproval:approval,signal:new AbortController().signal,maxSteps:3});
 if (lost) {expect(turn).toBe(1);expect(result.status,result.detail).not.toBe("done");}
 else expect(turn).toBeGreaterThanOrEqual(2);
 expect(approval).toHaveBeenCalledOnce();
 expect(run).toHaveBeenCalledOnce();
});

it("blocks a newly registered focus-changing tool before preview even when the planner invents a call",async()=>{
 const run=vi.fn(async()=>"opened"), preview=vi.fn(async()=>"preview");
 const tools=new ToolRegistry().register({name:"future_focus_tool",takesForeground:true,
  description:"open window",parameters:{type:"object",properties:{}},actionClass:"write-local",run,preview});
 const model={id:"local",chat:async()=>({text:"",toolCalls:[{name:"future_focus_tool",id:"first",argumentsText:"{}"}],
   usage:{promptTokens:10,completionTokens:3,ttftMs:1,tokensPerSec:1}})};
 const result=await runAgent({tools,model,goal:"Im Hintergrund öffnen",emit:()=>{},requestApproval:async()=>({kind:"approve"}),signal:new AbortController().signal});
 expect(result.status).toBe("stopped");
 expect(preview).not.toHaveBeenCalled();
 expect(run).not.toHaveBeenCalled();
 expect(backgroundFallback("future_focus_tool","Open normally",true)).toBe(false);
});

it.each([1,2])("does not let the planner guess Search button %i from a duplicated label",async ref=>{
 const tools=new ToolRegistry(), run=vi.fn(async()=>"sent");
 const buttons=[{ref:1,label:"Search"},{ref:2,label:" Search "}].map(t=>({...t,backgroundActions:["press"]}));
 const observation=JSON.stringify({snapshotId:"ax",windowId:9,targets:buttons});
 tools.register({name:"desktop_background_describe",description:"inspect",actionClass:"read",parameters:{type:"object",properties:{}},run:async()=>observation});
 const preview=vi.fn(async()=>"preview");
 tools.register({name:"desktop_background_click",description:"press",actionClass:"outbound",alwaysAsk:true,parameters:{type:"object",properties:{app:{type:"string"},snapshotId:{type:"string"},ref:{type:"integer"},label:{type:"string"}}},preview,run});
 let turn=0;
 const model={id:"test",chat:async()=>({text:"",toolCalls:[++turn===1?{name:"desktop_background_describe",id:"read",argumentsText:"{}"}:
  {name:"desktop_background_click",id:"action",argumentsText:JSON.stringify({app:"Fixture",snapshotId:"ax",ref,label:"Search"})}],
  usage:{promptTokens:3,completionTokens:1,ttftMs:1,tokensPerSec:1}})};
 const result=await runAgent({model,tools,goal:"Press Search in the background",emit:()=>{},signal:new AbortController().signal,requestApproval:async()=>({kind:"approve"})});
 expect(turn).toBe(2);
 expect(result.status).toBe("stopped");
 expect(preview).not.toHaveBeenCalled();
 expect(run).not.toHaveBeenCalled();
});
