import {expect,it,vi,afterEach} from "vitest";
import {LOCALES,setLocale} from "@vunemi/i18n";
import {ToolRegistry,taskProgressTool,runAgent,type RunOptions} from "../src/index.js";
import {factIssue,evidenceInputs,synthesize} from "../src/evidence-plan.js";
import {documentContext} from "../src/document-context.js";

afterEach(()=>setLocale("en"));
const requests:Record<string,string>={
  en:"Summarize @", tr:"@ dosyasının kısa özetini ver", de:"Fasse @ zusammen", fr:"Résume @",
  es:"Resume @", it:"Riassumi @", pt:"Resuma @", ru:"Перескажи @",
  zh:"总结@", ja:"@を要約して", ko:"@를 요약해 줘"
};
function setup(goal:string){
  let revision="v1";
  const run=vi.fn(async()=> "Delta: -12. Rate: 6%.");
  const tools=new ToolRegistry().register(taskProgressTool(),"core").register({
    name:"files_read",description:"read",parameters:{type:"object",properties:{path:{type:"string"}}},
    actionClass:"read",untrustedOutput:true,readRevision:()=>revision,run},"files:read");
  const chat=vi.fn(async()=>({text:JSON.stringify({answer:"Delta: -12. Rate: 6%.",sources:[1]}),
    toolCalls:[],usage:{promptTokens:20,completionTokens:10,ttftMs:null,tokensPerSec:null},finishReason:"stop" as const}));
  const opts:RunOptions={goal,tools,model:{id:"local",chat},automaticOutputChecks:true,
    emit:()=>{},requestApproval:async()=>({kind:"approve"}),requestPlanApproval:async steps=>({kind:"go",steps})};
  return {opts,run,chat,change:()=>{revision="v2";}};
}
for(const {code} of LOCALES){
  const goal=requests[code]!.replace("@",'"/sample.txt"');
  it(code+" uses one authorized read and one synthesis",async()=>{
    setLocale(code);
    const {opts,run,chat}=setup(goal);
    expect(evidenceInputs(goal,opts.tools)?.map(s=>s.label)).toEqual(["/sample.txt"]);
    const result=await runAgent(opts);
    expect(result.status,result.detail).toBe("done");
    expect(result.detail).toContain("-12");
    expect(run).toHaveBeenCalledOnce();
    expect(chat).toHaveBeenCalledOnce();
  });
  it(code+" preserves cancellation before any read",async()=>{
    setLocale(code);
    const {opts,run,chat}=setup(goal);
    const result=await runAgent({...opts,requestPlanApproval:async()=>({kind:"cancel"})});
    expect(result.status).toBe("stopped");
    expect(run).not.toHaveBeenCalled();
    expect(chat).not.toHaveBeenCalled();
  });
}
it("rejects a source change while the model answers",async()=>{
  const {opts,change}=setup('Summarize "/sample.txt"');
  const result=await runAgent({...opts,emit:e=>{if(e.type==="usage")change();}});
  expect(result.status).toBe("stopped");
  expect(result.detail).not.toContain("Delta");
});
it.each([" and send it"," and translate it"," then delete it"," and save it"," and compute the average"," plus the website"," and run it"," and upload it"])("keeps compound intent on general route %s",suffix=>{
  const goal='Summarize "/sample.txt"'+suffix;
  expect(evidenceInputs(goal,setup(goal).opts.tools)).toBeUndefined();
});
it("preserves line order, multiplicity, unicode and whitespace without storing a second copy",()=>{
  const input="猫  \r\n".repeat(300)+"  A\n\n"+"B\n".repeat(50);
  const value=documentContext(input);
  expect(JSON.stringify(value).length).toBeLessThan(input.length/2);
  expect("lines" in value && value.lines.flatMap(r=>Array<string>(r.repeat).fill(r.line)).join("\n")).toBe(input);
  expect(documentContext("abc")).toEqual({text:"abc"});
});
it("never treats model context metadata as evidence",async()=>{
  const input="Unchanged line.\n".repeat(104)+"Changed decision.";
  const call=vi.fn(async()=>({answer:"104 cases",quotes:["Unchanged line."]}));
  await expect(synthesize(call,"Summarize",[input],["a.txt"],true)).rejects.toThrow(/verification/);
  expect(call).toHaveBeenCalledTimes(2);
});
it.each(["Rate: 6","Delta: 12","Delta: -12. Total: 18","Rate: -6%","Rate: 12%"])("rejects altered numeric meaning %s",claim=>{
  expect(factIssue(claim,"Delta: -12. Rate: 6%.")).toBeTruthy();
});
it("preserves signed decimals, Turkish percentages and dates",()=>{
  expect(factIssue("−1,5 and %20 on 2025-03-02","-1,5 and 20% on 2025-03-02")).toBeUndefined();
});

it("keeps the existing Turkish analysis route for full analyses",async()=>{
  const {sourceResearch}=await import("../src/agent.js");
  const {opts}=setup('"/sample.txt" dosyasını özetle');
  expect(sourceResearch(opts)).toMatchObject({kind:"analysis",mode:"text"});
});
