import {afterEach,expect,it,vi} from 'vitest';
import {ToolRegistry} from '@vunemi/agent-core';
import {SessionCoordinatorHost} from '../../src/main/session-coordinator-host.js';
const empty=()=>({running:false,paused:false,queued:[],lastAnswer:'',words:[],grants:[]});
class Child{messages:any[]=[];handlers=new Map<string,Array<(v:any)=>void>>();kill=vi.fn(()=>true);postMessage(m:unknown){this.messages.push(m);}on(event:string,fn:(v:any)=>void){this.handlers.set(event,[...(this.handlers.get(event)??[]),fn]);}emit(message:any){for(const fn of this.handlers.get('message')??[])fn(message);}send(value:any){const init=this.messages[0];this.emit({...value,epoch:init.epoch,sessionId:'session'});}ready(){this.send({kind:'ready',state:empty()});}}
const hosts:SessionCoordinatorHost[]=[];afterEach(()=>hosts.splice(0).forEach(h=>h.dispose()));
function fixture(){const child=new Child(),emit=vi.fn(),settled=vi.fn(async()=>{}),opts={tools:new ToolRegistry(),grants:new Set<string>(),emit,authorize:()=>({kind:'allow' as const}),onUntrustedOutput:()=>{},onRunSettled:settled},host=new SessionCoordinatorHost({spawn:()=>child,options:opts,locale:()=> 'en',sessionId:()=> 'session'});hosts.push(host);return{child,host,opts};}
it('duplicate ready never resends outstanding submit commands',async()=>{const f=fixture(),submitted=f.host.submit('Question','synthetic:model');f.child.ready();const commands=()=>f.child.messages.filter(m=>m.kind==='command');expect(commands()).toHaveLength(1);f.child.ready();expect(commands()).toHaveLength(1);const command=commands()[0];f.child.send({kind:'result',id:command.id,ok:true,value:null,state:empty()});await submitted;});
it('a persistence callback exception stops worker and rejects pending command without uncaught emitter errors',async()=>{const f=fixture();f.opts.emit.mockImplementation(()=>{throw Error('Synthetic persistence failure');});const started=f.host.start('Question','synthetic:model'),failure=started.catch(e=>e);f.child.ready();expect(()=>f.child.send({kind:'event',event:{type:'run.started',runId:'run',goal:'Question',model:'m',at:1},state:{...empty(),running:true}})).not.toThrow();expect(await failure).toMatchObject({message:'Synthetic persistence failure'});expect(f.child.kill).toHaveBeenCalled();await vi.waitFor(()=>expect(f.opts.onRunSettled).toHaveBeenCalledWith('run'));expect(f.host.running).toBe(true);expect(f.opts.onRunSettled).toHaveBeenCalledWith('run');});
it('malformed state fails closed instead of indexing unknown process data',async()=>{const f=fixture(),submitted=f.host.submit('Question','synthetic:model'),failure=submitted.catch(e=>e);expect(()=>f.child.send({kind:'ready',state:{running:false}})).not.toThrow();expect(await failure).toMatchObject({message:'Malformed session state.'});expect(f.child.kill).toHaveBeenCalled();});
it('old completed owners cannot invoke action services even before the worker goes idle',async()=>{const f=fixture(),submitted=f.host.submit('Question','synthetic:model');f.child.ready();const cmd=f.child.messages.find(m=>m.kind==='command');f.child.send({kind:'result',id:cmd.id,ok:true,value:null,state:{...empty(),running:true}});await submitted;f.child.send({kind:'event',event:{type:'run.started',runId:'run',goal:'Question',model:'m',at:1},state:{...empty(),running:true}});f.child.send({kind:'event',event:{type:'run.finished',runId:'run',status:'done',at:2},state:{...empty(),running:true}});f.child.send({kind:'service',id:22,op:'authorize',args:[{}],runId:'run'});await vi.waitFor(()=>expect(f.child.messages.find(m=>m.kind==='service-result'&&m.id===22)).toMatchObject({ok:false}));});

