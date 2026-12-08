import {it,expect,vi} from 'vitest';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runAgent,ToolRegistry,DEFAULT_POLICY,type AgentEvent} from '@vunemi/agent-core';
import {Sentinel} from '../../sentinel/src/index.js';
import {BoundActions,type BoundAction} from '../src/bound-actions.js';
import {createBrowserTools} from '../src/tools.js';
import type {BrowserController} from '../src/controller.js';
function fixture(mode:'hidden'|'external'|'headless'|'visible'='hidden'){
 let epoch=1,ref=1,loaderId='doc1',url='https://en.wikipedia.org/wiki/Main_Page';
 let host={unlocked:true,foregroundPid:mode==='visible'?20:12,cursor:{x:10,y:10}};
 let afterPrepare=()=>{},onPerform=()=>{},afterReadback=()=>{};
 let unchanged=false;let destinationOverride:string|undefined,factsOverride:Record<string,unknown>={};
 const destination=()=>`https://en.wikipedia.org/wiki/Article_${ref}`;
 const readback=vi.fn(async(target?:number)=>{if(target!==undefined&&target!==ref)throw Error('stale old ref');afterReadback();return{text:'Article link',title:'Wikipedia',refs:[ref],labels:[{ref,role:'link',name:'Article link'}],scrollX:0,scrollY:0};});
 const driver={strictState:async()=>({url,loaderId,frameId:'main',width:800,height:600,scale:1,scrollX:0,scrollY:0}),strictReadback:readback,
 strictPrepare:async(a:BoundAction)=>{if(a.ref!==ref)throw Error('stale target');afterPrepare();return{ref,x:20,y:20,label:'Article link',facts:{tag:'a',href:destination(),...factsOverride}};},
 strictPerform:vi.fn(async(_a:BoundAction,_plan:unknown,guard:()=>Promise<void>)=>{await guard();onPerform();await guard();url=destinationOverride??destination();loaderId=`doc${++ref}`;}),strictRelease:async()=>{}};
 const strictFollow=vi.fn(async(_url:string,guard:()=>Promise<void>)=>{await guard();onPerform();await guard();if(!unchanged){url=destinationOverride??destination();loaderId=`doc${++ref}`;}});
 const followDriver={...driver,strictPrepareFollow:driver.strictPrepare,strictFollow};
 const adapter={targetId:'research',ownerId:'native',kind:mode==='external'?'managed-browser' as const:'owned-web-content' as const,headless:mode==='headless'?true as const:undefined,hostPid:20,backgroundInputEpoch:mode==='hidden'?1:undefined,driver:followDriver,assertNavigationAllowed:async()=>{},assertOwned:async()=>{if(epoch!==1)throw Error('target epoch revoked');}};
 const path=join(mkdtempSync(join(tmpdir(),'hidden-native-')),'journal');
 const bound=new BoundActions({operationJournalPath:path,observeHost:async()=>structuredClone(host)},async()=>adapter);
 const move=()=>{host={...host,foregroundPid:host.foregroundPid===20?99:20,cursor:{x:host.cursor.x+1,y:host.cursor.y+1}};};
 return{bound,adapter,driver:followDriver,strictFollow,unchanged:()=>unchanged=true,path,move,facts:(v:Record<string,unknown>)=>factsOverride=v,ref:()=>ref,redirect:(v:string)=>destinationOverride=v,revoke:()=>epoch++,lock:()=>{host.unlocked=false;},prepare:(fn:()=>void)=>afterPrepare=fn,perform:(fn:()=>void)=>onPerform=fn,readback:(fn:()=>void)=>afterReadback=fn};
}
const context=()=>({runId:'run',signal:new AbortController().signal,assertToolActive:vi.fn()});
async function checked(f:ReturnType<typeof fixture>){const b=await f.bound.observe('run'),a:BoundAction={bindingId:b.bindingId,action:'click',ref:f.ref()};await f.bound.check(a,'run');return a;}
it('hidden native cursor/focus motion before dispatch, during input and during new-page readback is safe',async()=>{
 const f=fixture(),a=await checked(f);f.prepare(f.move);f.perform(f.move);f.readback(f.move);
 const result=await f.bound.act(a,context());
 expect(result.delivery).toBe('delivered');expect(result).toHaveProperty('observation.url','https://en.wikipedia.org/wiki/Article_1');
 expect(f.driver.strictReadback).toHaveBeenLastCalledWith();expect(f.strictFollow).toHaveBeenCalledTimes(1);expect(f.driver.strictPerform).not.toHaveBeenCalled();
 expect(readFileSync(f.path,'utf8').trim().split('\n').map(v=>JSON.parse(v).phase)).toEqual(['prepared','dispatched','result']);
 await expect(f.bound.act(a,context())).rejects.toThrow(/used/);
 const fresh=result.observation!;const next:BoundAction={bindingId:fresh.bindingId,action:'click',ref:fresh.readback.refs![0]!};
 await f.bound.check(next,'run');expect((await f.bound.act(next,context())).observation?.url).toBe('https://en.wikipedia.org/wiki/Article_2');
});
it('an exact same-host GET commit returns a new binding and reads no stale ref',async()=>{
 const f=fixture(),a=await checked(f),result=await f.bound.act(a,context());
 expect(result.observation?.bindingId).not.toBe(a.bindingId);
 expect(result.observation).toMatchObject({url:'https://en.wikipedia.org/wiki/Article_1',loaderId:'doc2',readback:{refs:[2]}});
 expect(f.driver.strictReadback.mock.calls.every(call=>call.length===0)).toBe(true);
});
it.each(['epoch','lock','abort','tool'])('hidden child %s revocation prevents input',async failure=>{
 const f=fixture(),a=await checked(f),ctx=context();
 if(failure==='epoch')f.revoke();if(failure==='lock')f.lock();
 if(failure==='abort'){const abort=new AbortController();abort.abort();ctx.signal=abort.signal;}
 if(failure==='tool')ctx.assertToolActive.mockImplementation(()=>{throw Error('tool revoked');});
 await expect(f.bound.act(a,ctx)).rejects.toThrow();expect(f.driver.strictPerform).not.toHaveBeenCalled();
});
it.each(['external','headless'] as const)('%s cursor movement still prevents input',async mode=>{
 const f=fixture(mode),a=await checked(f);f.prepare(f.move);
 await expect(f.bound.act(a,context())).rejects.toThrow(/foreground|focus|cursor/);expect(f.driver.strictPerform).not.toHaveBeenCalled();
});
it('visible native foreground still yields to the user',async()=>{
 const f=fixture('visible');await expect(checked(f)).rejects.toThrow(/foreground/);expect(f.driver.strictPerform).not.toHaveBeenCalled();
});
it.each(['https://other.example/article','https://en.wikipedia.org/wiki/Unexpected'])('unexpected landing %s is unknown and never replayed',async destination=>{
 const f=fixture(),a=await checked(f);f.redirect(destination);
 await expect(f.bound.act(a,context())).rejects.toMatchObject({deliveryUnknown:true});
 const next=await f.bound.observe('run');await expect(f.bound.check({bindingId:next.bindingId,action:'click',ref:f.ref()},'run')).rejects.toThrow(/blocked|unknown/);
 expect(f.strictFollow).toHaveBeenCalledTimes(1);expect(f.driver.strictPerform).not.toHaveBeenCalled();
});
it('real Sentinel and runAgent execute two same-host navigations with one explicit bulk approval',async()=>{
 const f=fixture();f.perform(f.move);f.readback(f.move);let latest='',step=0;
 const browser={observeBound:async(id:string)=>{const b=await f.bound.observe(id);latest=b.bindingId;return b;},asRun:async<T>(_id:string,work:()=>Promise<T>)=>work(),asRunMetadata:<T>(_id:string,work:()=>T)=>work(),previewBound:(a:BoundAction)=>f.bound.preview(a),checkBound:(a:BoundAction,id:string)=>f.bound.check(a,id),coverBound:(a:BoundAction,id:string)=>f.bound.cover(a,id),actBound:(a:BoundAction,ctx:ReturnType<typeof context>)=>f.bound.act(a,ctx),signedInUnapproved:()=>null};
 const tools=createBrowserTools(browser as unknown as BrowserController).filter(t=>['page_target_observe','page_target_act'].includes(t.name));
 const sentinel=new Sentinel({policy:DEFAULT_POLICY,grants:new Set()}),events:AgentEvent[]=[];let approvals=0;
 await runAgent({runId:'run',goal:'Read two Wikipedia articles',tools:tools.reduce((r,t)=>r.register(t),new ToolRegistry()),authorize:r=>sentinel.check(r),onUntrustedOutput:(text,tool)=>sentinel.noteUntrusted(text,tool),emit:e=>events.push(e),requestApproval:async()=>{approvals++;return{kind:'approve_all'};},model:{id:'fixture',async chat(){step++;const name=step%2?'page_target_observe':'page_target_act';return{text:step>4?'Done':'',toolCalls:step>4?[]:[{id:String(step),name,argumentsText:JSON.stringify(step%2?{}:{bindingId:latest,action:'click',ref:f.ref()})}],usage:{promptTokens:1,completionTokens:1,ttftMs:1,tokensPerSec:1}};}},maxSteps:6});
 expect(events.filter(e=>e.type==='tool.finished'&&!e.ok)).toEqual([]);
 const cards=events.filter((e):e is Extract<AgentEvent,{type:'approval.required'}>=>e.type==='approval.required');
 expect(approvals).toBe(1);expect(cards).toHaveLength(1);expect(cards[0]?.approveAll?.site).toBe('en.wikipedia.org');expect(f.strictFollow).toHaveBeenCalledTimes(2);expect(f.driver.strictPerform).not.toHaveBeenCalled();expect(f.ref()).toBe(3);
});

