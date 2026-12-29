import {expect,it,vi} from "vitest";
import {isVenus, venusActions, venusTurn} from "../src/venus-desktop.js";
import {runAgent} from "../src/agent.js";
import {ToolRegistry} from "../src/tools.js";
import type {ChatRequest,ToolCall} from "../src/provider.js";

const venus="vunemi:agent-venus-35ba3b-q3_k_m";
const allowed=new Set([venusActions.Type,venusActions.Click] as string[]);
const field={role:"AXTextArea",ref:1,label:"Note",targetId:"snap:1",backgroundActions:["set-value"]};
const button={role:"AXButton",ref:2,label:"OK",backgroundActions:["press"],bounds:{x:-60,y:90,width:20,height:20}};
const view={snapshotId:"snap",controlMode:"backgroundStrict",pid:5,windowId:4,bundleId:"com.apple.TextEdit",
  processStartedAt:12,targets:[field],bounds:{x:-100,y:50,width:100,height:100},coordinateFrame:"screen-points-top-left"};
const turn=(extra={})=>venusTurn(JSON.stringify({...view,...extra}),allowed);
const call=(name:string,args:unknown):ToolCall=>({id:"a",name,argumentsText:JSON.stringify(args)});
const response=(...toolCalls:ToolCall[])=>({text:"",toolCalls,usage:{promptTokens:1,completionTokens:1,tokensPerSec:1,ttftMs:1}});
it("limits the profile to built-in Venus models",()=>{
  expect(isVenus(venus)).toBe(true);
  for(const id of ["vunemi:qwen4","openai:agent-venus-35ba3b","vunemi:agent-venus-35ba3bad"]) expect(isVenus(id)).toBe(false);
  expect(Object.keys(venusActions)).toHaveLength(19);
});
it("only translates the exact approved append shape",()=>{
  const r=turn()!.translate(response(call("Type",{content:"44"})));
  expect(r.toolCalls).toEqual([call(venusActions.Type,{targetId:"snap:1",text:"44"})]);
  for(const a of [{content:""}, {content:"a",targetId:"fake"}, {content:"a".repeat(2001)}])
    expect(()=>turn()!.translate(response(call("Type",a)))).toThrow();
  expect(()=>turn()!.translate(response(call("Type",{content:"ok"}),call("Copy",{content:"x"})))).toThrow();
  for (const name of Object.keys(venusActions)) if (!["Type","CallUser","Finished"].includes(name))
    expect(()=>turn()!.translate(response(call(name,{})))).toThrow();
});
it("does not invent a capability for stale, restricted or ambiguous fields",()=>{
  for(const changed of [{pid:0},{windowId:null},{targets:[field,field]},{targets:[{...field,targetId:"old:1"}]},
    {bundleId:"another"},{controlMode:"foreground"},{targets:[null]}]) expect(turn(changed)).toBeUndefined();
  expect(venusTurn(JSON.stringify(view),new Set())).toBeUndefined();
});
it("only maps a normalized center to one observed AX press, including negative screen origins",()=>{
  const t=turn({targets:[button]})!;
  expect(t.thinking).toBe(false);
  expect(t.translate(response(call("Click",{point:[500,500]}))).toolCalls)
    .toEqual([call(venusActions.Click,{app:"5",snapshotId:"snap",ref:2,label:"OK"})]);
  for(const point of [[499,500],[1000,-1],null])expect(()=>t.translate(response(call("Click",{point})))).toThrow();
  expect(turn({targets:[button,{...button,ref:3}]})).toBeUndefined();
  expect(turn({targets:[{...button,bounds:undefined}]})).toBeUndefined();
});
it.each(["Finished","CallUser"])("does not dispatch %s",name=>{
  const result=turn({targets:[button]})!.translate(response(call(name,{content:"Which one?"})));
  expect(result.toolCalls).toHaveLength(0);
  expect(result.text).toEqual("Which one?");
});
it.each([true,false])("goes through existing tool approval (approve=%s)",async approve=>{
  const run=vi.fn(async()=>JSON.stringify({status:"verified"}));
  const tools=new ToolRegistry()
   .register({name:"desktop_background_describe",description:"view",parameters:{type:"object",properties:{}},actionClass:"read",run:async()=>JSON.stringify(view)})
   .register({name:venusActions.Type,description:"append",parameters:{type:"object",properties:{targetId:{type:"string"},text:{type:"string"}}},actionClass:"outbound",alwaysAsk:true,run});
  const names:string[][]=[];
  const approval=vi.fn(async()=>approve?{kind:"approve" as const}:{kind:"reject" as const});
  await runAgent({venusDesktop:true,goal:"Append 44 in TextEdit in the background",signal:new AbortController().signal,maxSteps:4,
   tools,emit:()=>{},requestApproval:approval,model:{id:venus,chat:async(req:ChatRequest)=>{
    names.push(req.tools.map(t=>t.name));
    if(names.length===1)return response(call("desktop_background_describe",{}));
    if(names.length===2)return response({...call("Type",{content:"44"}),id:"b"});
    return {...response(),text:"Done"};
   }}});
  expect(names[0]).not.toContain("Type");
  expect(names[1]).toContain("Type");
  expect(names[2]??[]).not.toContain("Type");
  expect(approval).toHaveBeenCalledOnce();
  expect(run).toHaveBeenCalledTimes(approve?1:0);
});

it("prevents a completion claim from replacing an append proposal",()=>{
  const t=venusTurn(JSON.stringify(view),allowed,true)!;
  expect(t.thinking).toBe(false);
  expect(t.tools.map(x=>x.name)).toEqual(["Type","CallUser"]);
  expect(()=>t.translate(response(call("Finished",{content:"done"})))).toThrow();
  expect(venusTurn(JSON.stringify({...view,targets:[button]}),allowed,true)?.thinking).toBe(true);
});

it.each([
  [venus,"Append 44 in the background",false],
  ["vunemi:qwen4-35b-a3b","Append 44 in the background",true],
  [venus,"Read my document",true],
  ["other:agent-venus-35ba3b","Append 44 in the background",true]
])("leaves ordinary tools and generation unchanged for %s and %s",async(id,goal,venusDesktop)=>{
  const read=vi.fn(async()=>JSON.stringify(view));
  const tools=new ToolRegistry()
    .register({name:"desktop_background_describe",description:"view",parameters:{type:"object",properties:{}},actionClass:"read",run:read})
    .register({name:venusActions.Type,description:"append",parameters:{type:"object",properties:{}},actionClass:"outbound",alwaysAsk:true,run:vi.fn()});
  const requests:ChatRequest[]=[];
  await runAgent({venusDesktop,goal,signal:new AbortController().signal,maxSteps:3,tools,emit:()=>{},
    requestApproval:async()=>({kind:"reject"}),model:{id,chat:async(req:ChatRequest)=>{
      requests.push(req);
      return requests.length===1?response(call("desktop_background_describe",{})):{...response(),text:"Done"};
    }}});
  expect(read).toHaveBeenCalledOnce();
  expect(requests[1]?.tools.map(t=>t.name)).toContain(venusActions.Type);
  expect(requests[1]?.tools.map(t=>t.name)).not.toContain("Type");
  expect(requests[1]?.thinking).toBeUndefined();
});
