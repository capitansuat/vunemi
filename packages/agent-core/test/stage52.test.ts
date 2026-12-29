import {it,expect,vi} from "vitest";
import {briefRequest,writeBrief} from "../src/web-brief.js";

const job=briefRequest('Research “Wind energy” and summarize two sources')!;
const receipt=JSON.stringify([
 {url:"https://en.wikipedia.org/wiki/Wind_energy",body:"Wind turbines convert wind into electricity."},
 {url:"https://images.nasa.gov/details/WIND",body:"An offshore wind farm was photographed near the coast."}
]);
const good={overview:"Wind turbines produce electricity.",example:"An offshore wind farm was photographed."};
const candidate=JSON.stringify(good);
const verdict={overview:"supported",example:"supported",conflict:false};
const yes=JSON.stringify(verdict);
const queue=(...replies:string[])=>vi.fn(async(_prompt:string,_data:unknown)=>replies.shift()!);
it.each([
 JSON.stringify({...verdict,overview:"unknown"}),
 JSON.stringify({...verdict,example:"contradicted"}),
 JSON.stringify({...verdict,conflict:true}),
 JSON.stringify({...verdict,conflict:"false"}),
 '{"conflict":true,'+yes.slice(1),
 '{"overview":"supported","example":"supported"}',
 '{"overview":"supported","example":"supported","conflict":false,"url":"x"}',
 "yes",candidate
])("isolates rejected drafts and checks the replacement (%s)",async verdict=>{
 const worker=queue(JSON.stringify({...good,example:"The turbines harmed coastal birds."}),verdict);
 const primary=queue(candidate,yes);
 const result=await writeBrief(job,receipt,worker,primary,true);
 expect(result).toContain(good.example);
 expect(worker).toHaveBeenCalledTimes(2);
 expect(primary).toHaveBeenCalledTimes(2);
 expect(primary.mock.calls[0]).toEqual(worker.mock.calls[0]);
 expect(JSON.stringify(primary.mock.calls)).not.toContain("birds");
 expect(primary.mock.calls[1]![1]).toMatchObject({...good,first:expect.stringContaining("Wind"),second:expect.stringContaining("coast")});
});
it("falls back to labelled source text after a second failed audit",async()=>{
 const second=queue(candidate,JSON.stringify({...verdict,conflict:true}));
 const result=await writeBrief(job,receipt,queue(candidate,"null"),second,true);
 expect(result).toMatch(/^Source excerpts only/);
 expect(result).not.toContain(good.overview);
 expect(second).toHaveBeenCalledTimes(2);
});
it("does not audit malformed drafts or change the legacy path",async()=>{
 const invalid=queue("{}");
 const legacy=queue(candidate);
 expect(await writeBrief(job,receipt,invalid,undefined,true)).toMatch(/^Source excerpts only/);
 expect(invalid).toHaveBeenCalledOnce();
 expect(await writeBrief(job,receipt,legacy)).toContain(good.overview);
 expect(legacy).toHaveBeenCalledOnce();
});
it("propagates audit cancellation without triggering another model",async()=>{
 const primary=queue(candidate,yes);
 const worker=vi.fn().mockResolvedValueOnce(candidate).mockRejectedValueOnce(new Error("cancelled"));
 await expect(writeBrief(job,receipt,worker,primary,true)).rejects.toThrow("cancelled");
 expect(primary).not.toHaveBeenCalled();
});
it("checks boolean verdicts strictly on compact models",async()=>{
 const positive=JSON.stringify({overview:true,example:true,conflict:false});
 expect(await writeBrief(job,receipt,queue(candidate,positive),undefined,"compact")).toContain(good.example);
 expect(await writeBrief(job,receipt,queue(candidate,yes),undefined,"compact")).toMatch(/^Source excerpts only/);
});
it("rejects a historical range attributed to a later event even after model approval",async()=>{
 const data=JSON.parse(receipt);
 data[1].body="A survey in 2023 revisited the original study in 1998 that identified 24–30 turbines.";
 const produce=(year:string)=>queue(JSON.stringify({...good,example:"The study in "+year+" identified 24 to 30 turbines."}),yes);
 expect(await writeBrief(job,JSON.stringify(data),produce("2023"),undefined,true)).toMatch(/^Source excerpts only/);
 expect(await writeBrief(job,JSON.stringify(data),produce("1998"),undefined,true)).toContain("identified 24 to 30");
});