it('late old permission epoch state cannot resurrect main policy grants',async()=>{const f=fixture();let policy=0;(f.opts as any).taskPermissions={epoch:()=>({registration:0,policy,task:0})};const submitted=f.host.submit('Question','synthetic:model');f.child.ready();const cmd=f.child.messages.find(m=>m.kind==='command');f.child.send({kind:'result',id:cmd.id,ok:true,value:null,state:{...empty(),grants:['old-scope'],permissionEpoch:{registration:0,policy:0,task:0}}});await submitted;expect(f.opts.grants.has('old-scope')).toBe(true);policy++;f.opts.grants.clear();f.child.send({kind:'state',state:{...empty(),grants:['old-scope'],permissionEpoch:{registration:0,policy:0,task:0}}});expect(f.opts.grants.size).toBe(0);});
it('stale permission revoke neither sends command nor cancels a live model service',async()=>{const f=fixture(),submitted=f.host.submit('Question','synthetic:model');f.child.ready();const cmd=f.child.messages.find(m=>m.kind==='command');f.child.send({kind:'result',id:cmd.id,ok:true,value:null,state:{...empty(),running:true}});await submitted;f.child.send({kind:'event',event:{type:'run.started',runId:'new-run',goal:'Question',model:'m',at:1},state:{...empty(),running:true}});const before=f.child.messages.length;await expect(f.host.revokeTaskPermission({sessionId:'session',runId:'old-run',grantId:'old',expectedRevision:1})).rejects.toThrow(/Stale/);expect(f.child.messages).toHaveLength(before);expect(f.child.kill).not.toHaveBeenCalled();});

it('worker crash expires cached task-permission badges and never replays the pending work',async()=>{const child=new Child(),snapshots:any[]=[],host=new SessionCoordinatorHost({spawn:()=>child,sessionId:()=> 'session',locale:()=> 'en',onPermissionsChanged:snapshot=>snapshots.push(snapshot),options:{tools:new ToolRegistry(),grants:new Set(),emit:()=>{},authorize:()=>({kind:'allow'}),onUntrustedOutput:()=>{},onRunSettled:async()=>{}}});hosts.push(host);const started=host.start('Question','synthetic:model'),failure=started.catch(e=>e);child.ready();const active={revision:3,sessionId:'session',runId:'run',grants:[{grantId:'grant',status:'active',remainingUses:7}]};child.send({kind:'event',event:{type:'run.started',runId:'run',goal:'Question',model:'m',at:1},state:{...empty(),running:true,permissions:active}});expect(snapshots.at(-1).grants[0].status).toBe('active');for(const listener of child.handlers.get('exit')??[])listener(1);expect(await failure).toBeInstanceOf(Error);expect(snapshots.at(-1)).toMatchObject({revision:4,grants:[{status:'expired',endedReason:'run-ended'}]});expect(snapshots.at(-1).grants.some((g:any)=>g.status==='active'||g.status==='exhausted')).toBe(false);expect(child.messages.filter(m=>m.kind==='command')).toHaveLength(1);});
it('a watch quote gone between start and its echo refuses that run cleanly: no crash, no actions, no quote',async()=>{
 const f=fixture(),quote={version:1 as const,kind:'watch' as const,watchId:'w1',at:5,text:'Lamp now £39.00'};let stored=true;
 (f.opts as any).validateQuotedSource=(s:any)=>{if(!stored)throw Error('Quoted watch report is unknown.');return s;};
 const started=f.host.start('What changed?','synthetic:model',[],{quotedSource:quote});f.child.ready();
 stored=false; // the watch is deleted, or its event cut, before the echo
 f.child.send({kind:'event',event:{type:'run.started',runId:'run',goal:'What changed?',model:'m',quotedSource:quote,at:1},state:{...empty(),running:true}});
 expect(f.child.kill).not.toHaveBeenCalled();
 expect(f.opts.emit).toHaveBeenCalledWith({type:'run.started',runId:'run',goal:'What changed?',model:'m',at:1});
 const stop=f.child.messages.find(m=>m.kind==='command'&&m.method==='stop');expect(stop).toBeDefined();
 f.child.send({kind:'event',event:{type:'run.finished',runId:'run',status:'stopped',at:2},state:empty()});
 expect(f.opts.emit).toHaveBeenLastCalledWith({type:'run.finished',runId:'run',status:'failed',detail:'Quoted watch report is unknown.',at:2});
 f.child.send({kind:'result',id:stop.id,ok:true,value:null,state:empty()});
 const cmd=f.child.messages.find(m=>m.kind==='command'&&m.method==='start');f.child.send({kind:'result',id:cmd.id,ok:true,value:'failed',state:empty()});
 expect(await started).toBe('failed');
});

