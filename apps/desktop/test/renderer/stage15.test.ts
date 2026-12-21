import {expect,it,vi} from "vitest";
import {createEventBatcher} from "../../src/renderer/src/lib/event-batcher.js";
import type {AgentEvent} from "@vunemi/agent-core";

it("delivers source events together before a control event",()=>{
 const result:string[]=[];
 const batch=vi.fn((events:AgentEvent[])=>result.push(...events.map(e=>e.type)));
 const stream=createEventBatcher(e=>result.push(e.type),()=>()=>{},batch);
 const meta={runId:"run",stepId:"run.table1",callId:"r"};
 stream.push({type:"step.started",...meta,index:1,at:1});
 stream.push({type:"tool.proposed",...meta,tool:"files_read",actionClass:"read",args:{},batchSourceRead:true});
 stream.push({type:"tool.started",...meta,at:2});
 stream.push({type:"tool.finished",...meta,ok:true,output:"read",durationMs:1});
 expect(result).toEqual([]);
 stream.push({type:"approval.required",...meta,callId:"w",tool:"files_write",actionClass:"write-local",args:{},reason:"write"});
 expect(batch).toHaveBeenCalledOnce();
 expect(result).toEqual(["step.started","tool.proposed","tool.started","tool.finished","approval.required"]);
 stream.dispose();
 expect(batch).toHaveBeenCalledOnce();
});
