import {it,expect,vi} from "vitest";
import { AppScriptError, prepareChrome } from "@vunemi/apps";
import { QuickBrowserChain, STEP } from "../../src/main/quick-browser.js";

const pin={window:1,tab:1,count:2,url:"https://example.com/"};
function safari(duplicate=false){
  const action=vi.fn(()=>true);
  const t={index:()=>1,url:()=>pin.url};
  const tabs={length:2,url:()=>[pin.url,duplicate?pin.url:"https://example.org/"]};
  const app={running:()=>true,windows:[{id:()=>1,tabs,currentTab:()=>t}],activate:vi.fn(),doJavaScript:action};
  const step=new Function("Application",STEP+"\nreturn run;")(()=>app);
  return {action,app,perform:()=>step([JSON.stringify({app:"Safari",action:"zoom",pin})])};
}
it("refuses indistinguishable Safari tabs before dispatch",()=>{
  const {perform,app,action}=safari(true);
  expect(perform).toThrow("Ambiguous Safari");
  expect(action).not.toHaveBeenCalled();
  expect(app.activate).not.toHaveBeenCalled();
});
it("does not steal focus or report a failed page change as complete",()=>{
  const {perform,app,action}=safari();
  action.mockReturnValueOnce(false);
  expect(perform).toThrow("Page change not verified");
  expect(JSON.parse(perform())).toEqual(pin);
  expect(app.activate).not.toHaveBeenCalled();
});
it.each([-600,-609,-1743,-1712])("retries only a disconnected read probe %s",async code=>{
  const run=vi.fn().mockRejectedValueOnce(new AppScriptError("failed",code)).mockResolvedValue(1);
  const result=prepareChrome(run,{signal:new AbortController().signal} as never);
  if(code===-600||code===-609)await result;
  else await expect(result).rejects.toThrow();
  expect(run).toHaveBeenCalledTimes(code===-600||code===-609?2:1);
  for(const call of run.mock.calls)expect(call[1]).toEqual({app:"Google Chrome"});
});
it.each(["lost","wrong-url","same-id","wrong-count","moved"])("never repeats or accepts an uncertain new tab: %s",async mode=>{
  const chain=new QuickBrowserChain(()=>"test");
  chain.remember("Google Chrome",pin);
  const run=vi.fn(async()=>{
    if(mode==="lost")throw Error("missing reply");
    return {window:mode==="moved"?2:1,tab:mode==="same-id"?1:3,count:mode==="wrong-count"?2:3,url:mode==="wrong-url"?pin.url:"about:blank"};
  });
  const tool=chain.tool(run),args={action:"new"};
  const ctx={runId:"one",signal:new AbortController().signal,userGoal:"New tab"} as never;
  expect(await tool.check!(args,ctx)).toBeNull();
  await expect(tool.run(args,ctx)).rejects.toThrow();
  expect(await tool.check!(args,ctx)).toMatch(/changed/);
  expect(run).toHaveBeenCalledOnce();
});
it("holds the browser lock through an async embedded command",async()=>{
  let finish!:(v:string)=>void;
  const perform=vi.fn(()=>new Promise<string>(r=>{finish=r;}));
  const chain=new QuickBrowserChain(()=>"one",()=>1,()=>({key:"one",perform}));
  const tool=chain.tool(vi.fn()),args={action:"new"};
  const context=(runId:string)=>({runId,signal:new AbortController().signal,userGoal:"New tab"}) as never;
  const a=context("a"),b=context("b");
  expect(await tool.check!(args,a)).toBeNull();
  expect(await tool.check!(args,b)).toBeNull();
  const first=tool.run(args,a);
  await expect(tool.run(args,b)).rejects.toThrow("already running");
  finish("done");
  expect(await first).toBe("done");
  expect(perform).toHaveBeenCalledOnce();
});

it.each([null,undefined,"","about:blank","https://unexpected.example/"])("checks Safari new tab URL %s and preserves its position",raw=>{
 const first={index:()=>1,url:()=>pin.url};
 let selected=first;
 const tabs=[first];
 const w={id:()=>1,tabs,get currentTab(){return ()=>selected;},set currentTab(v:any){selected=v;}};
 const app={running:()=>true,windows:[w],Tab:()=>({index:()=>2,url:()=>raw})};
 const run=new Function("Application",STEP+"\nreturn run;")(()=>app);
 const perform=()=>JSON.parse(run([JSON.stringify({app:"Safari",action:"new",pin:{...pin,count:1}})]));
 if(raw?.startsWith("https"))expect(perform).toThrow("New tab not verified");
 else expect(perform()).toEqual({window:1,tab:2,count:2,url:"about:blank"});
 expect(tabs).toHaveLength(2);
});
