import {sessionError,fromSessionError} from '../../src/shared/session-coordinator.js';
import {expect,it,vi} from 'vitest';
import {isContextOverflow,ProviderError,ToolRegistry,type ToolDef} from '@vunemi/agent-core';
import {SessionServiceBroker,type SessionBrokerChannel} from '../../src/main/session-service-broker.js';
const channel=():SessionBrokerChannel=>({guard:()=>{},signal:new AbortController().signal,stream:()=>{},context:vi.fn(async()=>undefined)});
function fixture(tool:ToolDef,enabled=true){const tools=new ToolRegistry().register(tool,'fixture');if(!enabled)tools.setEnabled('fixture',false);const options={tools,grants:new Set<string>(),emit:()=>{},authorize:()=>({kind:'allow' as const}),onUntrustedOutput:()=>{},switchOn:()=>tools.setEnabled('fixture',true)};const broker=new SessionServiceBroker(options,()=> 'session',()=> 'en');let id=1;return{tools,broker,request:(op:any,args:unknown[],c=channel())=>broker.invoke({kind:'service',epoch:'e',sessionId:'session',runId:'run',id:id++,op,args},c)};}
it('main retains original prepared args across preview/check/run without serializing receipts',async()=>{const prepared=new WeakSet<object>(),run=vi.fn(async(args)=>{expect(prepared.has(args)).toBe(true);return'output';});const f=fixture({name:'fixture',description:'Synthetic',parameters:{type:'object',properties:{}},actionClass:'read',preview:async args=>{prepared.add(args);return'Preview';},check:args=>prepared.has(args)?null:'Lost args',run});expect(await f.request('tool.prepare',['fixture','handle',{x:1}])).toMatchObject({preview:'Preview'});expect(await f.request('tool.check',['fixture','handle',{x:1}])).toBeNull();expect(await f.request('tool.run',['fixture','handle',{x:1},'goal','ctx',{},'call'])).toMatchObject({output:'output'});await expect(f.request('tool.run',['fixture','handle',{x:1},'goal','ctx',{},'call'])).rejects.toThrow(/consumed/);expect(run).toHaveBeenCalledOnce();});
it('offered disabled tool can preflight but only exact accepted enable refreshes the prepared registration',async()=>{const run=vi.fn(async()=> 'written'),f=fixture({name:'fixture',description:'Synthetic',parameters:{type:'object',properties:{}},actionClass:'write-local',check:(_a,c)=>{c?.assertToolActive();return null;},run},false);await f.request('tool.prepare',['fixture','handle',{}]);expect(await f.request('tool.check',['fixture','handle',{}])).toBeNull();await expect(f.request('tool.run',['fixture','handle',{},'goal','ctx',{},'call'])).rejects.toThrow(/registration/);await f.request('switchOn',['fixture']);expect(await f.request('tool.run',['fixture','handle',{},'goal','ctx',{},'call'])).toMatchObject({output:'written'});expect(run).toHaveBeenCalledOnce();});
it('changed registry or args never dispatches the original prepared call',async()=>{const run=vi.fn(async()=> 'output'),tool={name:'fixture',description:'Synthetic',parameters:{type:'object' as const,properties:{}},actionClass:'read' as const,run},f=fixture(tool);await f.request('tool.prepare',['fixture','handle',{x:1}]);await expect(f.request('tool.run',['fixture','handle',{x:2},'goal','ctx',{},'call'])).rejects.toThrow(/arguments/);f.tools.unregister('fixture');f.tools.register({...tool},'fixture');await expect(f.request('tool.run',['fixture','handle',{x:1},'goal','ctx',{},'call'])).rejects.toThrow(/registration/);expect(run).not.toHaveBeenCalled();});
it('append intent acknowledgment is a true awaited pre-effect barrier',async()=>{let acknowledge!:()=>void,effects=0;const f=fixture({name:'fixture',description:'Synthetic',parameters:{type:'object',properties:{}},actionClass:'write-local',run:async(_a,c)=>{await c.recordDesktopAppendIntent?.();effects++;return'written';}}),c=channel();c.context=vi.fn(()=>new Promise<void>(resolve=>acknowledge=resolve));await f.request('tool.prepare',['fixture','handle',{}]);const pending=f.request('tool.run',['fixture','handle',{},'goal','ctx',{},'call'],c);await Promise.resolve();expect(effects).toBe(0);acknowledge();await pending;expect(effects).toBe(1);});

