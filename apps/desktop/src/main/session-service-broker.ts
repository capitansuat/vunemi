import {folderPlan,plannedId,folderQuestion,mixedFolderQuestion,localCandidates,tableJob,approveAllCover,createModel,type ChatModel,type ChatRequest,type ToolContext,type ToolDef,type ActionClass,type ToolMetadataContext} from '@vunemi/agent-core';
import type {SessionOptions} from './session.js';
import type {SessionConfiguration,SessionBrokerMessage,SessionContextMethod,SessionToolMetadata} from '../shared/session-coordinator.js';
interface Handle {scoped?:boolean;tool:ToolDef;source:string;revision:number;args:Record<string,unknown>;serialized:string;runId:string;used:boolean;
 /** A card made after the check (previewAfterCheck), here in main, for this call only. */
 preview?:string}
export interface SessionBrokerChannel {guard():void;signal:AbortSignal;stream(chunk:unknown):void;context(contextId:string,method:SessionContextMethod,args:unknown[]):Promise<unknown>}
/** Main-owned services. Functions, AbortSignals, provider credentials and prepared args never serialize. */
export class SessionServiceBroker {
 // Retain compact replay protection after an ordinary read has finished.
 private spentReads=new Set<string>();
 private handles=new Map<string,Handle>();private models=new Map<string,ChatModel>();
 /** "Just this once" for a switched-off tool: recorded by main from the card it showed and the user's click, never by the worker. */
 private once=new Map<string,{tool:string;serialized:string}>();
 constructor(readonly options:SessionOptions,private readonly sessionId:()=>string,private readonly locale:()=>string){}
 configuration():SessionConfiguration{const o=this.options,tools=o.tools.sources().flatMap(source=>[...o.tools.list(),...o.tools.listSwitchedOff()].filter(t=>o.tools.sourceOf(t.name)===source.source).map(t=>({source:source.source,enabled:source.enabled,revision:o.tools.revisionOf(source.source),definition:Object.fromEntries(['name','description','parameters','actionClass','takesForeground','alwaysAsk','allowSessionApproval','onDemand','untrustedOutput','record','ephemeral','stale','firstPartChars','firstPartEnd','saves','previewAfterCheck','untrustedRefusals'].filter(k=>(t as unknown as Record<string,unknown>)[k]!==undefined).map(k=>[k,(t as unknown as Record<string,unknown>)[k]])) as SessionToolMetadata['definition'],...(t.wantedFor&&{wantedFor:{source:t.wantedFor.source,flags:t.wantedFor.flags}}),...(t.avoidFor&&{avoidFor:{source:t.avoidFor.source,flags:t.avoidFor.flags}}),taskPermission:!!t.taskPermission})));return{pressureRoutes:o.pressureRoutes?.()??[],skippedRoutes:o.skippedRoutes?.()??[],largeResident:o.largeResident?.(),preferenceRows:o.preferenceRows?.()??[],recoveryModels:o.recoveryModels?.()??[],tableModels:o.tableModels?.()??[],subagentLoadMs:o.subagentLoadMs?.()??0,subagentSpec:o.subagentSpec?.(),sessionId:this.sessionId(),locale:this.locale(),tools,instructions:o.instructions?.()??'',chatInstructions:o.chatInstructions?.()??'',planBeforeRun:o.planBeforeRun?.()===true,areas:o.areas?.()??[],latestTask:o.latestTask?.(),openPage:o.openPage?.()??null,notesIndex:o.notesIndex?.()??null,topicIndex:o.topicIndex?.()??null,grants:[...o.grants],permissionEpoch:o.taskPermissions?.epoch(),hasTaskPermissions:!!o.taskPermissions,offers:Object.fromEntries(tools.flatMap(t=>{const v=o.switchedOff?.(t.definition.name);return v?[[t.definition.name,v]]:[];})),...(o.fileRoots&&{fileRoots:o.fileRoots()})};}
 private model(spec:string){let m=this.models.get(spec);if(!m){m=this.options.modelFactory?.(spec)??createModel(spec,this.options.modelConfig?.(spec));this.models.set(spec,m);}return m;}
 forgetModel(spec:string){this.models.delete(spec);}
 /** Lets exactly this call of a switched-off tool run once, with exactly these arguments; the tool's part stays off. */
 allowOnce(runId:string,callId:string,tool:string,serialized:string){this.once.set(`${runId}:${callId}`,{tool,serialized});}
 forgetOnce(runId:string,callId:string){this.once.delete(`${runId}:${callId}`);}
 private retireRead(h:Handle,id:string){
   if(h.tool.name!=="files_read" || h.tool.actionClass!=="read" || this.spentReads.size>=10050)return;
   const key=h.runId+":"+id;
   this.spentReads.add(key);
   this.handles.delete(key);
 }
 clear(){this.spentReads.clear();this.handles.clear();this.models.clear();}
 async invoke(request:SessionBrokerMessage,channel:SessionBrokerChannel):Promise<unknown>{
  const o=this.options,a=request.args;channel.guard();
  const done=async(value:unknown)=>{const v=await value;channel.guard();return v;};
  const checkContext={runId:request.runId??'',signal:channel.signal,userGoal:typeof a[3]==='string'?a[3]:undefined,assertToolActive:channel.guard};
  if(request.op==='refresh')return this.configuration();
  if(request.op==='prepareModel'){const result=a[2]===true && o.subagentSpec?.()==='auto-local' && o.largeResident?.()===a[0] ? await o.prepareModel?.(String(a[0]),a[1]===true,true) : a[1]===true ? await o.prepareModel?.(String(a[0]),true) : await o.prepareModel?.(String(a[0]));this.models.delete(String(a[0]));channel.guard();return{result,config:this.configuration(),cacheStableTools:this.model(String(a[0])).cacheStableTools===true};}
  if(request.op==='subagent.check'){
   const spec=a[0];
   if(a[1]==='review'){
    const task=o.latestTask?.();
    if(!request.runId || typeof spec!=='string' || o.subagentSpec?.()!=='auto-local' ||
       task?.activeRunId!==request.runId || !localCandidates(task.goal,o.tableModels?.()??[]).includes(spec))return false;
    return done(o.allowReviewer?.(spec) ?? false);
   }
   if(!request.runId || typeof spec!=='string' || !spec || spec!==o.subagentSpec?.())return false;
   return done(o.subagentFactory?.(spec).canOverlap?.() ?? false);
  }
  if(request.op==='subagent.chat'){
   const [spec,req]=a as [string,Omit<ChatRequest,'signal'>];
   const selected=o.subagentSpec?.();
   const task=spec!==selected ? o.latestTask?.() : undefined;
   const routed=selected==="auto-local" && task && task.activeRunId===request.runId &&
     localCandidates(task.goal,o.tableModels?.()??[]).includes(spec);
   const auto=!!task && task.activeRunId===request.runId && selected?.startsWith("vunemi:") &&
     tableJob(task.goal)?.strategy==="auto" && o.tableModels?.().includes(spec);
   if(!request.runId || !spec || (spec==="auto-local" || (spec!==selected && !auto && !routed)) || !Array.isArray(req.tools) || req.tools.length || req.toolChoice)
    throw Error('Invalid subagent request or model selection changed.');
   const child=o.subagentFactory?.(spec)??this.model(spec);
   return done(child.chat({...req,signal:channel.signal},chunk=>{channel.guard();channel.stream(chunk);}));
  }
  if(request.op.startsWith('model.')){const model=this.model(String(a[0]));if(request.op==='model.chat'){const req=a[1] as Omit<ChatRequest,'signal'>;return done(model.chat({...req,signal:channel.signal},chunk=>{channel.guard();channel.stream(chunk);}));}if(request.op==='model.contextWindow')return done(model.contextWindow?.()??null);if(request.op==='model.vision')return done(model.vision?.()??false);return done(model.firstTokenOdds?.(a[1] as never,a[2] as never,channel.signal)??null);}
  if(request.op==='tool.prepare'){
   if(!request.runId)throw Error('Tool requires emitted run owner.');const [name,id,args]=a as [string,string,Record<string,unknown>];if(typeof id!=='string'||id.length>256||this.handles.size>=512)throw Error('Invalid prepared tool handle.');
   const tool=o.tools.getAny(name),source=o.tools.sourceOf(name);if(!tool||!source)throw Error('Tool unavailable.');const key=`${request.runId}:${id}`;if(this.handles.has(key)||this.spentReads.has(key))throw Error('Tool handle already prepared.');
   const handle:Handle={tool,source,revision:o.tools.revisionOf(source),args:structuredClone(args),serialized:JSON.stringify(args),runId:request.runId,used:false};this.handles.set(key,handle);
   const metadataContext:ToolMetadataContext=Object.freeze({runId:handle.runId});
   // A card made from what the check finds waits for tool.preview, after the check.
   let preview:string|undefined;if(!tool.previewAfterCheck)try{preview=await tool.preview?.(handle.args,metadataContext);}catch{/* Match core safePreview: check still decides whether the tool is usable. */}this.assertHandle(handle,channel,false);
   let actionClass:ActionClass=tool.actionClass;try{actionClass=tool.classify?.(handle.args,metadataContext)??actionClass;}catch{}
   let scope:string|undefined,path:string|undefined;try{scope=tool.approvalScope?.(handle.args);}catch{}try{path=tool.resolveFile?.(handle.args);}catch{}
   return{preview,actionClass,scope,path,alwaysAsk:tool.alwaysAskWhen?.(handle.args)===true};
  }
  if(request.op.startsWith('tool.')){
   const [name,id,args]=a as [string,string,Record<string,unknown>];const h=this.handles.get(`${request.runId}:${id}`);if(!h||h.tool.name!==name||h.runId!==request.runId||h.serialized!==JSON.stringify(args))throw Error('Prepared tool owner or arguments changed.');
   // Taken (and spent) when the run starts: a switched-off tool runs only for the exact call the user allowed just this once.
   let once=false;if(request.op==='tool.run'&&!h.used){const key=`${request.runId}:${String(a[6])}`,granted=this.once.get(key);this.once.delete(key);once=!!granted&&granted.tool===h.tool.name&&granted.serialized===h.serialized;}
   this.assertHandle(h,channel,request.op==='tool.run'&&!once);
   const metadataContext:ToolMetadataContext=Object.freeze({runId:h.runId});
   const guard=()=>this.assertHandle(h,channel,request.op==='tool.run'&&!once);checkContext.assertToolActive=guard;
   if(request.op==='tool.check')return done(h.tool.check?.(h.args,checkContext)??null);
   if(request.op==='tool.preview'){if(!h.tool.previewAfterCheck||h.used)throw Error('No card is made here for this tool.');let card:string|undefined;try{card=await h.tool.preview?.(h.args,metadataContext);}catch{card=undefined;}channel.guard();h.preview=typeof card==='string'?card:undefined;return h.preview??null;}
   if(request.op==='tool.approveAll')return done(approveAllCover(h.tool,h.args,metadataContext).then(cover=>cover??null));
   if(request.op==='tool.permission.prepare')return done(h.tool.taskPermission?.prepare(h.args,checkContext)??null);
   if(request.op==='tool.permission.revalidate'){
     h.scoped=true;
     const valid=await done(h.tool.taskPermission?.revalidate(h.args,a[4] as never,checkContext)??false);
     if(h.used)this.retireRead(h,id);
     return valid;
   }
   if(request.op!=='tool.run'||h.used)throw Error('Tool handle already consumed.');h.used=true;
   const contextId=String(a[4]),contextState=a[5] as {readRevision?:string;expectedResearchUrl?:string;expectedPageUrl?:string;folderProjection?:boolean;taskReceipts?:unknown;desktopDocumentState?:unknown}|undefined;
   // A retained observation spends the same one-use handle as a fresh read.
   // Validate against main's current roots too, never just the worker snapshot.
   if(contextState?.readRevision!==undefined){
     if(h.source!=="files:read" || name!=="files_read" || h.tool.actionClass!=="read" ||
        typeof h.args.path!=="string" || typeof contextState.readRevision!=="string" ||
        !contextState.readRevision || h.tool.readRevision?.(h.args.path)!==contextState.readRevision)
       throw Error("File changed or permission expired.");
     guard();
     if(!h.scoped)this.retireRead(h,id);
     return {reused:true};
   }
   const notify=(method:SessionContextMethod,...args:unknown[])=>channel.context(contextId,method,args);
   const inform=(method:SessionContextMethod,...args:unknown[])=>{void notify(method,...args).catch(()=>{});};
   const ctx:ToolContext={...(h.tool.previewAfterCheck&&h.preview!==undefined&&{approvedPreview:h.preview}),runId:h.runId,callId:String(a[6]),userGoal:checkContext.userGoal,signal:channel.signal,assertToolActive:guard,handoff:reason=>notify('handoff',reason) as Promise<boolean>,offerUndo:(label,undo)=>{guard();o.onUndoOffered?.({callId:String(a[6]),tool:name,label,undo});},attach:artifact=>{inform('attach',artifact);},gallery:items=>{inform('gallery',items);},produced:item=>{inform('produced',item);},openTools:group=>{inform('openTools',group);},updateTask:input=>notify('updateTask',input) as Promise<void>,taskReceipts:()=>contextState?.taskReceipts as never??[],desktopDocumentState:()=>contextState?.desktopDocumentState as never??{receipts:[],uncertain:false},recordDesktopAppendIntent:()=>notify('recordDesktopAppendIntent') as Promise<void>,recordDesktopEvidence:evidence=>{inform('recordDesktopEvidence',evidence);},recordOutcomeEvidence:evidence=>{inform('recordOutcomeEvidence',evidence);}};
   // Bind confirmation to this prepared call. Send only a flag with the
   // successful reply, never browser identifiers or a separate racing event.
   let navigationVerified = false;
   if (name === "browser_open_url" && h.source === "apps:request" && ctx.callId === h.runId + ".navigation.call") {
     ctx.confirmNavigation = (browser, url) => {
       navigationVerified = browser === h.args.browser && url === h.args.url;
     };
   }
   if(contextState?.folderProjection===true){
     // Re-derive the query in main. No model-supplied filter, roots or projection.
     const goal=ctx.userGoal??"";
     const item=folderPlan(goal)?.steps.find((_,i)=>ctx.callId===plannedId(h.runId,i));
     const request=item?.name==="files_list" ? item : ctx.callId===h.runId+".folder.call" ?
       folderQuestion(goal)??mixedFolderQuestion(goal) : undefined;
     if(name!=="files_list" || h.source!=="files:read" || h.tool.actionClass!=="read" ||
        !request || request.path!==h.args.path)
       throw Error("Folder query does not match the approved read.");
     ctx.folderQuery=request.query;
   }
   const journal=o.tableJournal;
   if(journal && name==="files_read" && h.tool.actionClass==="read" && ctx.callId){
     const call=ctx.callId;
     ctx.tableRead=(version,load)=>journal.read(h.runId,call,version,load);
   }
   if(name==="page_goto" && String(a[6]).startsWith(h.runId+".evidence.") &&
      (h.source!=="browser:read" || h.args.purpose!=="research" || h.args.new_tab!==true ||
       typeof h.args.url!=="string" || !h.tool.canReadPublic?.(h.args.url)))
     throw Error("Only public background research pages may be opened in this plan.");
   if(contextState?.expectedResearchUrl!==undefined){
     if(name!=="page_read" || h.source!=="browser:read" || h.tool.actionClass!=="read" ||
        !h.tool.canReadPublic?.(contextState.expectedResearchUrl))throw Error("Invalid public research source.");
     ctx.expectedResearchUrl=contextState.expectedResearchUrl;
   }
   const checkPage=()=>{
     if(contextState?.expectedPageUrl!==undefined && (name!=="page_read" || h.source!=="browser:read" ||
        h.tool.actionClass!=="read" || o.openPage?.()?.url!==contextState.expectedPageUrl))
       throw Error("Active page changed. Please check the current tab and retry.");
   };
   checkPage();
   const output=await h.tool.run(h.args,ctx);guard();checkPage();let modelOutput=output;try{modelOutput=await h.tool.forModel?.(output)??output;}catch{/* A model-facing projection cannot invalidate an already completed tool effect. */}if(!h.scoped)this.retireRead(h,id);return{output,modelOutput,...(navigationVerified ? {navigationVerified:true} : {})};
  }
  switch(request.op){
   case 'authorize':return done(o.authorize?.(a[0] as never));
   case 'grant.before':return done(o.standingGrant?.()?.before(String(a[0]),a[1],channel.signal)??{refuse:'This task has no standing permission. Nothing was done.'});
   case 'grant.allows':return done(o.standingGrant?.()?.allows(String(a[0]),a[1])??false);
   case 'grant.uncertain':o.standingGrant?.()?.onUncertain?.();return null;
   case 'redact':return done(o.redact?.(String(a[0]))??String(a[0]));
   case 'loadImage':return done(o.loadImage?.(a[0] as never));
   case 'readImageText':return done(o.readImageText?.(a[0] as never));
   case 'recall':return done(o.recall?.(String(a[0]))??{notes:[],topic:[]});
   case 'readMentions':return done(o.readMentions?.(a[0] as never,Number(a[1]))??[]);
   case 'libraryIndex':return done(o.libraryIndex?.(String(a[0]),new Set(a[1] as string[]))??null);
   case 'switchOn':{const name=String(a[0]),source=o.tools.sourceOf(name),revision=source?o.tools.revisionOf(source):undefined;await o.switchOn?.(name);channel.guard();if(source&&o.tools.isEnabled(source))for(const h of this.handles.values())if(h.runId===request.runId&&h.source===source&&h.revision===revision&&o.tools.getAny(h.tool.name)===h.tool)h.revision=o.tools.revisionOf(source);return this.configuration();}
   case 'untrusted':o.onUntrustedOutput?.(String(a[0]),String(a[1]));return;
   case 'history':o.onHistory?.(a[0] as never);return;
   case 'checkpoint':await o.onCheckpoint?.(a[0] as never);return;
   case 'settled':if(a[1]===true && o.subagentSpec?.()==='auto-local' && typeof a[0]==='string' && o.latestTask?.()?.activeRunId===a[0])await o.onRunSettled?.(String(a[0]),true);else await o.onRunSettled?.(String(a[0]));for(const key of this.spentReads)if(key.startsWith(String(a[0])+':'))this.spentReads.delete(key);for(const[k,h]of this.handles)if(h.runId===a[0])this.handles.delete(k);for(const k of this.once.keys())if(k.startsWith(`${String(a[0])}:`))this.once.delete(k);return;
   case 'afterRun':o.afterRun?.({runId:String(a[0]),model:this.model(String(a[1])),words:a[2] as string[],status:a[3]==='max_steps'?'max_steps':'done',answer:typeof a[4]==='string'?a[4]:''});return;
   case 'keepOutput':return o.keptOutputs?.keep(String(a[0]),String(a[1]),Number(a[2]));
   default:throw Error('Unknown session service.');
  }
 }
 private assertHandle(h:Handle,c:SessionBrokerChannel,requireEnabled=true){c.guard();if(this.options.tools.getAny(h.tool.name)!==h.tool||this.options.tools.sourceOf(h.tool.name)!==h.source||this.options.tools.revisionOf(h.source)!==h.revision||requireEnabled&&!this.options.tools.isEnabled(h.source))throw Error('Tool registration changed.');}
}
