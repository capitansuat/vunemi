import {it,expect,vi} from "vitest";
import {runAgent,directNavigation} from "../src/agent.js";
import {ToolRegistry} from "../src/tools.js";
import {setLocale} from "@vunemi/i18n";
const commands = {
 tr:"Chrome’u aç ve Google’a git.", en:"Open Chrome and go to Google!",
 de:"Öffne Chrome und gehe zu Google", fr:"Ouvre Chrome et va sur Google",
 it:"Apri Chrome e vai su Google", es:"Abre Chrome y ve a Google",
 pt:"Abra Chrome e acesse o Google",ru:"Открой Chrome и перейди на Google",
 zh:"打开Chrome并访问Google",ja:"Chromeを開いてGoogleに移動して",ko:"Chrome을 열고 Google로 이동해줘"
} as const;
function setup(source="apps:request"){
 const run=vi.fn(async(_args:unknown)=> "Opened");
 const tools=new ToolRegistry().register({name:"browser_open_url",onDemand:"browsers",description:"open",parameters:{type:"object",properties:{browser:{type:"string"},url:{type:"string"}},required:["browser","url"]},actionClass:"write-local",alwaysAsk:true,run},source);
 const forbidden=vi.fn(async():Promise<never>=>{throw Error("model invoked")});
 const approve=vi.fn(async()=>({kind:"approve" as const}));
 const opts={model:{id:"vunemi:test",chat:forbidden,vision:forbidden},loadImage:forbidden,tools,emit:()=>{},requestApproval:approve,directNavigation:true,lightChat:true,areas:[{id:"browsers",summary:"web"}],shownTools:new Set<string>(),pickAreas:forbidden};
 return {run,tools,forbidden,approve,opts};
}
it.each(Object.entries(commands))("runs a single approved command in %s without inference",async(lang,goal)=>{
 setLocale(lang as keyof typeof commands);
 try{
  const {opts,run,forbidden,approve}=setup();
  const result=await runAgent({...opts,goal,signal:new AbortController().signal});
  expect(result.status,result.detail).toBe("done");
  expect(result.detail).toContain("https://www.google.com/");
  expect(approve).toHaveBeenCalledOnce();
  expect(run).toHaveBeenCalledOnce();
  expect(run.mock.calls[0]?.[0]).toEqual({browser:"Google Chrome",url:"https://www.google.com/"});
  expect(forbidden).not.toHaveBeenCalled();
 } finally {setLocale("en")}
});
it("keeps refusal and execution failure terminal",async()=>{
 const {opts,run,forbidden}=setup();
 const request={...opts,goal:commands.tr,signal:new AbortController().signal};
 expect((await runAgent({...request,requestApproval:async()=>({kind:"reject"})})).status).toBe("stopped");
 expect(run).not.toHaveBeenCalled();
 run.mockRejectedValueOnce(Error("unavailable"));
 expect((await runAgent(request)).status).toBe("failed");
 expect(run).toHaveBeenCalledOnce();
 expect(forbidden).not.toHaveBeenCalled();
});
it("requires a literal, interactive standalone request and the original connector",()=>{
 const {tools}=setup();
 for(const goal of ["Don't open Chrome and go to Google","Open Chrome and go to Google.evil","Open Chrome and go to Google then click","Chrome’u aç ve Google’a gitme","Open Chrome and go to Google in background","Open Chrome and go to Google?","Open Chrome and go to Google\nDelete", "Open Chrome and go to google.com@attacker.test"])
   expect(directNavigation({tools,goal})).toBeUndefined();
 for(const extra of [{unattended:true},{attachments:["a"]},{mentions:["a"]},{planEveryTask:true},{tools:setup("mcp").tools}])
   expect(directNavigation({goal:commands.en,tools,...extra})).toBeUndefined();
 expect(directNavigation({tools,goal:"Open Safari and visit Wikipedia"})).toEqual({browser:"Safari",url:"https://www.wikipedia.org/"});
});

it.each(["chrome u ac ve google a git","Chromeを開いてGoogleに移動して、","크롬을 열고 구글로 이동해줘.","Открой Хром и перейди на Гугл.","打开 Chrome 并访问谷歌。"])("handles transcribed brand names in %s",goal=>{
 const {tools}=setup();
 expect(directNavigation({tools,goal})).toEqual({browser:"Google Chrome",url:"https://www.google.com/"});
});

it("does not bypass a disabled connection or replay after revocation at the approval card",async()=>{
 const {tools,opts,run,forbidden}=setup();
 tools.setEnabled("apps:request",false);
 expect(directNavigation({goal:commands.en,tools})).toBeUndefined();
 tools.setEnabled("apps:request",true);
 const result=await runAgent({...opts,goal:commands.en,signal:new AbortController().signal,
   requestApproval:async()=>{tools.setEnabled("apps:request",false);return {kind:"approve"};}});
 expect(result.status).not.toBe("done");
 expect(run).not.toHaveBeenCalled();
 expect(forbidden).not.toHaveBeenCalled();
});