it('transport preserves explicit nonretryable native error classification',()=>{const original=Object.assign(Error('Synthetic read failed'),{retryable:false,deliveryUnknown:true,operationId:'synthetic-operation'});expect(fromSessionError(sessionError(original))).toMatchObject({retryable:false,deliveryUnknown:true,operationId:'synthetic-operation'});});

it('projection failure after a completed effect returns raw output without retrying the effect',async()=>{const effect=vi.fn(async()=> 'Actual completed output'),f=fixture({name:'fixture',description:'Synthetic',parameters:{type:'object',properties:{}},actionClass:'write-local',run:effect,forModel:()=>{throw Error('Synthetic projection failure');}});await f.request('tool.prepare',['fixture','handle',{}]);expect(await f.request('tool.run',['fixture','handle',{},'goal','ctx',{},'call'])).toEqual({output:'Actual completed output',modelOutput:'Actual completed output'});expect(effect).toHaveBeenCalledOnce();});
it('a switched-off tool runs only for the exact call main allowed just this once, and only once',async()=>{
 const run=vi.fn(async()=> 'written'),f=fixture({name:'fixture',description:'Synthetic',parameters:{type:'object',properties:{}},actionClass:'write-local',run},false);
 // No record from main: refused, as before.
 await f.request('tool.prepare',['fixture','h1',{v:1}]);
 await expect(f.request('tool.run',['fixture','h1',{v:1},'goal','ctx',{},'call-1'])).rejects.toThrow(/registration/);
 // Recorded for another call, or for other arguments: refused.
 f.broker.allowOnce('run','call-2','fixture',JSON.stringify({v:2}));
 await f.request('tool.prepare',['fixture','h2',{v:1}]);
 await expect(f.request('tool.run',['fixture','h2',{v:1},'goal','ctx',{},'call-2'])).rejects.toThrow(/registration/);
 // The exact call: runs once, the part stays off, and the permission is spent.
 f.broker.allowOnce('run','call-3','fixture',JSON.stringify({v:3}));
 await f.request('tool.prepare',['fixture','h3',{v:3}]);
 expect(await f.request('tool.run',['fixture','h3',{v:3},'goal','ctx',{},'call-3'])).toMatchObject({output:'written'});
 expect(f.tools.isEnabled('fixture')).toBe(false);
 await f.request('tool.prepare',['fixture','h4',{v:3}]);
 await expect(f.request('tool.run',['fixture','h4',{v:3},'goal','ctx',{},'call-3'])).rejects.toThrow(/registration/);
 expect(run).toHaveBeenCalledOnce();
});

