import { it, expect, afterEach, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, renameSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setLocale, t, type Locale } from "@vunemi/i18n";
import { createFileTools, Roots } from "../src/index.js";

const dirs:string[]=[];
function setup() {
  const root=mkdtempSync(join(tmpdir(),"verified619-"));
  dirs.push(root);
  const tools=createFileTools({roots:new Roots([root]),shadowDir:join(root,"backup")});
  const produced=vi.fn(),offerUndo=vi.fn();
  const ctx={signal:new AbortController().signal,produced,offerUndo} as never;
  return {path:join(root,"report.txt"),tool:(name:string)=>tools.find(t=>t.name===name)!,ctx,produced,offerUndo};
}
afterEach(()=>{setLocale("en");for(const dir of dirs.splice(0))rmSync(dir,{recursive:true,force:true});});

it.each("tr en de fr es it pt ru zh ja ko".split(" "))("preserves an intervening edit and reports the reason in %s",async lang=>{
  setLocale(lang as Locale);
  const {path,tool,ctx,produced,offerUndo}=setup();
  writeFileSync(path,"old");
  const args={path,old_text:"old",new_text:"new"};
  const edit=tool("files_edit");
  expect(await edit.check!(args,ctx)).toBeNull();
  writeFileSync(path,"old + human");
  await expect(edit.run(args,ctx)).rejects.toThrow(t("files.targetChanged"));
  expect(readFileSync(path,"utf8")).toBe("old + human");
  expect(produced).not.toHaveBeenCalled();
  expect(offerUndo).not.toHaveBeenCalled();
});
it.each(["appeared","replaced","deleted"])("rejects stale write when a file %s",async mode=>{
  const {path,tool,ctx,produced}=setup();
  if(mode!=="appeared")writeFileSync(path,"original");
  const args={path,content:"Vunemi"};
  const write=tool("files_write");
  expect(await write.check!(args,ctx)).toBeNull();
  if(mode!=="appeared")renameSync(path,path+".old");
  if(mode!=="deleted")writeFileSync(path,"original");
  await expect(write.run(args,ctx)).rejects.toThrow();
  expect(produced).not.toHaveBeenCalled();
  expect(existsSync(path)).toBe(mode!=="deleted");
  if(mode!=="deleted")expect(readFileSync(path,"utf8")).toBe("original");
});
it("reads long multibyte text and prevents stale undo",async()=>{
  const {path,tool,ctx,offerUndo}=setup();
  const content="ğ中🍏".repeat(70000);
  await tool("files_write").run({path,content},ctx);
  expect(readFileSync(path,"utf8")).toBe(content);
  writeFileSync(path,"edited");
  await expect(offerUndo.mock.calls[0]![1]()).rejects.toThrow();
  expect(readFileSync(path,"utf8")).toBe("edited");
});
