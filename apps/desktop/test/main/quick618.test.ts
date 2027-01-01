import {it,expect,vi} from "vitest";
import {CommandSpeech} from "../../src/main/command-speech.js";
import {QuickBrowserChain, STEP} from "../../src/main/quick-browser.js";
import {runAgent,ToolRegistry} from "@vunemi/agent-core";
it.each(["identical","changed","expired","session","cancelled"])("speculation %s",async which=>{
 let time=0;
 const decode=vi.fn(async (b:Buffer)=>b.toString());
 const speech=new CommandSpeech(decode,()=>time);
 speech.preview("a",Buffer.from("open"));
 if(which==="expired")time=6000;
 if(which==="cancelled")speech.clear();
 const final=which==="changed"?"open and save":"open";
 expect(await speech.final(which==="session"?"b":"a",Buffer.from(final))).toBe(final);
 expect(decode).toHaveBeenCalledTimes(which==="identical"?1:2);
});
it.each(["approved","session","expired","switched","rejected"])("browser target %s",async mode=>{
 let session="one",time=0;
 const chain=new QuickBrowserChain(()=>session,()=>time);
 const pin={window:1,tab:2,count:2,url:"https://www.google.com/"};
 chain.remember("Google Chrome",pin);
 const script=vi.fn(async()=>({...pin,tab:1}));
 const tools=new ToolRegistry().register(chain.tool(script),"apps:request");
 const chat=vi.fn(async():Promise<never>=>{throw Error("unexpected model")});
 const result=await runAgent({goal:"Previous tab",directAction:true,tools,model:{id:"test",chat},emit:()=>{},requestApproval:async()=>{
   if(mode==="session")session="two";
   if(mode==="expired")time=130000;
   if(mode==="switched")chain.remember("Safari",pin);
   return mode==="rejected"?{kind:"reject"}:{kind:"approve"};
 }});
 expect(chat).not.toHaveBeenCalled();
 if(mode==="approved")expect(result.status,result.detail).toBe("done");
 expect(script).toHaveBeenCalledTimes(mode==="approved"?1:0);
});
it("does not redirect an expired external command to an embedded tab",()=>{
 let time=0;
 const pane=vi.fn(()=>({key:"tab",perform:async()=>"done"}));
 const chain=new QuickBrowserChain(()=>"one",()=>time,pane);
 chain.remember("Safari");
 time=120001;
 const tool=chain.tool(vi.fn());
 expect(tool.takesForeground).toBe(true);
 expect(tool.check?.({action:"previous"},{runId:"a",userGoal:"Previous tab"} as never)).toMatch(/changed/);
 expect(pane).not.toHaveBeenCalled();
});

import {voiceLaunchName} from "../../src/shared/voice-launch.js";
it.each(["Open Apple Music. Open Apple Music.", "Open Apple Music, open Apple Music", "Open Apple Music open Apple Music"])("recognizes one repeated launch %s", text=>{
 expect(voiceLaunchName(text)).toBe("Apple Music");
});
it.each(["Open Apple Notes. Open Apple Music.", "Open Apple Music and play. Open Apple Music and play.", "Open YouTube. Open YouTube.", "Open Apple Music, then delete"])("never reduces distinct or non-launch actions to Apple Music %s", text=>{
 expect(voiceLaunchName(text)).not.toBe("Apple Music");
});

it("preserves Chrome text IDs from navigation through successive approved steps", async () => {
  const chain = new QuickBrowserChain(() => "test");
  const google = {window:"212345", tab:"218559693", count:1, url:"https://www.google.com/"};
  const blank = {...google, tab:"218559732", count:2, url:"about:blank"};
  chain.navigation("Google Chrome", google);
  const script = vi.fn().mockResolvedValueOnce(blank).mockResolvedValueOnce({...google,count:2}).mockResolvedValueOnce(blank);
  const tools = new ToolRegistry().register(chain.tool(script), "apps:request");
  const chat = vi.fn(async ():Promise<never> => {throw Error("unexpected model");});
  for (const goal of ["New tab","Previous tab","Next tab"]) {
    const result = await runAgent({goal, directAction:true, tools, model:{id:"test",chat}, emit:()=>{},
      requestApproval:async()=>({kind:"approve"})});
    expect(result.status, result.detail).toBe("done");
  }
  expect(script.mock.calls.map(call=>call[1].pin)).toEqual([google,blank,{...google,count:2}]);
  expect(chat).not.toHaveBeenCalled();
});

