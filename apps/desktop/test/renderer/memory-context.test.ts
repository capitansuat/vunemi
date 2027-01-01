import {it,expect} from "vitest";
import {LOCALES,tIn} from "@vunemi/i18n";
import {formatTokens} from "../../src/renderer/src/lib/labels.js";
import {foldEvent} from "../../src/renderer/src/lib/fold.js";

it.each(LOCALES)("shows context and launch measurements in $code", ({code}) => {
  const message = tIn(code, "context.lowered", {wanted:formatTokens(65536),context:formatTokens(16384)});
  expect(message).toContain("64K");
  expect(message).toContain("16K");
  const level = tIn(code, "context.normal");
  const detail = tIn(code,"context.budget",{required:"37 GB",available:"36 GB",level});
  expect(detail).toContain(level);
  expect(detail).toContain("37 GB");
  expect(detail).toContain("36 GB");
  expect(tIn(code,"context.resident",{required:"37 GB",rss:"26 GB"})).toContain("26 GB");
});
it("retains the launch readings when replaying a session", () => {
  const runs = foldEvent([], {type:"run.started",runId:"r",goal:"g",model:"m",at:0});
  const memory = {required:37e9,available:36e9,pressure:2};
  expect(foldEvent(runs,{type:"model.context",runId:"r",context:16384,wanted:65536,tight:false,at:1,memory})[0]?.lowered?.memory).toEqual(memory);
});
