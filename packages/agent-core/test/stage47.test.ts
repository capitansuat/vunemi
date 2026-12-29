import {expect,it,vi} from "vitest";
import {aggregate,checkedPlan,groupRequest,planGroup} from "../src/group-query.js";
import {directTableAnswer,runAgent,supportsGrouping} from "../src/agent.js";
import {localCandidates,routeKey} from "../src/local-routing.js";
import {ToolRegistry} from "../src/tools.js";
import {cases,reference} from "../../../research/stage47/cases.js";

const usage={promptTokens:12,completionTokens:3,ttftMs:1,tokensPerSec:2};
const result=(text:string)=>({text,usage,toolCalls:[]});
const goal="Sum amount by store, descending. JSON\namount,store\n-0.3,C\n0.1,A\n0.2,A\n0.3,B";
const query=groupRequest(goal,reference)!;
const exact='[["A",0.3],["B",0.3],["C",-0.3]]';
for(const row of cases){
  it("handles month boundaries, returns and cancellations in "+row.lang,()=>{
    const q=groupRequest(row.revenue,reference)!;
    expect(q.plan).toEqual({by:"region",value:"sales",op:"sum",order:"desc",lastMonth:true,excludeCancelled:true});
    expect(aggregate(q)).toBe('[["East",37.1],["West",36.3],["North",12.5]]');
    expect(aggregate(groupRequest(row.revenue,new Date(2026,1,1).getTime())!)).toBe('[["East",801]]');
  });
  it("filters before counting in "+row.lang,()=>{
    const q=groupRequest(row.teams,reference)!;
    expect(q.plan).toEqual({by:"team",value:null,op:"count",order:"asc",lastMonth:false,excludeCancelled:false});
    expect(aggregate(q)).toBe('[["Blue",1],["Red",2],["Green",3]]');
    expect(aggregate(groupRequest(row.teams.replace(">= 80","> 80"),reference)!)).toBe('[["Red",2],["Green",3]]');
  });
}
it("preserves precision, signs and stable ties with different data",()=>{
  expect(aggregate(query)).toBe(exact);
  expect(aggregate(groupRequest(goal.replace("descending. JSON","ascending"),reference)!)).toBe("- C | -0.3\n- A | 0.3\n- B | 0.3");
  expect(aggregate(groupRequest(goal.replace("descending","descending where store = Z"),reference)!)).toBe("[]");
  expect(aggregate(groupRequest("Count records by town ascending where kind != void\nkind|town\nvoid|ABC\nx|ABC\ny|ABC\nx|EX",reference)!)).toBe("- EX | 1\n- ABC | 2");
});
it("accepts only a matching plan, including both filters",()=>{
  const q=groupRequest(cases[1]!.revenue,reference)!;
  expect(checkedPlan(q,JSON.stringify(q.plan))).toEqual(q.plan);
  for(const change of [{op:"count"},{value:"amount"},{by:"date"},{order:"asc"},{lastMonth:false},{excludeCancelled:false},{tool:"write"}]){
    expect(checkedPlan(q,JSON.stringify({...q.plan,...change}))).toBeUndefined();
  }
  for(const text of ["null","{}","[]","not JSON","x".repeat(1201)])expect(checkedPlan(q,text)).toBeUndefined();
});
it.each([
 goal.replace("descending","ascending descending"),goal.replace("store","other"),goal.replace("amount by store","store by amount"),goal.replace("amount,store","amount,amount"),
 goal.replace("descending","descending and send a message"),goal.replace("0.2","=3+4"),
 goal.replace("0.1","1e9"),goal.replace("0.1","0.0000001"),goal+"\n[truncated]",
 goal.replace("descending","descending where store > ABC"),goal.replace("descending","descending where secret = no"),
 cases[0]!.revenue.replace("2025-12-31","2025-02-29"),cases[1]!.revenue.replace("status","flag"),
 cases[1]!.revenue.replace("paid","unknown"),cases[1]!.revenue.replace("date","time"),
])("falls through on malformed or ambiguous query %#",bad=>expect(groupRequest(bad,reference)).toBeUndefined());
it("does not override context, direct routes or routing exclusions",()=>{
  expect(directTableAnswer({goal})).toBeUndefined();
  expect(supportsGrouping({goal})).toBe(true);
  for(const guard of [{mentions:[{}]},{onlySources:[]},{unattended:true},{planEveryTask:true}])expect(supportsGrouping({goal,...guard})).toBe(false);
  const installed=["vunemi:gemma-3-4b-it","vunemi:gemma-3-1b-it"];
  expect(localCandidates(goal,installed,"vunemi:parent",true)).toEqual(installed);
  expect(localCandidates(goal,installed,"external",true)).toEqual([]);
  expect(routeKey(goal,"vunemi:parent",installed[0]!,true)).not.toContain("store");
});
it("never sends rows, never streams the proposed plan and meters one tool-free call",async()=>{
  const meter=vi.fn();
  const out=await planGroup(query,{id:"a",chat:async(req,stream)=>{
    expect(req.tools).toEqual([]);
    expect(req.messages).toHaveLength(2);
    expect(JSON.stringify(req.messages)).not.toContain("-0.3");
    stream({kind:"text",text:"draft"});
    return result('{"tool":"bad"}');
  }},new AbortController().signal,meter);
  expect(out).toBe(exact);
  expect(meter).toHaveBeenCalledWith(usage);
});
it("does not accept tools or cancellation",async()=>{
  await expect(planGroup(query,{id:"a",chat:async()=>({...result(""),toolCalls:[{id:"x",name:"write",argumentsText:"{}"}]})},new AbortController().signal,()=>{})).rejects.toThrow("tools");
  const ctrl=new AbortController();
  await expect(planGroup(query,{id:"a",chat:async()=>{ctrl.abort();return result("{}");}},ctrl.signal,()=>{})).rejects.toThrow();
});
it.each(["external","vunemi:planner"])("isolates selected worker %s",async id=>{
  const chat=vi.fn(async()=>result(JSON.stringify(query.plan)));
  const child=vi.fn(async()=>result("{}"));
  const out=await runAgent({goal,model:{id:"vunemi:primary",chat},lightChat:true,subagentModel:{id,chat:child},
    emit:()=>{},tools:new ToolRegistry(),requestApproval:async()=>({kind:"reject"})});
  expect(out.detail).toBe(exact);
  expect(child).toHaveBeenCalledTimes(id==="external"?0:1);
  expect(chat).toHaveBeenCalledTimes(id==="external"?1:0);
});
