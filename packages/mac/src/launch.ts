import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {setTimeout as delay} from "node:timers/promises";
import {localApps,type ToolDef} from "@vunemi/agent-core";
import type {MacApp} from "./helper.js";
import {blockedReason} from "./policy.js";

export function launchTool(apps:()=>Promise<MacApp[]>,onlyApps?:()=>ReadonlySet<string>|null):ToolDef {
  function resolve(app:unknown){
    if(process.platform!=="darwin" || typeof app!=="string" || !Object.hasOwn(localApps,app))
      throw Error("Unsupported application.");
    const bundleId=localApps[app as keyof typeof localApps];
    const only=onlyApps?.();
    if(blockedReason({name:app,bundleId}) || (only && !only.has(bundleId)))throw Error("Application is off limits.");
    return {name:app,bundleId};
  }
  return {
    name:"desktop_launch",actionClass:"write-local",alwaysAsk:true,
    description:"Start a supported macOS system app in the background without switching focus.",
    parameters:{type:"object",properties:{app:{type:"string",enum:Object.keys(localApps)}},required:["app"]},
    async preview(args){return "Open in background — /System/Applications/"+resolve(args.app).name+".app";},
    async run(args,ctx){
      const {name,bundleId}=resolve(args.app);
      const running=async()=> (await apps()).some(a=>a.bundleId===bundleId);
      if(await running())return "✓ "+name;
      ctx.signal.throwIfAborted();
      await promisify(execFile)("/usr/bin/open",["-g","-j","/System/Applications/"+name+".app"],{signal:ctx.signal,timeout:6000});
      for(let i=0;i<25;i++){
        if(await running())return "✓ "+name;
        await delay(120,undefined,{signal:ctx.signal});
      }
      throw Error("Launch could not be verified.");
    },
  };
}
