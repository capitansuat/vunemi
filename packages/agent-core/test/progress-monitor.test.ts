import { expect, it } from "vitest";
import { ProgressMonitor } from "../src/progress-monitor.js";
import type { TaskOperation } from "../src/tasks.js";

const op:TaskOperation={tool:"read",status:"completed",actionClass:"read",callId:"a",runId:"r"};
it("counts whole turns and resets on changed output, a new range or supported progress",async()=>{
 const m=new ProgressMonitor();
 for(let i=0;i<18;i++){
  for(let j=0;j<4;j++)await m.observe(op,"{}", "state "+i);
  expect(m.endTurn(false)).toBe(false);
 }
 for(let i=0;i<18;i++){
  await m.observe(op,JSON.stringify({offset:i}), "same row");
  expect(m.endTurn(false)).toBe(false);
 }
 for(let i=0;i<4;i++){
  await m.observe(op,"{}", "state 17");
  m.endTurn(i===3);
  if(i===2)expect(m.hint).toBeDefined();
 }
 expect(m.hint).toBeUndefined();
});
