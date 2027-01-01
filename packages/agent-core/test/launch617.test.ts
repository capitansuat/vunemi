import {it,expect,vi} from "vitest";
import {directLocalAction,runAgent,ToolRegistry} from "../src/index.js";
import {launchPhrases} from "../src/local-actions.js";

function disabled(){
 const run=vi.fn(async()=>"✓ verified");
 const tools=new ToolRegistry().register({name:"desktop_launch",description:"Open a system app",actionClass:"write-local",alwaysAsk:true,run,
  parameters:{type:"object",properties:{app:{type:"string"}},required:["app"]}},"desktop:act");
 tools.setEnabled("desktop:act",false);
 return {run,tools};
}
const switchedOff=()=>({label:"Control"});
for(const [locale,phrases] of Object.entries(launchPhrases))phrases.forEach((goal,i)=>{
 it(locale+" offers a single launch without inference for "+goal,async()=>{
  const {tools,run}=disabled();
  const chat=vi.fn(async()=>{throw Error("unexpected inference")});
  const requestApproval=vi.fn(async()=>({kind:"approve" as const}));
  expect(directLocalAction({goal,tools})).toBeUndefined();
  expect(directLocalAction({goal,tools,switchedOff:()=>null})).toBeUndefined();
  expect(directLocalAction({goal,tools,switchedOff,unattended:true})).toBeUndefined();
  expect(directLocalAction({goal:goal+" + more",tools,switchedOff})).toBeUndefined();
  await runAgent({goal,tools,switchedOff,directAction:true,model:{id:"local",chat},emit:()=>{},requestApproval});
  expect(chat).not.toHaveBeenCalled();
  expect(requestApproval).toHaveBeenCalledOnce();
  expect(run).toHaveBeenCalledOnce();
  expect(run).toHaveBeenCalledWith({app:["Calculator","Calendar","TextEdit"][i]},expect.anything());
  expect(tools.isSwitchedOff("desktop_launch")).toBe(true);
 });
});
it("never launches after a disconnect during approval",async()=>{
 const {tools,run}=disabled();
 const chat=vi.fn(async()=>{throw Error("unexpected inference")});
 await runAgent({goal:"Open Calculator",tools,switchedOff,directAction:true,model:{id:"local",chat},emit:()=>{},
  requestApproval:async()=>{tools.unregister("desktop:act");return {kind:"approve"};}});
 expect(run).not.toHaveBeenCalled();
 expect(chat).not.toHaveBeenCalled();
});
