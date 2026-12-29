import {it,expect,vi} from "vitest";
import {briefRisk} from "../src/brief-risk.js";
import {briefRequest,writeBrief} from "../src/web-brief.js";

const examples={
 tr:"Buzul nehri tıkamadı.",en:"The river never froze.",de:"Der Fluss fror nicht zu.",
 fr:"Le fleuve n’a jamais gelé.",es:"El río nunca se congeló.",it:"Il fiume non si è congelato.",
 pt:"O rio não congelou.",ru:"Река не замерзала.",zh:"河流没有结冰。",ja:"川は凍りませんでした。",ko:"강이 얼지 않았습니다."
} as const;
for(const lang of Object.keys(examples) as (keyof typeof examples)[]){
 it("flags negation and measurements in "+lang,()=>{
  expect(briefRisk(lang,examples[lang],"")).toBe("review");
  expect(briefRisk(lang,"５８％","")).toBe("review");
 });
}
const job=briefRequest("Research “River” and summarize two sources")!;
const receipt=JSON.stringify([
 {url:"https://en.wikipedia.org/wiki/River",body:"Rivers are natural flowing streams."},
 {url:"https://images.nasa.gov/details/RIVER",body:"The river was photographed near a forest."}
]);
const ordinary=JSON.stringify({overview:"A river is flowing water.",example:"The photograph shows a river."});
const risky=JSON.stringify({overview:"A river is flowing water.",example:"The river destroyed a forest."});
const supported='{"overview":"supported","example":"supported","conflict":false}';
const queue=(...texts:string[])=>vi.fn(async(_prompt:string,_input:unknown)=>texts.shift()!);
it("keeps the local check on simple paraphrases",async()=>{
 const worker=queue(ordinary,supported),primary=queue();
 expect(await writeBrief(job,receipt,worker,primary,"selective")).toContain("photograph");
 expect(worker).toHaveBeenCalledTimes(2);
 expect(primary).not.toHaveBeenCalled();
});
it("uses one independent decision for a flagged draft",async()=>{
 const worker=queue(risky),primary=queue('{"accept": true}');
 expect(await writeBrief(job,receipt,worker,primary,"selective")).toContain("destroyed");
 expect(worker).toHaveBeenCalledOnce();
 expect(primary).toHaveBeenCalledOnce();
 expect(primary.mock.calls[0]![1]).toMatchObject({flagged:["example"]});
});
it.each(['{"accept":false}','{"accept":false,"accept":true}','{"accept":true,"other":1}',"yes"])("never feeds a rejected draft to the next writer (%s)",async verdict=>{
 const worker=queue(risky),primary=queue(verdict,ordinary,supported);
 const response=await writeBrief(job,receipt,worker,primary,"selective");
 expect(response).toContain("photograph");
 expect(primary.mock.calls[1]).toEqual(worker.mock.calls[0]);
 expect(primary).toHaveBeenCalledTimes(3);
});
it("does not swallow verifier cancellation",async()=>{
 const primary=vi.fn().mockRejectedValue(new Error("cancelled"));
 await expect(writeBrief(job,receipt,queue(risky),primary,"selective")).rejects.toThrow("cancelled");
 expect(primary).toHaveBeenCalledOnce();
});
it("flags mixed years even when the response uses words",()=>{
 expect(briefRisk("en","The eruption happened recently.","Eruptions in 1945 and 2002.")).toBe("review");
});
it("escalates when an English source qualifies the evidence but the translation does not",()=>{
 expect(briefRisk("fr","Voici une photo du satellite.","An artist’s concept, not to scale.")).toBe("review");
});
it("keeps a single copied percentage local unless there are competing values or qualifiers",()=>{
 const line="Coverage reached 82%.";
 expect(briefRisk("en",line,"Coverage reached 82% in 2019.")).toBe("local");
 expect(briefRisk("en",line,"Coverage varied between 82% and 84%.")).toBe("review");
 expect(briefRisk("en",line,"Estimated coverage reached 82%.")).toBe("review");
 expect(briefRisk("en","It happened in 2018.","A record from 2018.")).toBe("local");
 expect(briefRisk("en","It happened in 2018.","Records from 2018 and 2022.")).toBe("review");
});
