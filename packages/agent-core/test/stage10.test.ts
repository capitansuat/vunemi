import {tableReview} from "../src/independent.js";
import {it,expect,vi} from "vitest";
import {Subtasks} from "../src/subtask.js";
import type {ChatModel} from "../src/provider.js";

const args={id:"parts",role:"analyze",sources:["a","b","c","d"],question:"Analyze each source independently."};
const usage={promptTokens:20,completionTokens:4,ttftMs:1,tokensPerSec:2};
function setup(){
  const pool=new Subtasks();
  for (const id of args.sources)pool.remember(id,"read",JSON.stringify({id:"stock",value:id==="c"?2:1,unit:"kg"}));
  return pool;
}

it.each([true,false])("runs independent lanes within the resource limit (%s) and joins in input order",async allow=>{
  const pool=setup(), order:string[]=[];
  let release!:()=>void;
  const done=new Promise<void>(r=>release=r);
  const worker=(name:string):ChatModel=>({id:name,canOverlap:async()=>allow,chat:async req=>{
    expect(req.tools).toEqual([]);
    const data=JSON.parse(req.messages[1]!.content.split("\n")[1]!);
    expect(data.sources).toHaveLength(1);
    const id=data.sources[0].id;
    order.push(name+id);
    if(allow && id==="a")await done;
    if(id==="d")release();
    return {text:"secret "+id,toolCalls:[],usage};
  }});
  const parent=worker("p"),child=worker("g");
  const plan=await pool.plan(args,parent,child);
  const meter=vi.fn();
  const result=await pool.execute(args,child,new AbortController().signal,meter,async s=>s.replace("secret","filtered"),undefined,plan);
  expect(order).toEqual(allow?["ga","pb","pd","gc"]:["ga","pb","gc","pd"]);
  expect(result.parts?.map(p=>p.source)).toEqual(args.sources);
  expect(result.summary).not.toContain("secret");
  expect(result.summary.split("\n").map(s=>JSON.parse(s)[0])).toEqual(args.sources);
  expect(result.conflicts).toEqual(args.sources);
  expect(result.checkSources).toEqual(args.sources);
  expect(meter).toHaveBeenCalledTimes(4);
  expect(pool.available).toBe(false);
});

it("keeps dependencies, comparisons and single-model calls together",async()=>{
  const pool=setup();
  const child={id:"child",canOverlap:vi.fn(async()=>true),chat:vi.fn()};
  const main={id:"main",chat:vi.fn()};
  expect(await pool.plan(args,child,child)).toBeUndefined();
  expect(await pool.plan({...args,dependsOn:["other"]},main,child)).toBeUndefined();
  expect(await pool.plan({...args,question:"Compare each source independently across files"},main,child)).toBeUndefined();
  expect(await pool.plan({...args,sources:["a","unknown"]},main,child)).toBeUndefined();
  expect(child.canOverlap).not.toHaveBeenCalled();
  pool.requireSerial();
  expect((await pool.plan(args,main,child))?.parallel).toBe(false);
});

it("keeps failed evidence visible and identifies conflicting measurements",async()=>{
  const pool=new Subtasks();
  for(const id of args.sources)pool.remember(id,"read","plain");
  const child:ChatModel={id:"c",canOverlap:async()=>true,chat:async()=>({text:"AA-12,15",toolCalls:[],usage})};
  let n=0;
  const parent:ChatModel={id:"p",chat:async()=>{
    if(++n===2)throw Error("private failure");
    return {text:"AA-12,18",toolCalls:[],usage};
  }};
  const output=await pool.execute(args,child,new AbortController().signal,vi.fn(),async s=>s,undefined,await pool.plan(args,parent,child));
  expect(output.parts?.[3]?.status).toBe("failed");
  expect(output.conflicts?.sort()).toEqual(["a","b","c"]);
  expect(output.checkSources).toEqual(args.sources);
  expect(JSON.stringify(output)).not.toContain("private failure");
});

it("cancels both lanes without dispatching queued work",async()=>{
  const pool=setup(),ctrl=new AbortController();
  let started=0,exited=0;
  const chat:ChatModel["chat"]=async req=>{
    const stopped=new Promise<never>((_,reject)=>req.signal.addEventListener("abort",()=>{exited++;reject(Error("stop"));}));
    if(++started===2)ctrl.abort();
    return stopped;
  };
  const child={id:"child",chat,canOverlap:async()=>true};
  const plan=await pool.plan(args,{id:"parent",chat},child);
  await expect(pool.execute(args,child,ctrl.signal,vi.fn(),async s=>s,undefined,plan)).rejects.toThrow();
  expect([started,exited]).toEqual([2,2]);
});

it.each([["24 kg",false],["24 g",true],["25 kg",true]] as const)("compares repeated measurements with optional units (%s)",async(value,conflict)=>{
  const pool=new Subtasks();
  pool.remember("a","read","AA-12");pool.remember("b","read","AA-12");
  const child:ChatModel={id:"child",chat:async()=>({text:"| AA-12 | 24 |\nAA-12, 24 kg",toolCalls:[],usage})};
  const parent:ChatModel={id:"main",chat:async()=>({text:"AA-12, "+value,toolCalls:[],usage})};
  const pair={...args,sources:["a","b"]};
  const output=await pool.execute(pair,child,new AbortController().signal,vi.fn(),async s=>s,undefined,await pool.plan(pair,parent,child));
  expect(output.conflicts).toEqual(conflict?["a","b"]:undefined);
});

it("detects incorrect row filters and values on simple structured tables",()=>{
  const csv="data.csv\npart,status,m\nP1,open,45\nP2,closed,2";
  const question="Return open rows only";
  expect(tableReview(csv,question,"P1,45")).toBe(false);
  expect(tableReview(csv,question,"P1,45\nP2,2")).toBe(true);
  expect(tableReview(csv,question,"P1,2")).toBe(true);
  expect(tableReview(csv,"Describe","P1,2")).toBe(false);
});

it("detects conflicts from source tables even when summaries omit the measured values",async()=>{
  const pool=setup();
  for (const [id,value] of [["a",7],["b",8],["c",9]] as const)
    pool.remember(id,"read","part,status,m\nP1,"+(id==="c"?"closed":"open")+","+value+"\nP2,open,20");
  const child:ChatModel={id:"child",chat:async()=>({text:"Only P2,20",toolCalls:[],usage})};
  const batch={...args,sources:["a","b","c"],question:"Analyze each file independently. Extract open rows only."};
  const plan=await pool.plan(batch,{...child,id:"parent"},child);
  const result=await pool.execute(batch,child,new AbortController().signal,vi.fn(),async s=>s,undefined,plan);
  expect(result.conflicts).toEqual(["a","b"]);
  expect(result.checkSources).toEqual(["a","b"]);
});
