import {expect,it,vi} from "vitest";
import {dateIssue,synthesize} from "../src/evidence-plan.js";

it("accepts the same written date without an extra model request",async()=>{
  const call=vi.fn(async()=>({answer:"A reports Blue, B reports Amber on April 8, 2026.",sources:[1,2]}));
  await synthesize(call,"Identify conflicting values",["Color: Blue.","Color: Amber. Issued 8 April 2026."],["A","B"],true);
  expect(call).toHaveBeenCalledOnce();
  expect(call.mock.calls[0]).toContainEqual(expect.stringContaining("Copy dates verbatim"));
  expect(dateIssue("8 April 2026","April 8, 2026")).toBeUndefined();
});
it.each(["April 9, 2026","May 8, 2026","April 8, 2025","04/08/2026","April 8"])("still rejects a changed or ambiguous date %s",date=>{
  expect(dateIssue(date,"8 April 2026")).toBeTruthy();
});
it("retains verification and repair for three sources", async()=>{
  const call=vi.fn().mockResolvedValueOnce({answer:"April 8, 2025",sources:[1,2,3]})
    .mockResolvedValueOnce({answer:"Blue vs Amber. Friday. 8 April 2026.",sources:[1,2,3]});
  expect(await synthesize(call,"Which fields disagree?",["Blue","Friday","Amber. 8 April 2026."],["A","B","C"],true)).toContain("2026");
  expect(call).toHaveBeenCalledTimes(2);
});
it("binds window titles by tool position without dropping evidence or accepting missing sources",async()=>{
  const call=vi.fn().mockResolvedValueOnce({answer:"A",sources:[1,3]})
    .mockResolvedValueOnce({answer:"Count: 8. Exit: East. Chart and Logs.",sources:[1,2,3]});
  await synthesize(call,"Report count, exit and titles",["Count: 8","Chart\nLogs","Exit: East"],["a.txt","org.qa.demo","Current browser tab"],false,1);
  expect(call).toHaveBeenCalledTimes(2);
  expect(call.mock.calls[0]![2].documents[1]).toEqual({id:2,source:"Visible window titles",text:"Chart\nLogs"});
});
