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

it("retries a single local writer with clean evidence and checks the new claim",async()=>{
 const bad=JSON.stringify({...good,example:"A turbine was measured at 999 metres."});
 const writer=queue(bad,candidate,yes);
 expect(await writeBrief(job,receipt,writer,undefined,true)).toContain(good.example);
 expect(writer).toHaveBeenCalledTimes(3);
 expect(writer.mock.calls[1]![0]).not.toEqual(writer.mock.calls[0]![0]);
 expect(writer.mock.calls[1]![1]).toEqual(writer.mock.calls[0]![1]);
 expect(JSON.stringify(writer.mock.calls.slice(1))).not.toContain("999");
});
it("stops at a source conflict or a failed replacement audit",async()=>{
 const conflict=queue(candidate,JSON.stringify({...verdict,conflict:true}));
 expect(await writeBrief(job,receipt,conflict,undefined,true)).toMatch(/^Source excerpts only/);
 expect(conflict).toHaveBeenCalledTimes(2);
 const unknown=JSON.stringify({...verdict,example:"unknown"});
 const retry=queue(candidate,unknown,JSON.stringify({...good,example:"An offshore farm is visible."}),unknown);
 expect(await writeBrief(job,receipt,retry,undefined,true)).toMatch(/^Source excerpts only/);
 expect(retry).toHaveBeenCalledTimes(4);
});
it("rewrites overlong text without truncating it or passing it to the auditor",async()=>{
 const long=JSON.stringify({...good,example:"Offshore ".repeat(50)+"wind."});
 const writer=queue(long,candidate,yes);
 expect(await writeBrief(job,receipt,writer,undefined,true)).toContain(good.example);
 expect(writer).toHaveBeenCalledTimes(3);
 expect(JSON.stringify(writer.mock.calls.slice(1))).not.toContain("Offshore Offshore");
 expect(await writeBrief(job,receipt,queue(long,long,yes),undefined,true)).toMatch(/^Source excerpts only/);
});
it("keeps Korean claims with the right source and rejects foreign fragments",async()=>{
 const data=JSON.parse(receipt);
 data[0]={url:"https://ko.wikipedia.org/wiki/Wind",body:"풍력 터빈은 바람의 에너지를 이용하여 전기를 생산하는 장치이다."};
 const pair={overview:"풍력 터빈은 전기를 만든다.",example:"해안 근처의 해상 풍력 단지가 촬영되었다."};
 const writer=queue(JSON.stringify({...pair,example:"해안 근처의 搭载 풍력 단지이다."}),JSON.stringify(pair),yes);
 const result=await writeBrief({...job,lang:"ko"},JSON.stringify(data),writer,undefined,true);
 expect(result).toContain(pair.example);
 expect(result).not.toContain("搭载");
 expect(Object.keys(writer.mock.calls[2]![1] as object)).toEqual(["topic","first","overview","second","example"]);
});
it("checks a simulation without requiring credit names and keeps the qualifier",async()=>{
 const data=JSON.parse(receipt);
 data[0]={url:"https://es.wikipedia.org/wiki/Luz",body:"La luz es una forma de radiación electromagnética."};
 data[1].body="This computer-simulated image shows a star. Light from the star is distorted. Credits: NASA, ESA, Anderson.";
 const pair={overview:"La luz es una forma de radiación.",example:"Una imagen simulada muestra una estrella."};
 const source=JSON.stringify(data);
 const writer=queue(JSON.stringify({...pair,example:"Una fotografía muestra una estrella."}),JSON.stringify(pair),yes);
 expect(await writeBrief({...job,lang:"es"},source,writer,undefined,true)).toContain(pair.example);
 expect(writer).toHaveBeenCalledTimes(3);
});
it("checks the Chinese overview against its own evidence",async()=>{
 const data=JSON.parse(receipt);
 data[0]={url:"https://zh.wikipedia.org/wiki/Moon",body:"月球是地球唯一的天然衛星，也是我們在夜空中看到的明亮天體之一。"};
 data[1].body="A full moon was photographed by an astronaut.";
 const pair={overview:"月球是地球唯一的天然卫星。",example:"一名宇航员拍摄了满月的照片。"};
 const writer=queue(JSON.stringify(pair),yes);
 expect(await writeBrief({...job,lang:"zh"},JSON.stringify(data),writer,undefined,true)).toContain(pair.overview);
 expect(Object.keys(writer.mock.calls[1]![1] as object)).toEqual(["topic","first","overview","second","example"]);
});
