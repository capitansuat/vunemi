import { afterEach, expect, it, vi } from 'vitest';
import { approveAllCover, runAgent, ToolRegistry, DEFAULT_POLICY, type ToolContext, type ToolDef, type AgentEvent } from '@vunemi/agent-core';
import { BrowserController } from '../src/controller.js';
import { createBrowserTools } from '../src/tools.js';
import { PageDriver } from '../src/page.js';
import type { BrowserBackend } from '../src/backend.js';
afterEach(()=>vi.restoreAllMocks());
async function fixture(){
 const urls:Record<string,string>={A:'https://user.example/page',B:'https://research.example/page'};
 const drivers=new Map<string,any>();
 const backend:BrowserBackend={kind:'embedded',connected:true,listTabs:async()=>Object.entries(urls).map(([targetId,url])=>({targetId,url,title:targetId})),openTab:async()=> 'B',closeTab:async()=>{},activateTab:async()=>{},onDetach:()=>()=>{},close:async()=>{},attach:async id=>{
  const facts=(ref:number)=>id==='A'||ref===3?{tag:'button',form:{method:'post'}}:ref===1?{tag:'a',href:'https://research.example/docs'}:{tag:'button'};
  const names=id==='A'?['User A','User A','User A','User A']:['Research docs','Statistics filter','Submit','Delete'];
  const driver={navigate:async(url:string)=>{urls[id]=url;},settle:async()=>{},location:async()=>({url:urls[id]!,title:id}),axNodes:async()=>[{nodeId:'root',role:{value:'RootWebArea'},name:{value:id},childIds:['1','2','3','4']},...[1,2,3,4].map(ref=>({nodeId:String(ref),parentId:'root',backendDOMNodeId:ref,role:{value:ref===1?'link':'button'},name:{value:names[ref-1]}}))],elementKinds:async(refs:number[])=>new Map(refs.map(ref=>[ref,id==='A'||ref===3?'posts':ref===1?'link':'other'])),elementFacts:vi.fn(async(refs:number[])=>new Map(refs.map(ref=>[ref,facts(ref)]))),click:vi.fn(async()=>{})};
  drivers.set(id,driver);return{driver}as any;
 }};
 vi.spyOn(PageDriver,'attach').mockImplementation(async session=>(session as any).driver);
 const browser=new BrowserController(async()=>backend);browser.follow('A');await browser.describe();
 const tools=createBrowserTools(browser),click=tools.find(t=>t.name==='page_click')!;
 const ctx={runId:'real-run',signal:new AbortController().signal,assertToolActive(){},handoff:async()=>false,attach(){}} as unknown as ToolContext;
 await tools.find(t=>t.name==='page_goto')!.run({url:urls.B,purpose:'research'},ctx);
 return{browser,click,ctx,drivers,urls};
}
it('metadata for a run on B uses B even while the user selected A, never a forged args owner',async()=>{
 const f=await fixture(),metadata={runId:'real-run'},args={ref:1,runId:'forged'};
 expect((f.click.classify as any)(args,metadata)).toBe('read');
 expect(await (f.click.preview as any)(args,metadata)).toContain('Research docs');
 expect(await f.click.check!({ref:2},f.ctx as any)).toBeNull();
 expect(f.drivers.get('B').elementFacts).toHaveBeenCalledWith([2]);
 expect(f.drivers.get('A').elementFacts).not.toHaveBeenCalled();
 expect(await (approveAllCover as any)(f.click,{ref:2},metadata)).toEqual({key:'site:research.example',site:'research.example',trusted:false});
 expect(f.browser.host()).toBe('user.example');
});
it('ordinary outbound B clicks gain one explicit task-site approval, while POST and Delete keep their cards',async()=>{
 const f=await fixture(),events:AgentEvent[]=[],calls=[2,2,3,4];let turn=0,asked=0;
 await runAgent({runId:'real-run',policy:{...DEFAULT_POLICY,outbound:'ask'},goal:'Inspect player statistics filters',tools:new ToolRegistry().register(f.click),model:{id:'fixture',async chat(){const ref=calls[turn++];return{text:ref?'':'Done',toolCalls:ref?[{id:String(turn),name:'page_click',argumentsText:JSON.stringify({ref})}]:[],usage:{promptTokens:1,completionTokens:1,ttftMs:1,tokensPerSec:1}};}},emit:event=>events.push(event),requestApproval:async()=>++asked===1?{kind:'approve_all'}:{kind:'approve'},maxSteps:6});
 const cards=events.filter((e):e is Extract<AgentEvent,{type:'approval.required'}>=>e.type==='approval.required');
 expect(cards,JSON.stringify(events.filter(event=>event.type==='tool.finished'))).toHaveLength(3);expect(cards[0]?.approveAll?.site).toBe('research.example');
 expect(cards.slice(1).every(card=>card.approveAll===undefined)).toBe(true);
 expect(f.drivers.get('B').click).toHaveBeenCalledTimes(4);expect(f.drivers.get('A').click).not.toHaveBeenCalled();
});
it('unknown refs, changed live host, and settled metadata never receive site coverage',async()=>{
 const f=await fixture(),metadata={runId:'real-run'};
 expect(await (approveAllCover as any)(f.click,{ref:999},metadata)).toBeUndefined();
 f.urls.B='https://other.example/page';expect(await (approveAllCover as any)(f.click,{ref:2},metadata)).toBeUndefined();
 await f.browser.releaseRun('real-run');
 expect(()=>(f.click.classify as any)({ref:2},metadata)).toThrow(/settled/);
 await expect((f.click.preview as any)({ref:2},metadata)).rejects.toThrow(/settled/);
 expect(await (approveAllCover as any)(f.click,{ref:2},metadata)).toBeUndefined();
});

it.each(["before","during","unchanged"])("binds a research read to its owned tab and checks navigation %s",async phase=>{
  const {browser,ctx,drivers,urls}=await fixture();
  const expected=urls.B!;
  const driver=drivers.get("B");
  driver.readContent=vi.fn(async()=>{
    if(phase==="during")urls.B="https://research.example/other";
    return {url:expected,title:"Research",markdown:"Page evidence",whole:"Page evidence",reader:"main",truncated:0};
  });
  if(phase==="before")urls.B="https://research.example/other";
  const result=browser.asRun(ctx.runId!,()=>browser.read(2000,expected));
  if(phase==="unchanged")await expect(result).resolves.toContain("Page evidence");
  else await expect(result).rejects.toThrow(/research tab changed/);
  expect(driver.readContent).toHaveBeenCalledTimes(phase==="before"?0:1);
});
