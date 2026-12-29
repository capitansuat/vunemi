import {expect,it,vi} from "vitest";
import {createBrowserTools} from "../src/tools.js";
import {BrowserController} from "../src/controller.js";
it("does not send a search to a different provider without explicit choice",async()=>{
 const browser=new BrowserController(async()=>{throw Error("unexpected launch");});
 const goto=vi.spyOn(browser,"goto").mockResolvedValue("result");
 const search=createBrowserTools(browser).find(t=>t.name==="page_search")!;
 const ctx={userGoal:"Search for moons",signal:new AbortController().signal,handoff:vi.fn(),offerUndo:vi.fn(),attach:vi.fn()};
 await search.run({query:"moons",provider:"bing"},ctx);
 expect(goto.mock.calls[0]?.[0]).toContain("duckduckgo.com");
 await search.run({query:"large moons"},{...ctx,userGoal:"Bing: large moons"});
 expect(goto.mock.calls[1]?.[0]).toBe("https://www.bing.com/search?q=large%20moons");
});
