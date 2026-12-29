import { describe, expect, it } from "vitest";
import { LOCALES, type Locale } from "@vunemi/i18n";
import type { AgentEvent } from "../src/events.js";
import { tasksFromEvents } from "../src/tasks.js";

const examples = {
  en: ["Summarize in exactly 3 bullet points", "Return only JSON"],
  tr: ["Tam olarak 3 maddeyle özetle", "Sadece JSON döndür"],
  de: ["Fasse es in genau 3 Stichpunkten zusammen", "Nur JSON"],
  fr: ["Résume en exactement 3 points", "JSON uniquement"],
  it: ["Riassumi in esattamente 3 punti", "Solo JSON"],
  es: ["Resume en exactamente 3 viñetas", "Solo JSON"],
  pt: ["Resuma em exatamente 3 tópicos", "Apenas JSON"],
  ru: ["Ответь ровно в 3 пунктах", "Только JSON"],
  zh: ["请用3个要点总结。", "只输出JSON"],
  ja: ["３つの箇条書きでまとめてください。", "JSONのみ"],
  ko: ["정확히 3개 항목으로 요약해 주세요", "JSON만 출력"],
} satisfies Record<Locale, [string, string]>;

const start: Extract<AgentEvent, {type: "run.started"}> = { type: "run.started", goal: "Only JSON", runId: "r", at: 1, model: "local" };
const end: Extract<AgentEvent, {type: "run.finished"}> = { type: "run.finished", runId: "r", status: "done", detail: "{}", at: 3 };
const call: AgentEvent = { type: "tool.proposed", tool: "file_read", actionClass: "read", args: {}, callId: "c", stepId: "s", runId: "r" };
const read: AgentEvent = { type: "tool.finished", runId: "r", callId: "c", ok: true, output: "secret", durationMs: 2, fileEvidence: { kind: "source-read", path: "/secret" } };
function result(goal: string, detail: string) {
  return tasksFromEvents([{ ...start, goal }, { ...end, detail }])[0]!;
}
for (const {code} of LOCALES) describe(code, () => {
  const [list, json] = examples[code];
  it("counts top-level items without awarding technical or user credit", () => {
    const task = result(list, "- A\n- B\n- C");
    expect(task.status).toBe("finished");
    expect(task.quality).toMatchObject({ technical: {completed: 0}, instructions: {list: {actual: 3, expected: 3}}, satisfaction: {work: null, answer: null} });
  });
  it("records a mismatch without changing completion", () => {
    const task = result(list, "1. A\n2. B\n   - nested\n~~~\n- example\n~~~");
    expect(task.status).toBe("finished");
    expect(task.quality?.instructions.list).toEqual({actual: 2, expected: 3});
  });
  it("distinguishes parseable JSON from prose and malformed JSON", () => {
    expect(result(json, '{"ok":true}').quality?.instructions.json).toBe(true);
    expect(result(json, 'OK {}').quality?.instructions.json).toBe(false);
    expect(result(json, '{').quality?.instructions.json).toBe(false);
  });
  it("ignores quoted instructions", () => {
    expect(result('“'+list+'”', 'OK').quality?.instructions).toEqual({});
    expect(result('> '+json, 'OK').quality?.instructions).toEqual({});
  });
});
it("keeps successful reads independent of bad answers and stores no content in the assessment", () => {
  const events = [start, call, read, {...end, detail: "secret"}];
  const task = tasksFromEvents(events)[0]!;
  expect(task.quality).toMatchObject({technical: {completed: 1, sourceReads: 1, verifiedReads: 0}, instructions: {json: false}});
  expect(JSON.stringify(task.quality)).not.toContain("secret");
  expect(tasksFromEvents(events)[0]?.quality).toEqual(task.quality);
});
it("does not treat an error message as an answer or a failed call as a read", () => {
  const task = tasksFromEvents([start, call, {...read, ok: false}, {...end, status: "failed"}])[0]!;
  expect(task.quality).toMatchObject({technical: {failed: 1, sourceReads: 0}, satisfaction: {work: null, answer: null}});
  expect(task.quality?.instructions).toEqual({});
});
it("keeps uncertain operations distinct from successful format checks", () => {
  const task = tasksFromEvents([start, call, {type:"tool.started",runId:"r",callId:"c",at:2}, end])[0]!;
  expect(task.quality).toMatchObject({technical:{uncertain:1, completed:0}, instructions:{json:true}});
});
it("clears stale checks on resume and evaluates the new final answer", () => {
  const events = [start, call, read, end, {...start, taskId:"r", runId:"next",goal:"Continue"}];
  expect(tasksFromEvents(events)[0]?.quality).toBeUndefined();
  expect(tasksFromEvents([...events, {...end, runId:"next", detail:"oops"}])[0]?.quality)
    .toMatchObject({runId:"next", technical:{completed:1}, instructions:{json:false}});
});
it("requires evidence for accepted plan steps and excludes tracking calls", () => {
  const steps = ["read", "write"];
  const task = tasksFromEvents([start,
    {type:"plan.proposed",runId:"r",steps,at:2},
    {type:"plan.resolved",runId:"r",decision:{kind:"go",steps}},
    call, read, {...call,tool:"task_update",callId:"u"}, {...read,callId:"u"},
    {type:"task.progress",runId:"r",step:1,status:"completed",evidenceCallIds:["c"],at:3},
    {type:"task.progress",runId:"r",step:2,status:"completed",evidenceCallIds:[],at:4}, end])[0]!;
  expect(task.quality).toMatchObject({technical:{completed:1}, instructions:{plan:{actual:1,expected:2},json:true}});
});
