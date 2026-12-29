import {it,expect,vi} from "vitest";
import {briefRequest,writeBrief} from "../src/web-brief.js";
const job=briefRequest("Research “Waves” and summarize two sources")!;
const receipt=(text:string)=>JSON.stringify([
 {url:"https://en.wikipedia.org/wiki/Waves",body:"Waves transfer energy across water."},
 {url:"https://images.nasa.gov/details/SEA",body:text}
]);
const answer=JSON.stringify({overview:"Waves transfer energy.",example:"An image shows waves on water."});
const verified='{"overview":"supported","example":"supported","conflict":false}';
const queue=(...values:string[])=>vi.fn(async()=>values.shift()!);
const simple="An image shows waves on the water surface.";
it.each(["A survey from 2001 was repeated in 2010.","The illustration is not to scale.","Two studies reported conflicting results."])("starts directly on the primary for %s",async text=>{
 const main=queue(answer,verified),worker=queue();
 expect(await writeBrief(job,receipt(text),worker,main,"selective")).toContain(" [2]");
 expect(worker).not.toHaveBeenCalled();
 expect(main).toHaveBeenCalledTimes(2);
});
it("uses a research work preference without skipping verification or retrying a rejected primary",async()=>{
 const main=queue(answer,"{}"),worker=queue();
 expect(await writeBrief(job,receipt(simple),worker,main,"selective",true)).toMatch(/^Source excerpts only/);
 expect(worker).not.toHaveBeenCalled();
 expect(main).toHaveBeenCalledTimes(2);
});
it("preserves single-model operation regardless of a preference",async()=>{
 const only=queue(answer);
 expect(await writeBrief(job,receipt(simple),only,undefined,false,true)).toContain(" [2]");
 expect(only).toHaveBeenCalledOnce();
});
