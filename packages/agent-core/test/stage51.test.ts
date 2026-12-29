import {expect,it,vi} from "vitest";
import {briefRequest,writeBrief} from "../src/web-brief.js";
import {localCandidates,routeKey} from "../src/local-routing.js";
const goal="Research “Tidal power” and summarize two sources";
const job=briefRequest(goal)!;
const data=[{url:"https://en.wikipedia.org/wiki/Tidal_power",body:"Moving water can supply renewable electricity."},{url:"https://images.nasa.gov/details/TIDES01",body:"Satellites record a large tidal range."}];
const raw=JSON.stringify(data);
const valid=async()=>JSON.stringify({overview:"Tides can supply renewable energy.",example:"Satellites record tidal changes."});
it("confines external discovery to explicit questions",()=>{
 expect(job).toEqual({kind:"brief",topic:"Tidal power",lang:"en"});
 for(const s of [goal+" then send it",goal.replace("Tidal power","https://example.org"),goal.replace("Tidal power","a@b.c"),"Summarize this file"])expect(briefRequest(s)).toBeUndefined();
});
it("renders source addresses independently of the model",async()=>{
 const result=await writeBrief(job,raw,valid);
 expect(result).toContain("tidal changes. [2]");
 expect(data.every(s=>result.includes(s.url))).toBe(true);
});
it("does not accept invented domains, missing sources or duplicate publishers",async()=>{
 const ask=vi.fn(valid);
 for(const d of [[data[0]],[...data,data[0]],[data[0],data[0]],[data[0],{...data[1],url:"https://images.nasa.gov.fake.example/details/fake"}]])
  await expect(writeBrief(job,JSON.stringify(d),ask)).rejects.toThrow();
 expect(ask).not.toHaveBeenCalled();
});
it.each(["{}","bad",JSON.stringify({overview:"A new claim was made in 2030.",example:"An unrelated claim."}),JSON.stringify({overview:"See https://evil.example.",example:"An unrelated claim."})])("tries a single review on invalid output %s",async text=>{
 const review=vi.fn(valid);
 expect(await writeBrief(job,raw,async()=>text,review)).toContain("tidal changes.");
 expect(review).toHaveBeenCalledOnce();
});
it("labels unverified excerpts instead of inventing a summary",async()=>{
 const answer=await writeBrief(job,raw,async()=>"{}");
 expect(answer).toMatch(/^Source excerpts only/);
 expect(answer).toContain(data[1]!.body);
});
it("does not retry an aborted provider",async()=>{
 const review=vi.fn(valid);
 await expect(writeBrief(job,raw,async()=>{throw Error("aborted");},review)).rejects.toThrow("aborted");
 expect(review).not.toHaveBeenCalled();
});
it("uses only eligible installed local models and anonymous history keys",()=>{
 const models=["vunemi:gemma-3-1b-q","vunemi:gemma-3-4b-q"];
 expect(localCandidates(goal,models,"vunemi:qwen-35b")).toEqual([models[1]]);
 expect(localCandidates(goal,models,"cloud")).toEqual([]);
 expect(routeKey(goal,"vunemi:qwen-35b",models[1]!)).not.toContain("Tidal");
});
it("escalates when the proposed example drops all source names",async()=>{
 const source=JSON.stringify([data[0],{...data[1],body:"The expedition studied tidal movement near Cape Arona in Portugal."}]);
 const review=vi.fn(async()=>JSON.stringify({overview:"Tides raise and lower the sea.",example:"Tides were studied near Cape Arona."}));
 expect(await writeBrief(job,source,valid,review)).toContain("Cape Arona");
 expect(review).toHaveBeenCalledOnce();
});
it("checks percentages against their own source, not the entire prompt",async()=>{
 const source=JSON.stringify([data[0],{...data[1],body:"The observed tidal range increased by 15% in this region."}]);
 const ask=async()=>JSON.stringify({overview:"Tides move the ocean.",example:"The range rose by 15%."});
 expect(await writeBrief(job,source,ask)).toContain("15%.");
 expect(await writeBrief(job,raw,ask)).toContain("Source excerpts only");
 expect(await writeBrief(job,source.replace("15%","15 metres"),ask)).toContain("Source excerpts only");
});
it("accepts a translated numeric month only within the corresponding date",async()=>{
 const source=JSON.stringify([data[0],{...data[1],body:"The tides increased on October 23, 2021 near the coast."}]);
 const date=(month:number)=>async()=>JSON.stringify({overview:"Tides move the ocean.",example:"The tide rose on 2021年"+month+"月23日."});
 expect(await writeBrief(job,source,date(10))).toContain("10月23日");
 expect(await writeBrief(job,source,date(11))).toContain("Source excerpts only");
});
