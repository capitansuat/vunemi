import {expect,it,vi} from "vitest";
import {researchSearch} from "../src/research-search.js";
import {createBrowserTools} from "../src/tools.js";
import type {ToolContext} from "@vunemi/agent-core";

const signal=new AbortController().signal;
const wiki=[{pages:[{title:"Aurora",key:"Aurora"}]},{title:"Aurora",extract:"Aurora is a natural light display in Earth's sky, caused by particles."}];
it("prefers the publisher's own matching topic page",async()=>{
 const replies=[...wiki];
 const get=vi.fn(async()=>replies.shift());
 const read=vi.fn(async()=>"Aurora is a natural light display in Earth's sky produced by energetic particles.");
 const hits=await researchSearch("Aurora","en",signal,get,read);
 expect(hits.map(s=>s.url)).toEqual(["https://en.wikipedia.org/wiki/Aurora","https://science.nasa.gov/aurora/"]);
 expect(get).toHaveBeenCalledTimes(2);
});
it("declines a namesake caption and unrelated research acronym",async()=>{
 const replies=[...wiki,{collection:{items:[{data:[{nasa_id:"ABC",title:"Aurora",description:"Aurora is the name of a small town. ".repeat(5)}]}]}},
   {resultList:{result:[{source:"MED",id:"ABC",title:"AURORA",abstractText:"The AURORA project compared response rates in a survey. ".repeat(4)}]}}];
 await expect(researchSearch("Aurora","en",signal,async()=>replies.shift(),async()=>undefined)).rejects.toThrow(/second publisher/);
});
it("does not search for document text in place of an explicit topic",async()=>{
 const ctx={signal,runId:"one",userGoal:'Research "Aurora" using two web sources and compare them with /notes.txt.'} as ToolContext;
 const search=createBrowserTools({} as never).find(t=>t.name==="page_search")!;
 await expect(search.run({query:"private words"},ctx)).rejects.toThrow(/Unapproved/);
});
