import {it,expect,vi} from "vitest";
import {comparisonRequest,compareWeb,discover} from "../src/web-comparison.js";
import {localCandidates,routeKey} from "../src/local-routing.js";
const goal='Compare "Callisto orbital period" in "Earth days" across two web sources';
const job=comparisonRequest(goal)!;
const urls=["https://science.nasa.gov/callisto/facts/","https://www.esa.int/articles/callisto"];
const pages=["Callisto\nUpdated: 2025-08-19\nRotation period: 16 Earth days. Orbital period: 17 Earth days.","Callisto\nMay 5, 2012\nA year is 17 Earth days. Rotation period: 16 Earth days."];
const now=Date.UTC(2026,11,28);
const correct='{"S1":2,"S2":1}';
it("retains input order and escalates wrong metric only once",async()=>{
 const review=vi.fn(async()=>correct);
 const answer=await compareWeb(job,urls,pages,async()=>'{"S1":1,"S2":2}',now,review);
 expect(review).toHaveBeenCalledTimes(1);
 expect(answer).toContain("17 / 17");
 expect(answer).toContain("2025");
 expect(answer).toContain("2012 · Older publication");
 expect(answer).not.toContain("16 Earth");
});
it("does not need the parent for an accepted worker answer",async()=>{
 const review=vi.fn(async()=>correct);
 await compareWeb(job,urls,pages,async()=>correct,now,review);
 expect(review).not.toHaveBeenCalled();
});
it("asks for review on a malformed decision or explicit uncertainty",async()=>{
 for(const text of ["invalid",'{"S1":0,"S2":0}', '{"S1":2,"S1":1,"S2":2}']){
  const review=vi.fn(async()=>correct);
  await compareWeb(job,urls,pages,async()=>text,now,review);
  expect(review).toHaveBeenCalledOnce();
 }
});
it("does not turn denied requests into inference retries",async()=>{
 const review=vi.fn(async()=>correct);
 await expect(compareWeb(job,urls,pages,async()=>{throw Error("cancelled");},now,review)).rejects.toThrow("cancelled");
 expect(review).not.toHaveBeenCalled();
});
it("selects rotation independently from orbital period",async()=>{
 const q=comparisonRequest(goal.replace("orbital","rotation"))!;
 const answer=await compareWeb(q,urls,pages,async()=>'{"S1":1,"S2":2}',now);
 expect(answer).toContain("16 / 16");
 await expect(compareWeb(q,urls,pages.map(()=> "Callisto\nA year is 17 Earth days."),async()=>correct,now)).rejects.toThrow(/measurement/);
});
it("ranks topic pages and decodes only eligible Bing destinations",async()=>{
 const search=vi.fn(async(name:string,_args:Record<string,unknown>)=>name==="page_search"?"ok":
  ["https://science.nasa.gov/start","https://www.esa.int/news/","https://www.nasa.gov.evil.test/abc",...urls.map(u=>"https://www.bing.com/ck/a?x=1&u=a1"+btoa(u).replace(/=+$/,""))].join("\n"));
 expect(await discover(comparisonRequest("Bing: "+goal)!,search)).toEqual(urls);
 expect(search.mock.calls[0]?.[1]).toMatchObject({query:"callisto orbital period earth days"});
});
it("keeps automatic candidates local and avoids task text in history",()=>{
 const ids=["vunemi:gemma-3-4b-it","vunemi:gemma-3-1b-it"];
 expect(localCandidates(goal,ids,"cloud")).toEqual([]);
 expect(localCandidates(goal,ids,"vunemi:qwen-35b")).toEqual([]);
 expect(localCandidates(goal.replace(" orbital period",""),ids,"vunemi:qwen-35b")).toEqual([...ids].reverse());
 expect(routeKey(goal.replace(" orbital period",""),"vunemi:qwen-35b",ids[0]!)).toContain("web-measurement");
});