it.each(['cleared', 'host-restarted'])('an invalid browser receipt (%s) fails only its run and leaves the child usable', async mode => {
 const {BrowserSelectionReceipts}=await import('../../src/main/browser-selection.js');
 const {validateQuotedSource}=await import('../../src/main/quoted-source.js');
 const f=fixture();let receipts=new BrowserSelectionReceipts();
 const quote=receipts.create({tabId:'tab',action:'explain',url:'https://example.com/item',title:'Item',text:'Selected passage'},'session')!;
 (f.opts as any).validateQuotedSource=(value:unknown)=>validateQuotedSource(value,'session',[],undefined,(id,session)=>receipts.lookup(id,session));
 const started=f.host.start('Explain selection','synthetic:model',[],{quotedSource:quote});
 const result=started.catch(error=>error);f.child.ready();
 if(mode==='cleared')receipts.clear();else receipts=new BrowserSelectionReceipts();
 expect(()=>f.child.send({kind:'event',event:{type:'run.started',runId:'browser-run',goal:'Explain selection',model:'m',quotedSource:quote,at:1},state:{...empty(),running:true}})).not.toThrow();
 expect(f.child.kill).not.toHaveBeenCalled();
 expect(f.opts.emit).toHaveBeenCalledWith({type:'run.started',runId:'browser-run',goal:'Explain selection',model:'m',at:1});
 const stop=f.child.messages.find(m=>m.kind==='command'&&m.method==='stop');expect(stop).toBeDefined();
 f.child.send({kind:'service',id:701,op:'authorize',args:[{}],runId:'browser-run'});
 await vi.waitFor(()=>expect(f.child.messages.find(m=>m.kind==='service-result'&&m.id===701)).toMatchObject({ok:false}));
 f.child.send({kind:'event',event:{type:'run.finished',runId:'browser-run',status:'stopped',at:2},state:empty()});
 expect(f.opts.emit).toHaveBeenLastCalledWith({type:'run.finished',runId:'browser-run',status:'failed',detail:'Quoted browser selection receipt is unknown.',at:2});
 f.child.send({kind:'result',id:stop.id,ok:true,value:null,state:empty()});
 const command=f.child.messages.find(m=>m.kind==='command'&&m.method==='start');
 f.child.send({kind:'result',id:command.id,ok:true,value:'failed',state:empty()});expect(await result).toBe('failed');
 const next=f.host.submit('New ordinary question','synthetic:model');
 const nextCommand=f.child.messages.findLast(m=>m.kind==='command'&&m.method==='submit');
 f.child.send({kind:'result',id:nextCommand.id,ok:true,value:null,state:empty()});await expect(next).resolves.toBeNull();
 expect(f.child.kill).not.toHaveBeenCalled();
});

it("opens a recovered conversation during startup without replaying old commands",async()=>{
  const first=new Child(),next=new Child();
  let id="old";
  const host=new SessionCoordinatorHost({spawn:()=>id==="old"?first:next,
    options:{tools:new ToolRegistry(),grants:new Set(),authorize:()=>({kind:"allow" as const}),emit:()=>{},onUntrustedOutput:()=>{}},
    sessionId:()=>id,locale:()=>"en"});
  hosts.push(host);
  const stale=host.load([]).catch(e=>e);
  id="session";
  const restored=host.load([]);
  expect(await stale).toBeInstanceOf(Error);
  expect(first.kill).toHaveBeenCalledOnce();
  first.ready();
  next.ready();
  const commands=next.messages.filter(m=>m.kind==="command");
  expect(commands.map(c=>c.method)).toEqual(["load"]);
  next.send({kind:"result",id:commands[0].id,ok:true,state:empty()});
  await restored;
});
