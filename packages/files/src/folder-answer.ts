import { lstatSync, type Dirent } from "node:fs";
import { extname, join } from "node:path";
import type { FolderQuery } from "@vunemi/agent-core";

/** Called only inside files_list after Roots.resolve. Never follow a child link. */
export function folderAnswer(dir:string, visible:Dirent[], query:FolderQuery, signal:AbortSignal) {
  const files=visible.filter(e=>e.isFile() && (!query.extension ||
    extname(e.name).toLowerCase()==="."+query.extension));
  if(query.kind==="count" || files.length===0)return String(files.length);
  let names:string[]=[];
  if(query.kind==="newest"){
    if(files.length>5000)throw Error("Too many files to verify the newest one.");
    let latest=-Infinity;
    for(const entry of files){
      signal.throwIfAborted();
      const info=lstatSync(join(dir,entry.name));
      if(!info.isFile())throw Error("The folder changed during the check.");
      if(info.mtimeMs>latest){names=[];latest=info.mtimeMs;}
      if(info.mtimeMs===latest)names.push(entry.name);
    }
  } else names=files.map(e=>e.name);
  // Never return a truncated inventory as a complete answer.
  if(names.length>200 || names.join("\n").length>6000)throw Error("File list too long. Specify a file type.");
  const collator=new Intl.Collator(query.locale);
  names.sort(collator.compare);
  // File names are data, including strings resembling links or Markdown.
  const text=names.map(n=>n.replace(/[\x00-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu,
    c=>"\\u"+c.charCodeAt(0).toString(16).padStart(4,"0"))).join("\n");
  const fence="`".repeat(1+Math.max(2,...Array.from(text.matchAll(/`+/g),m=>m[0].length)));
  return fence+"\n"+text+"\n"+fence;
}
