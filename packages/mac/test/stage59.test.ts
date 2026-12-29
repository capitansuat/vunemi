import {it,expect,vi} from "vitest";
import {launchTool} from "../src/launch.js";
import {createDesktopTools,type Helper} from "../src/index.js";
import type {ToolContext} from "@vunemi/agent-core";
const ctx={signal:new AbortController().signal} as ToolContext;
const app={name:"Calculator",bundleId:"com.apple.calculator",pid:41,frontmost:false};
it.runIf(process.platform==="darwin")("keeps running apps in place and respects policy",async()=>{
 const apps=vi.fn(async()=>[app]);
 const launch=launchTool(apps);
 expect(launch.alwaysAsk).toBe(true);
 expect(await launch.run({app:app.name},ctx)).toContain(app.name);
 for(const name of ["Terminal","../Calculator","constructor","Calculator; exit"])
   await expect(launch.run({app:name},ctx)).rejects.toThrow();
 await expect(launchTool(apps,()=>new Set()).run({app:app.name},ctx)).rejects.toThrow();
 expect(apps).toHaveBeenCalledTimes(1);
});
it("avoids fuzzy matching and activation when listing titles",async()=>{
 const call=vi.fn(async()=>({windows:[]}));
 const helper={apps:async()=>[app],call} as unknown as Helper;
 const tool=createDesktopTools({helper,shotDir:"/unused"}).find(t=>t.name==="desktop_windows")!;
 await expect(tool.run({app:"Calc",match:"exact"},ctx)).rejects.toThrow();
 expect(call).not.toHaveBeenCalled();
 await tool.run({app:"Calculator",match:"exact"},ctx);
 expect(call).toHaveBeenCalledWith("windows",{app:"41",background:true});
});