it.each([false,true])('metadata uses the validated handle owner, not model args (late preview=%s)',async late=>{
 const seen:unknown[]=[],preview=vi.fn(async(args,ctx)=>{seen.push(ctx);expect(args.runId).toBe('forged');return ctx?.runId==='run'?'Correct run target':'Wrong target';}),classify=vi.fn((_args,ctx)=>{seen.push(ctx);return ctx?.runId==='run'?'read' as const:'outbound' as const;}),cover=vi.fn((_args,ctx)=>{seen.push(ctx);return ctx?.runId==='run'?{key:'site:run.example',site:'run.example'}:undefined;});
 const f=fixture({name:'fixture',description:'Synthetic',parameters:{type:'object',properties:{}},actionClass:'outbound',...(late?{previewAfterCheck:true as const}:{}),preview,classify,approveAll:cover,run:async()=> 'output'});
 const args={runId:'forged',ref:7};
 const prepared=await f.request('tool.prepare',['fixture','metadata',args]);
 expect(prepared).toMatchObject({actionClass:'read'});
 if(late)expect(await f.request('tool.preview',['fixture','metadata',args])).toBe('Correct run target');else expect(prepared).toMatchObject({preview:'Correct run target'});
 expect(await f.request('tool.approveAll',['fixture','metadata',args])).toEqual({key:'site:run.example',site:'run.example'});
 expect(preview).toHaveBeenCalledOnce();expect(classify).toHaveBeenCalledOnce();expect(cover).toHaveBeenCalledOnce();
 expect(seen).toHaveLength(3);for(const context of seen){expect(context).toEqual({runId:'run'});expect(Object.isFrozen(context)).toBe(true);}
});
it('foreign owners, forged arguments and stale registration cannot invoke prepared metadata',async()=>{
 const preview=vi.fn(async()=> 'Card'),cover=vi.fn(()=>({key:'site:run.example',site:'run.example'}));
 const tool:ToolDef={name:'fixture',description:'Synthetic',parameters:{type:'object',properties:{}},actionClass:'outbound',previewAfterCheck:true,preview,approveAll:cover,run:async()=> 'output'},f=fixture(tool);
 const args={runId:'forged'};await f.request('tool.prepare',['fixture','metadata-owner',args]);
 await expect(f.broker.invoke({kind:'service',epoch:'e',sessionId:'session',runId:'other-run',id:902,op:'tool.approveAll',args:['fixture','metadata-owner',args]},channel())).rejects.toThrow(/owner|arguments/);
 await expect(f.request('tool.preview',['fixture','metadata-owner',{runId:'run'}])).rejects.toThrow(/arguments/);
 f.tools.unregister('fixture');f.tools.register({...tool},'fixture');
 await expect(f.request('tool.approveAll',['fixture','metadata-owner',args])).rejects.toThrow(/registration/);
 expect(preview).not.toHaveBeenCalled();expect(cover).not.toHaveBeenCalled();
});
it('an owner expiring during asynchronous early preview prevents metadata classification',async()=>{
 let live=true;const c=channel();c.guard=()=>{if(!live)throw Error('Owner expired.');};
 const classify=vi.fn(()=> 'read' as const),f=fixture({name:'fixture',description:'Synthetic',parameters:{type:'object',properties:{}},actionClass:'outbound',preview:async()=>{live=false;return'Card';},classify,run:async()=> 'output'});
 await expect(f.request('tool.prepare',['fixture','expired',{}],c)).rejects.toThrow('Owner expired.');
 expect(classify).not.toHaveBeenCalled();
});

it("recognises a local context overflow after the real coordinator round trip",()=>{
  const message="HTTP 400 request (9002 tokens) exceeds the available context size (8192 tokens)";
  const provider=new ProviderError("http",message,"http://localhost:1234");
  expect(isContextOverflow(fromSessionError(structuredClone(sessionError(provider))))).toBe(true);
  expect(isContextOverflow(fromSessionError(sessionError(Error(message))))).toBe(false);
});

it("limits automatic worker requests to the current task and installed candidates without tools", async () => {
  const f = fixture({name:"test",description:"test",parameters:{type:"object",properties:{}},actionClass:"read",run:async()=>""});
  const spec = "vunemi:gemma-3-4b-it-q4_k_m";
  const chat = vi.fn(async () => ({text:"ok"}));
  let activeRunId = "run";
  Object.assign(f.broker.options, {
    subagentSpec: () => "auto-local",
    tableModels: () => [spec],
    latestTask: () => ({goal:'"/tmp/test.csv" alanlarını listele.',activeRunId}),
    subagentFactory: () => ({id:spec,chat}),
  });
  const request = (id = spec, tools: string[] = []) => f.request("subagent.chat", [id, {tools}]);
  await expect(request()).resolves.toEqual({text:"ok"});
  await expect(request("auto-local")).rejects.toThrow(/Invalid subagent/);
  await expect(request("vunemi:other")).rejects.toThrow(/Invalid subagent/);
  await expect(request(spec, ["files_read"])).rejects.toThrow(/Invalid subagent/);
  activeRunId = "different";
  await expect(request()).rejects.toThrow(/Invalid subagent/);
  expect(chat).toHaveBeenCalledOnce();
});

