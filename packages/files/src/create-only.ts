import {lstatSync,mkdirSync,readFileSync,readdirSync,rmdirSync,unlinkSync,writeFileSync} from "node:fs";
import {basename,dirname,join} from "node:path";
import type {ToolDef} from "@vunemi/agent-core";
import type {Roots} from "./roots.js";

export function createOnlyTools(roots:Roots):ToolDef[]{
  return [false,true].map((text):ToolDef=>{
    const label=text?"Create new text file":"Create empty folder";
    function target(args:Record<string,unknown>){
      const path=args.path;
      if(typeof path!=="string" || path.trim()!==path || /[\x00-\x1f\x7f]|[\\/]$/.test(path) ||
         !basename(path) || basename(path).startsWith(".") ||
         (text && (!/\.txt$/i.test(path) || typeof args.content!=="string" || args.content.length>1600)))
        throw Error("Invalid creation request.");
      const file=join(roots.resolve(dirname(path),"write"),basename(path));
      if(roots.resolve(path,"write")!==file)throw Error("Unexpected target.");
      return file;
    }
    function card(args:Record<string,unknown>,file:string){
      return label+" — "+file+(text?"\n"+JSON.stringify(args.content):"");
    }
    return {
      name:text?"files_create_text":"files_mkdir",description:label+". Requires an existing parent. Never replaces anything.",
      parameters:{type:"object",properties:{path:{type:"string"},...(text&&{content:{type:"string"}})},required:text?["path","content"]:["path"]},
      actionClass:"write-local",alwaysAsk:true,previewAfterCheck:true,
      check(args){try{target(args);return null;}catch(e){return e instanceof Error?e.message:"Invalid creation request.";}},
      async preview(args){return card(args,target(args));},
      async run(args,ctx){
        const file=target(args);
        if(ctx.approvedPreview!==undefined && ctx.approvedPreview!==card(args,file))
          throw Error("Target changed after approval.");
        ctx.signal.throwIfAborted();
        const content=String(args.content??"");
        if(text)writeFileSync(file,content,{flag:"wx",mode:0o600});
        else mkdirSync(file,{mode:0o700});
        const created=lstatSync(file);
        const matches=()=> {
          const now=lstatSync(file);
          return created.dev===now.dev && created.ino===now.ino && (text ?
            now.isFile() && now.ctimeMs===created.ctimeMs && readFileSync(file,"utf8")===content :
            now.isDirectory() && !readdirSync(file).length);
        };
        if(!matches())throw Error("Creation could not be verified.");
        ctx.offerUndo("Undo — "+file,async()=>{
          if(target(args)!==file || !matches())throw Error("Target changed. Kept it.");
          if(text)unlinkSync(file);else rmdirSync(file);
        });
        if(text)ctx.produced?.({kind:"file",path:file});
        return "✓ "+JSON.stringify(file);
      },
    };
  });
}
