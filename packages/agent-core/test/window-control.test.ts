import {expect,it,vi} from "vitest";
import {windowTurn,fill,press} from "../src/window-control.js";
import {runAgent} from "../src/agent.js";
import {ToolRegistry} from "../src/tools.js";
import type {ChatRequest,ToolCall} from "../src/provider.js";

const button={ref:1,label:"Review",role:"AXButton",backgroundActions:["press"],bounds:{x:-100,y:10,width:50,height:50}};
const field={ref:2,label:"Code",role:"AXTextField",value:"",backgroundActions:["set-value"]};
const view={pid:4,windowId:777,processStartedAt:123,snapshotId:"snapshot",bundleId:"org.test",
  controlMode:"backgroundStrict",coordinateFrame:"screen-points-top-left",bounds:{x:-100,y:10,width:100,height:100},targets:[button,field]};
const make=(extra={},allowed=[press,fill])=>windowTurn(JSON.stringify({...view,...extra}),new Set(allowed));
const call=(name:string,args:unknown)=>({name,id:"b",argumentsText:JSON.stringify(args)});
const result=(...toolCalls:ToolCall[])=>({text:"",toolCalls,usage:{promptTokens:1,completionTokens:1,ttftMs:1,tokensPerSec:1}});
it("maps a slightly off-center point to a semantic press with a fresh label",()=>{
  expect(make()!.translate(result(call("Click",{point:[227,242]}))).toolCalls)
    .toEqual([call(press,{app:"4",snapshotId:"snapshot",ref:1,label:"Review"})]);
});
it("refuses overlaps and duplicate labels even at different coordinates",()=>{
  for(const other of [{...button,ref:3,label:"New"},{...button,ref:3,label:" REVIEW ",bounds:{...button.bounds,x:-50}}])
    expect(()=>make({targets:[button,other,field]})!.translate(result(call("Click",{point:[250,250]})))).toThrow();
});
it.each([[-1,0],[999,999],[0,1000],[0.5,20],[500,500],[1,2,3]])("blocks malformed points and misses (%s, %s)",(...point)=>{
  expect(()=>make()!.translate(result(call("Click",{point})))).toThrow();
});
it("rejects unobserved, unavailable and disabled targets",()=>{
  expect(make({},[])).toBeUndefined();
  for(const change of [{windowId:0},{snapshotId:""},{coordinateFrame:"other"},{controlMode:"foreground"},
    {targets:[null]},{targets:[button,button]},{targets:[{...button,enabled:false}]},{targets:[{...button,bounds:null}]}])
    expect(make(change)).toBeUndefined();
});
it("fills only one explicitly empty, writable and named field",()=>{
  expect(make()!.translate(result(call("Type",{content:"İzmir"}))).toolCalls)
    .toEqual([call(fill,{app:"4",snapshotId:"snapshot",ref:2,label:"Code",expectedValue:"",text:"İzmir"})]);
  for(const patch of [{enabled:false},{label:" "},{value:null},{value:"x"},{value:undefined},{role:"AXSecureTextField"},{backgroundActions:[]}])
    expect(make({targets:[{...field,...patch}]})).toBeUndefined();
  expect(make({targets:[field,{...field,ref:3}]})).toBeUndefined();
  for(const args of [{content:""},{content:"line\nreturn"},{content:"x",ref:3},{content:"x".repeat(257)}])
    expect(()=>make()!.translate(result(call("Type",args)))).toThrow();
  expect(()=>make()!.translate(result(call("Type",{content:"x"}),call("Click",{point:[250,250]})))).toThrow();
});
it.each(["vunemi:qwen4-35b-a3b-ud-q4_k_s","vunemi:agent-venus-35ba3b-q3_k_m"])("keeps approval on native tools for %s",async id=>{
  for(const approve of [true,false]){
    const run=vi.fn(async()=>JSON.stringify({status:"verified"}));
    const approval=vi.fn(async()=>approve?{kind:"approve" as const}:{kind:"reject" as const});
    const tools=new ToolRegistry()
      .register({name:"desktop_background_describe",actionClass:"read",description:"observe",parameters:{type:"object",properties:{}},run:async()=>JSON.stringify(view)})
      .register({name:fill,actionClass:"outbound",alwaysAsk:true,description:"fill",parameters:{type:"object",properties:{app:{type:"string"},snapshotId:{type:"string"},label:{type:"string"},ref:{type:"integer"},text:{type:"string"},expectedValue:{type:"string"}}},run});
    const seen:string[][]=[];
    await runAgent({goal:"Fill Code with N82 in the background",windowControl:true,tools,signal:new AbortController().signal,emit:()=>{},maxSteps:4,requestApproval:approval,
      model:{id,chat:async(req:ChatRequest)=>{
        seen.push(req.tools.map(t=>t.name));
        if(seen.length===1)return result({...call("desktop_background_describe",{}),id:"a"});
        if(seen.length===2)return result(call("Type",{content:"N82"}));
        return {...result(),text:"Done"};
      }}});
    expect(seen[0]).not.toContain("Type");
    expect(seen[1]).toContain("Type");
    expect(seen[2]??[]).not.toContain("Type");
    expect(approval).toHaveBeenCalledOnce();
    expect(run).toHaveBeenCalledTimes(approve?1:0);
  }
});
