import {it, expect} from "vitest";
import {ScreenProgress} from "../src/screen-progress.js";

it("does not reuse a press with the same snapshot and ref after losing its reply",()=>{
  const screen=new ScreenProgress();
  const args={snapshotId:"A",ref:4};
  const first=screen.pressKey("desktop_click",args)!;
  expect(first).toBeDefined();
  screen.markAttempt(first);
  screen.reset();
  expect(screen.attempted(screen.pressKey("desktop_click",args)!)).toBe(true);
  expect(screen.attempted(screen.pressKey("desktop_background_click",args)!)).toBe(true);
  expect(screen.attempted(screen.pressKey("desktop_click",{...args,snapshotId:"B"})!)).toBe(false);
  expect(screen.pressKey("desktop_type",args)).toBeUndefined();
});

import {evidenceInputs} from "../src/evidence-plan.js";
import {ToolRegistry} from "../src/tools.js";
it.each(["write","yaz","schreibe","écris","escribe","scrivi","escreva","запиши","写入","書き込む","저장"])("does not read a requested output as a source: %s",verb=>{
  const tools=new ToolRegistry().register({name:"files_read",description:"read",actionClass:"read",
    parameters:{type:"object",properties:{}},run:async()=>"unused"},"files:read");
  expect(evidenceInputs("Compare /a.txt and /b.txt",tools)).toHaveLength(2);
  expect(evidenceInputs("Compare /a.txt and /b.txt, "+verb+" /out.txt",tools)).toBeUndefined();
});
