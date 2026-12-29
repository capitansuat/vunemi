import {it,expect,afterEach} from "vitest";
import {mkdtempSync,rmSync,existsSync,readFileSync,writeFileSync,symlinkSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {Roots} from "../src/index.js";
import {createOnlyTools} from "../src/create-only.js";
import type {ToolContext} from "@vunemi/agent-core";

const dirs:string[]=[];
afterEach(()=>{for(const d of dirs.splice(0))rmSync(d,{recursive:true,force:true});});
function setup(text:boolean){
 const root=mkdtempSync(join(tmpdir(),"create-only-"));
 dirs.push(root);
 const tool=createOnlyTools(new Roots([root]))[text?1:0]!;
 const path=join(root,text?"New.txt":"New");
 let undo:()=>Promise<void>;
 const ctx:ToolContext={signal:new AbortController().signal,attach:()=>{},handoff:async()=>true,offerUndo:(_,fn)=>{undo=fn;}};
 const args={path,...(text&&{content:"Ready"})};
 return {root,path,tool,args,ctx,undo:()=>undo()};
}
it.each([true,false])("creates once and undoes unchanged targets (text %s)",async text=>{
 const {tool,args,path,ctx,undo}=setup(text);
 expect(tool.alwaysAsk).toBe(true);
 await tool.run(args,ctx);
 expect(existsSync(path)).toBe(true);
 await expect(tool.run(args,ctx)).rejects.toThrow();
 await undo();
 expect(existsSync(path)).toBe(false);
});
it.each([true,false])("retains later edits (text %s)",async text=>{
 const {tool,args,path,ctx,undo}=setup(text);
 await tool.run(args,ctx);
 const file=text?path:join(path,"edited");
 writeFileSync(file,"later");
 await expect(undo()).rejects.toThrow();
 expect(readFileSync(file,"utf8")).toBe("later");
});
it("refuses changed approval, wrong extension, aborted operation and outside root",async()=>{
 const {tool,args,path,ctx,root}=setup(true);
 await expect(tool.run(args,{...ctx,approvedPreview:"different"})).rejects.toThrow();
 await expect(tool.run({...args,path:path+".js"},ctx)).rejects.toThrow();
 await expect(tool.run({...args,path:root+".txt"},ctx)).rejects.toThrow();
 await expect(tool.run(args,{...ctx,signal:AbortSignal.abort()})).rejects.toThrow();
 expect(existsSync(path)).toBe(false);
});
it.skipIf(process.platform==="win32")("does not redirect a create through a link",async()=>{
 const {tool,args,path,ctx}=setup(true);
 symlinkSync(path+".txt",path);
 await expect(tool.run(args,ctx)).rejects.toThrow();
 expect(existsSync(path+".txt")).toBe(false);
});