it.each(["", " ", "1.1", "1e3", "12x", null, false, {}, 1.1])("rejects malformed Chrome IDs %j", id => {
  const chain = new QuickBrowserChain(() => "test");
  const pin = {window:"1",tab:"2",count:1,url:"about:blank"};
  for (const key of ["window","tab"]) {
    chain.navigation("Google Chrome", pin);
    chain.navigation("Google Chrome", {...pin,[key]:id});
    expect(chain.current()).toBeUndefined();
  }
});

it("retains numeric Safari identifiers and rejects textual ones", () => {
  const chain = new QuickBrowserChain(() => "test");
  const pin = {window:2,tab:1,count:1,url:"about:blank"};
  chain.navigation("Safari",pin);
  expect(chain.current()?.pin).toEqual(pin);
  chain.navigation("Safari",{...pin,tab:"1"});
  expect(chain.current()).toBeUndefined();
});

it("stops before a write when the user selects another Chrome tab at the same URL", () => {
  const pin = { window:"521", tab:"100", count:2, url:"https://www.google.com/" };
  const addTab = vi.fn();
  const browser = {
    running: () => true,
    windows: [{
      id: () => pin.window, mode: () => "normal",
      activeTab: () => ({id: () => "101", url: () => pin.url}),
      tabs: {length:2, push:addTab},
    }],
    activate: vi.fn(),
  };
  // Execute the production template against a controlled browser object.
  const step = new Function("Application", STEP + "\nreturn run;")(() => browser);
  expect(() => step([JSON.stringify({app:"Google Chrome",pin,action:"new"})])).toThrow("Browser target changed");
  expect(addTab).not.toHaveBeenCalled();
  expect(browser.activate).not.toHaveBeenCalled();
});

import {createEverydayTools} from "@vunemi/apps";
import {Roots} from "@vunemi/files";
import {tasksFromEvents, type AgentEvent} from "@vunemi/agent-core";

it.each(["verified","missing","wrong URL","invalid ID","cancelled","denied","revoked"])("Chrome approval and task evidence: %s", async mode=>{
  const chain=new QuickBrowserChain(()=>"one");
  const controller=new AbortController();
  const url="https://www.google.com/";
  const script=vi.fn(async (_template:string, _input:unknown, _opts?:{timeoutMs?:number})=>{
    if (script.mock.calls.length===1) {
      if(mode==="cancelled")controller.abort();
      if(mode==="denied")throw Error("denied");
      if(mode==="revoked")tools.unregister("apps:request");
      return 1;
    }
    return {ok:true,pin:mode==="missing"?undefined:{
      window:"23",tab:mode==="invalid ID"?"":"45",count:2,url:mode==="wrong URL"?"https://example.com/":url,
    }};
  });
  const tool=createEverydayTools(script,new Roots([]),{navigation:(name,pin)=>chain.navigation(name,pin)})
    .find(t=>t.name==="browser_open_url")!;
  const tools=new ToolRegistry().register(tool,"apps:request");
  const events:AgentEvent[]=[];
  const chat=vi.fn(async ():Promise<never>=>{throw Error("unexpected inference")});
  const result=await runAgent({goal:"Open Chrome and go to Google",directNavigation:true,tools,
    model:{id:"test",chat},signal:controller.signal,emit:e=>{events.push(e)},requestApproval:async()=>({kind:"approve"})});
  expect(chat).not.toHaveBeenCalled();
  expect(script.mock.calls[0]?.[1]).toEqual({app:"Google Chrome"});
  expect(script.mock.calls[0]?.[2]?.timeoutMs).toBe(120000);
  const blocked=["cancelled","denied","revoked"].includes(mode);
  expect(script).toHaveBeenCalledTimes(blocked?1:2);
  if(!blocked)expect(script.mock.calls[1]?.[2]?.timeoutMs).toBeUndefined();
  expect(events.some(e=>e.type==="task.progress"),result.detail).toBe(mode==="verified");
  expect(!!chain.current()?.pin).toBe(mode==="verified");
  if(!blocked)expect(tasksFromEvents(events)[0]?.status).toBe(mode==="verified"?"completed":"needs_review");
});
