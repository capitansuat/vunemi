import {expect,it,vi} from "vitest";
import {ToolRegistry,type ChatModel} from "@vunemi/agent-core";
import {AgentSession} from "../../src/main/session.js";

it("uses recent review results within a conversation and clears them on reset",async()=>{
  const usage={promptTokens:200,completionTokens:4,ttftMs:1,tokensPerSec:3};
  const tools=new ToolRegistry().register({name:"lookup",description:"read",actionClass:"read",
    parameters:{type:"object",properties:{page:{type:"number"}}},run:async()=>"AA-10"});
  let turn=0;
  const offered:boolean[]=[];
  const model:ChatModel={id:"main",contextWindow:async()=>65536,chat:async req=>{
    const n=++turn;
    if(n<=8)return {usage,text:"",toolCalls:[{id:"r"+n,name:"lookup",argumentsText:JSON.stringify({page:n})}]};
    if(n===9){
      const eligible=req.tools.some(t=>t.name==="task_delegate");
      offered.push(eligible);
      if(eligible)return {usage,text:"",toolCalls:[{id:"child",name:"task_delegate",
        argumentsText:JSON.stringify({id:"summary",question:"Compare",role:"analyze",sources:["r1","r2"]})}]};
    }
    return {usage,text:"AA-10",toolCalls:[]};
  }};
  const child=vi.fn(async()=>({usage,text:"ZZ-90",toolCalls:[]}));
  const session=new AgentSession({tools,modelFactory:()=>model,subagentSpec:()=>"small",subagentFactory:id=>({id,chat:child}),
    emit:()=>{},authorize:()=>({kind:"allow"}),onUntrustedOutput:()=>{},grants:new Set()});
  for(let run=0;run<5;run++){
    if(run===4)session.reset();
    turn=0;
    expect(await session.start("Compare the data","main")).toBe("done");
  }
  expect(offered).toEqual([true,true,true,false,true]);
  expect(child).toHaveBeenCalledTimes(4);
});
