import {it,expect,vi} from "vitest";
import {publicText,publicURL,anonymousRead} from "../src/public-read.js";
import {createBrowserTools} from "../src/tools.js";
import {BrowserController} from "../src/controller.js";
const url="https://science.example.org/study";
const text="A public study of the solar system and its planets. ".repeat(5).trim();
it("restricts anonymous reads and respects abort",async()=>{
  expect(publicURL(url)?.href).toBe(url);
  for(const u of ["file:///etc/hosts","https://localhost/","https://127.0.0.1/","https://192.168.1.1/","https://example.org:8080/",url+"#a",url+"?key=secret","https://u:p@example.org/"])
    expect(publicURL(u)).toBeUndefined();
  await expect(anonymousRead(url,AbortSignal.abort())).rejects.toThrow();
});
it("removes inactive content and requests rendering on incomplete documents",()=>{
  expect(publicText("<nav>noop</nav><main><p>"+text+"</p><script>bad()</script><div hidden>private</div><aside>other</aside></main>")).toBe(text);
  for(const s of ["<div>empty</div>","Verify you are human "+text,"x".repeat(2100000),"<div>".repeat(155)+text])expect(publicText(s)).toBeUndefined();
});
it("never borrows a profile, rechecks sign-in and consumes each reservation once",async()=>{
  const launch=vi.fn(async()=>{throw Error("unexpected render");});
  const signed=new Set<string>(),trusted=new Set<string>();
  const read=vi.fn(async()=>text);
  const tools=createBrowserTools(new BrowserController(launch),{signedIn:()=>signed,trusted:()=>trusted,publicReader:read});
  const go=tools.find(t=>t.name==="page_goto")!,get=tools.find(t=>t.name==="page_read")!;
  const ctx={handoff:vi.fn(),offerUndo:vi.fn(),attach:vi.fn(),runId:"test",signal:new AbortController().signal,publicRead:{url}};
  trusted.add("science.example.org");
  expect(go.canReadPublic!(url)).toBe(false);
  trusted.clear();
  await go.run({url,purpose:"research"},ctx);
  signed.add("example.org");
  await expect(get.run({},ctx)).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
  signed.clear();
  await expect(get.run({},ctx)).resolves.toContain(text);
  await expect(get.run({},ctx)).rejects.toThrow();
  expect(read).toHaveBeenCalledTimes(1);
  expect(launch).not.toHaveBeenCalled();
});
