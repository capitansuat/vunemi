import {it,expect,vi} from "vitest";
import {comparisonRequest,discover,compareWeb} from "../src/web-comparison.js";
import {evidenceRequest,selectEvidence} from "../src/web-evidence.js";
import {requests} from "../../../research/stage49/cases.js";
const time=Date.UTC(2026,11,28);
const urls=["https://science.nasa.gov/sky/","https://www.esa.int/space/"];
const job=comparisonRequest('Compare "Example" in "light-years" across two web sources')!;
const pages=["Example\nMay 11, 2012\nExample is 2 million light-years from Earth.","Example\n10. April 2025\nExample liegt 2 Millionen Lichtjahre von der Erde entfernt."];
for(const [lang,s] of Object.entries(requests)){
 it("interprets a new subject and localizes units in "+lang,async()=>{
  const q=comparisonRequest(s.replace("@","Example"))!;
  expect(q).toEqual({kind:"comparison",lang,topic:"example",unit:"light-years"});
  const result=await compareWeb(q,urls,pages,async()=>'{"S1":1,"S2":1}',time);
  expect(result).toContain("2000000 / 2000000");
  expect(result).toContain("2012");
  expect(result).toContain("2025");
 });
}
it("leaves compound requests to the normal agent",()=>{
 for(const goal of ["Compare X","Compare “Mars” in “unknown” across two web sources","Compare “X” in “km” across two web sources and submit","Compare “user@example.com” in “km” across two web sources"])expect(comparisonRequest(goal)).toBeUndefined();
});
it("discovers separate institutional sites, skipping lookalikes and duplicates",async()=>{
 const invoke=vi.fn(async(name:string)=>name==="page_search"?"OK":["https://www.nasa.gov.evil.example/o","https://www.esa.int/x.pdf",urls[0],"https://www.nasa.gov/abc","https://www.eso.org/path?token=secret",urls[1]].join("\n"));
 expect(await discover(job,invoke)).toEqual(urls);
 expect(invoke.mock.calls.map(c=>c[0])).toEqual(["page_search","page_read"]);
});
it("does not follow a challenge or invent a missing publisher",async()=>{
 await expect(discover(job,async()=>"Human verification required")).rejects.toThrow(/independent/);
});
it("distinguishes numeric differences from agreement and cites the actual sentences",async()=>{
 const result=await compareWeb(job,urls,[pages[0]!,pages[1]!.replace("2 Millionen","2,5 Millionen")],async()=>'{"S1":1,"S2":1}',time);
 expect(result).toContain("Reported values differ");
 expect(result).toContain("2000000 / 2500000");
 expect(result).toContain("Older publication");
 expect(result).toContain("2,5 Millionen");
});
it("never substitutes an untrusted model URL and rejects missing evidence",async()=>{
 const ask=async()=>'{"S1":"https://bad.example","S2":2}';
 expect(await compareWeb(job,urls,pages,ask,time)).not.toContain("bad.example");
 await expect(compareWeb(job,urls,[pages[0]!,"Not the subject. 42 light-years."],ask,time)).rejects.toThrow();
 await expect(compareWeb(job,urls,pages,async()=>'{"S1":0,"S2":1}',time)).rejects.toThrow();
 await expect(compareWeb(job,[urls[0]!,urls[0]!],pages,ask,time)).rejects.toThrow();
});
it("asks only for unresolved choices in an evidence task",async()=>{
 const ask=vi.fn(async()=>'{"S1":2}');
 const task=evidenceRequest('Find evidence for "precise orbit" from these sources: '+urls[0])!;
 const a="The precise orbit was measured by the telescope.";
 const b="The precise orbit is shown in the appendix.";
 await selectEvidence(task,[a],ask);
 expect(ask).not.toHaveBeenCalled();
 expect(await selectEvidence(task,[a+"\n"+b],ask)).toContain(b);
 expect(ask).toHaveBeenCalledTimes(1);
});
it("does not cite results on a verification screen",async()=>{
 await expect(discover(job,async()=>"Verify you are human\n"+urls.join("\n"))).rejects.toThrow(/verification/);
});
it("rejects partial grouped digits and several measurements in one sentence",async()=>{
 for(const s of ["Example is 15 000 light-years away.","Example is between 12 light-years and 14 light-years away."]){
  await expect(compareWeb(job,urls,[s,pages[1]!],async()=>"{}",time)).rejects.toThrow(/measurement/);
 }
});
