import {it,expect,vi} from "vitest";
import {researchSearch} from "../src/research-search.js";
import {researchJSON} from "../src/public-read.js";
const signal=new AbortController().signal;
const wiki=[{pages:[{title:"Gezeiten",key:"Gezeiten"}]},{title:"Gezeiten",extract:"Gezeiten beschreiben die natürlichen Veränderungen des Wasserstands."},[{code:"en",title:"Tides"}]];
const article={source:"MED",id:"123456",title:"Tides",abstractText:"Tides and marine energy are measured using satellite documentation of the water surface. ".repeat(2)};
it("searches a local article and a separate publisher without trusting a returned URL",async()=>{
 const results=[...wiki,{collection:{items:[{data:[{nasa_id:"TEST-001",title:"Tides",description:article.abstractText,href:"https://example.org"}]}]}}];
 const get=vi.fn(async(_url:URL)=>results.shift());
 const hits=await researchSearch("Gezeiten","de",signal,get);
 expect(hits.map(x=>x.url)).toEqual(["https://de.wikipedia.org/wiki/Gezeiten","https://images.nasa.gov/details/TEST-001"]);
 expect(get.mock.calls[3]![0].searchParams.get("q")).toBe("Tides");
});
it("uses a matching publication when there is no relevant image record",async()=>{
 const results=[...wiki,{}, {resultList:{result:[article]}}];
 const hits=await researchSearch("Gezeiten","de",signal,async()=>results.shift());
 expect(hits[1]?.url).toBe("https://europepmc.org/article/MED/123456");
});
it("rejects an untrusted destination without trying the network",async()=>{
 for(const u of ["https://images-api.nasa.gov.fake.example/search","https://127.0.0.1/search","https://en.wikipedia.org/admin","https://user@www.ebi.ac.uk/europepmc/webservices/rest/search"])
  expect(await researchJSON(new URL(u),signal)).toBeUndefined();
});
it("honors cancellation and never guesses a page",async()=>{
 const get=vi.fn(async()=>({pages:[]}));
 await expect(researchSearch("Gezeiten","de",AbortSignal.abort(),get)).rejects.toThrow();
 expect(get).not.toHaveBeenCalled();
 await expect(researchSearch("Gezeiten","de",signal,get)).rejects.toThrow(/matching/);
});
it("requires an exact title when the search endpoint is unavailable",async()=>{
 const results=[undefined,...wiki.slice(1),{}, {resultList:{result:[article]}}];
 const hits=await researchSearch("Gezeiten","de",signal,async()=>results.shift());
 expect(hits[0]?.url).toBe("https://de.wikipedia.org/wiki/Gezeiten");
 const wrong=[undefined,{...wiki[1],title:"Different topic"}];
 await expect(researchSearch("Gezeiten","de",signal,async()=>wrong.shift())).rejects.toThrow("No matching article");
});
it("rejects acronym-only and substring matches for ordinary topic names",async()=>{
 const results=[...wiki,{}, {resultList:{result:["TIDES","peptides"].map(word=>({...article,title:word,abstractText:(word+" is a medical instrument used in a study. ").repeat(3)}))}}];
 await expect(researchSearch("Gezeiten","de",signal,async()=>results.shift())).rejects.toThrow("No matching second publisher");
});
it("keeps the title retry on the same publisher and checks its caption",async()=>{
 const results=[...wiki,{collection:{items:[]}},{collection:{items:[{data:[{nasa_id:"NEW-001",title:"Tides",description:article.abstractText}]}]}}];
 const get=vi.fn(async(_url:URL)=>results.shift());
 const hits=await researchSearch("Gezeiten","de",signal,get);
 expect(hits[1]?.url).toBe("https://images.nasa.gov/details/NEW-001");
 expect(get.mock.calls[4]![0].searchParams.get("title")).toBe("Tides");
});