it.each(['post','script','sensitive','external'])('%s changed document retains unknown delivery',async kind=>{
 const f=fixture(kind==='external'?'external':'hidden');
 if(kind==='post')f.facts({form:{method:'post'}});if(kind==='script')f.facts({clickHandler:true});if(kind==='sensitive')f.facts({href:'https://en.wikipedia.org/delete'});
 const a=await checked(f);await expect(f.bound.act(a,context())).rejects.toMatchObject({deliveryUnknown:true});expect(f.driver.strictPerform).toHaveBeenCalledTimes(1);expect(f.strictFollow).not.toHaveBeenCalled();
});
it.each(['epoch','lock','document'])('revocation during new-page readback (%s) remains unknown',async kind=>{
 const f=fixture(),a=await checked(f);
 f.readback(kind==='epoch'?f.revoke:kind==='lock'?f.lock:()=>{f.adapter.driver.strictState=async()=>({url:'https://en.wikipedia.org/wiki/Unexpected',loaderId:'other',frameId:'main',width:800,height:600,scale:1,scrollX:0,scrollY:0});});
 await expect(f.bound.act(a,context())).rejects.toMatchObject({deliveryUnknown:true});expect(f.strictFollow).toHaveBeenCalledTimes(1);expect(f.driver.strictPerform).not.toHaveBeenCalled();
});

it('unchanged old document is never delivered for a semantic link follow, and never falls back to mouse',async()=>{
 const f=fixture(),a=await checked(f);f.unchanged();
 await expect(f.bound.act(a,context())).rejects.toMatchObject({deliveryUnknown:true});
 expect(f.strictFollow).toHaveBeenCalledTimes(1);expect(f.driver.strictPerform).not.toHaveBeenCalled();
});
it('requested destination policy is enforced before any navigation or mouse input',async()=>{
 const f=fixture(),a=await checked(f);f.adapter.assertNavigationAllowed=async()=>{throw Error('destination blocked');};
 await expect(f.bound.act(a,context())).rejects.toThrow(/destination blocked/);
 expect(f.strictFollow).not.toHaveBeenCalled();expect(f.driver.strictPerform).not.toHaveBeenCalled();
});
