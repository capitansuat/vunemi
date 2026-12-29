import {expect,it,vi} from "vitest";
import {ToolRegistry,runAgent,taskProgressTool,type AgentEvent} from "../src/index.js";
import {mixedResearch,rankVerdict,checkedPublishers} from "../src/mixed-research.js";
import {factIssue,dateIssue} from "../src/evidence-plan.js";

const goal='Research "Triton" using two independent web sources and compare them with /Data/Note.txt. Is this correct? Cite both sources in chat.';
const local="Triton is the fifth station from the capital.";
const hits=[
 {title:"Triton",url:"https://en.wikipedia.org/wiki/Triton",body:"Triton is the fourth station from the capital."},
 {title:"Network",url:"https://science.nasa.gov/triton/",body:"Triton is the fourth station from the capital, near the park."}
];
it("keeps private paths and follow-up text out of search",()=>{
  expect(mixedResearch(goal)).toEqual({topic:"Triton",lang:"en",path:"/Data/Note.txt"});
  expect(mixedResearch('“Triton” konusunu iki bağımsız web kaynağından araştır ve "/Data/T notu.txt" ile karşılaştır.')?.lang).toBe("tr");
});
it.each([goal+" Save it.",goal+" Open /etc/other.txt",goal.replace("Note","../Note"),goal.replace("Triton","me@example.org"),goal.replace("Triton","https://other.example/")])("excludes ambiguous or extra operations",text=>expect(mixedResearch(text)).toBeUndefined());
it("requires both publishers to agree on the whole relation",()=>{
 expect(rankVerdict("Triton",local,hits)).toContain("Incorrect. Triton is the fourth");
 expect(rankVerdict("Triton",hits[0]!.body,hits)).toContain("Correct.");
 for(const body of ["Triton is the fourth station from the park.","Triton is the fifth station from the capital.","Not Triton is the fourth station from the capital."])
   expect(rankVerdict("Triton",local,[hits[0]!,{...hits[1]!,body}])).toContain("do not independently confirm");
});
it("rejects missing publishers, source spoofing and invalid content",()=>{
 for(const value of [[hits[0]],[hits[0],hits[0]],[hits[0],{...hits[1],url:"https://science.nasa.gov.fake.example/triton/"}],[hits[0],{...hits[1],body:""}]])
   expect(()=>checkedPublishers(JSON.stringify(value),"en")).toThrow();
});
it("rejects an assumed same-week interval but permits a stated duration",()=>{
 const source="Cancelled Wednesday, confirmed Friday.";
 expect(dateIssue("It took two days.",source)).toBeTruthy();
 expect(dateIssue("2-day delay.",source)).toBeTruthy();
 expect(dateIssue("İki gün sürdü.","Salı ve cuma.")).toBeTruthy();
 expect(dateIssue("It took two days.",source+" It took two days.")).toBeUndefined();
 expect(dateIssue("It took 2 days.",source+" It took 12 days.")).toBeTruthy();
 expect(dateIssue("It took 2 days.","Wednesday 1 July 2026 to Friday 3 July 2026")).toBeUndefined();
 expect(dateIssue("Duration unknown.",source)).toBeUndefined();
});
it("uses the approved read path and attaches verified URLs without model-generated links",async()=>{
 const tools=new ToolRegistry().register(taskProgressTool(),"core");
 const events:AgentEvent[]=[];
 const search=vi.fn(async()=>JSON.stringify(hits));
 for(const [name,source,run] of [["files_read","files:read",async()=>local],["page_search","browser:read",search]] as const)
  tools.register({name,description:name,actionClass:"read",untrustedOutput:true,parameters:{type:"object",properties:{[name==="files_read"?"path":"query"]:{type:"string"}}},run},source);
 const chat=vi.fn(async()=>({text:'{"steps":[2,1]}',toolCalls:[],usage:{promptTokens:1,completionTokens:1,ttftMs:null,tokensPerSec:null}}));
 await runAgent({goal,tools,automaticOutputChecks:true,model:{id:"local",chat},emit:e=>events.push(e),
  requestApproval:async()=>({kind:"approve"}),requestPlanApproval:async steps=>({kind:"go",steps})});
 expect(events.at(-1)).toMatchObject({status:"done",detail:expect.stringContaining("Incorrect.")});
 expect(search).toHaveBeenCalledWith({query:"Triton"},expect.anything());
 expect(chat).toHaveBeenCalledOnce();
});

it("distinguishes prose from single-word field values",()=>{
  const source="This domain is for use in documentation examples. The loading bay is Indigo.\nGate: Orange\nFloor: Blue";
  expect(factIssue("The domain is intended for documentation examples.",source)).toBeUndefined();
  expect(factIssue("The loading bay is Coral.",source)).toMatch(/named field/);
  expect(factIssue("Gate: Blue.",source)).toMatch(/named field/);
});
