import {it,expect,afterEach} from "vitest";
import {mkdtempSync,rmSync,readdirSync,writeFileSync,utimesSync,mkdirSync,symlinkSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {folderAnswer} from "../src/folder-answer.js";
const tmp=mkdtempSync(join(tmpdir(),"folder-query-"));
afterEach(()=>rmSync(tmp,{recursive:true,force:true}));
it("includes all newest ties, skips subfolders and links, escapes Markdown, never silently truncates",()=>{
  const query=(kind:"list"|"count"|"newest")=>folderAnswer(tmp,readdirSync(tmp,{withFileTypes:true}),
    {kind,extension:"txt",locale:"en"},new AbortController().signal);
  expect(query("count")).toBe("0");
  mkdirSync(join(tmp,"other.txt"));
  for(const name of ["B.TXT","A.txt","X.csv"]){
    writeFileSync(join(tmp,name),"");
    utimesSync(join(tmp,name),10000,10000);
  }
  if(process.platform!=="win32")symlinkSync("A.txt",join(tmp,"Link.txt"));
  expect(query("newest")).toBe("```\nA.txt\nB.TXT\n```");
  if(process.platform!=="win32"){
    writeFileSync(join(tmp,"```\nX.txt"),"");
    expect(query("list")).toContain("````\n```\\u000aX.txt");
  }
  for(let i=0;i<201;i++)writeFileSync(join(tmp,i+".txt"),"");
  expect(Number(query("count"))).toBeGreaterThan(200);
  expect(()=>query("list")).toThrow(/too long/);
});
