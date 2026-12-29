import {expect,it,vi} from "vitest";
import type {Vote} from "@vunemi/agent-core";
import {ResultFeedback} from "../../src/renderer/src/components/ResultFeedback.js";

const state=vi.hoisted(()=>({running:false, rateRun:vi.fn(async()=>{})}));
vi.mock("../../src/renderer/src/store.js",()=>({useStore:(pick:(s:typeof state)=>unknown)=>pick(state)}));
vi.mock("react",async load=>({...await load<typeof import("react")>(),useState:()=>[false,vi.fn()]}));

for(const target of ["work","answer"] as const){
  for(const vote of [null,"up","down"] as Vote[])it(`handles ${target} buttons with existing vote ${vote}`,async()=>{
    const row=ResultFeedback({sessionId:"s",runId:"r",target,vote});
    const buttons=row.props.children.flat().filter((child:any)=>child?.type==="button");
    expect(buttons).toHaveLength(2);
    for(const [i,value] of ["up","down"].entries()){
      state.rateRun.mockClear();
      await buttons[i].props.onClick();
      expect(state.rateRun).toHaveBeenCalledExactlyOnceWith("s","r",target,value===vote?null:value);
    }
  });
}