it.each(["before","during","stable"])("checks the approved browser URL %s the read",async phase=>{
  const expectedPageUrl="https://example.org/a";
  let url=phase==="before"?"https://example.org/b":expectedPageUrl;
  const run=vi.fn(async()=>{
    if(phase==="during")url="https://example.org/b";
    return "text";
  });
  const tools=new ToolRegistry().register({name:"page_read",description:"read",parameters:{type:"object",properties:{}},actionClass:"read",run},"browser:read");
  const broker=new SessionServiceBroker({tools,grants:new Set<string>(),emit:()=>{},authorize:()=>({kind:"allow"}),
    onUntrustedOutput:()=>{},openPage:()=>({title:"Tab",url})},()=>"session",()=>"en");
  const request=(id:number,op:"tool.prepare"|"tool.run",args:unknown[])=>broker.invoke({
    kind:"service",epoch:"e",sessionId:"session",runId:"run",id,op,args},channel());
  await request(1,"tool.prepare",["page_read","handle",{}]);
  const result=request(2,"tool.run",["page_read","handle",{},"goal","ctx",{expectedPageUrl},"call"]);
  if(phase==="stable")await expect(result).resolves.toMatchObject({output:"text"});
  else await expect(result).rejects.toThrow(/Active page changed/);
  expect(run).toHaveBeenCalledTimes(phase==="before"?0:1);
});

import {t as localized} from "@vunemi/i18n";
import {createFileTools,Roots} from "@vunemi/files";
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

it("refuses to overwrite a file changed during approval across the session broker",async()=>{
  const root=mkdtempSync(join(tmpdir(),"broker619-"));
  try {
    const path=join(root,"draft.txt");
    writeFileSync(path,"old");
    const tool=createFileTools({roots:new Roots([root]),shadowDir:join(root,"backup")}).find(t=>t.name==="files_write")!;
    const f=fixture(tool);
    const call=()=>["files_write","target",{path,content:"replacement"}];
    await f.request("tool.prepare",call());
    expect(await f.request("tool.check",call())).toBeNull();
    await f.request("tool.preview",call());
    writeFileSync(path,"user revision");
    await expect(f.request("tool.run",[...call(),"goal","ctx",{},"call1"])).rejects.toThrow(localized("files.targetChanged"));
    expect(readFileSync(path,"utf8")).toBe("user revision");
  } finally {rmSync(root,{recursive:true,force:true});}
});

it("spends retained read handles once, checks main roots and refuses a revoked revision",async()=>{
  let revision:string|undefined="v1:current";
  const run=vi.fn(async()=>"not called");
  const tools=new ToolRegistry().register({name:"files_read",description:"read",parameters:{type:"object",properties:{path:{type:"string"}}},
    actionClass:"read",readRevision:()=>revision,run},"files:read");
  const broker=new SessionServiceBroker({tools,grants:new Set<string>(),emit:()=>{},authorize:()=>({kind:"allow"}),onUntrustedOutput:()=>{}},()=>"session",()=>"en");
  let id=0;
  const send=(op:"tool.run"|"tool.prepare",args:unknown[])=>broker.invoke({kind:"service",epoch:"e",sessionId:"session",runId:"run",id:++id,op,args},channel());
  const prepare=(handle:string)=>["files_read",handle,{path:"/example.txt"}];
  const use=(handle:string)=>send("tool.run",[...prepare(handle),undefined,"ctx",{readRevision:"v1:current"},"run.evidence.0.call"]);
  await send("tool.prepare",prepare("one"));
  expect(await use("one")).toEqual({reused:true});
  await expect(use("one")).rejects.toThrow();
  await send("tool.prepare",prepare("two"));
  revision=undefined;
  await expect(use("two")).rejects.toThrow(/expired/);
  expect(run).not.toHaveBeenCalled();
});
