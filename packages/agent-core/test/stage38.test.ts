import { describe, expect, it } from "vitest";
import { LOCALES, type Locale } from "@vunemi/i18n";
import { runAgent } from "../src/agent.js";
import type { AgentEvent } from "../src/events.js";
import { modelRoles } from "../src/model-roles.js";
import type { ChatModel, ChatRequest } from "../src/provider.js";
import { tasksFromEvents } from "../src/tasks.js";
import { ToolRegistry } from "../src/tools.js";

const requests = {
  en: ["Use subagents", "Do not delegate", "Compare"],
  tr: ["Alt ajan kullan", "Alt ajan kullanma", "Karşılaştır"],
  de: ["Nutze Unteragenten", "Keine Unteragenten verwenden", "Vergleiche"],
  fr: ["Utilise des sous-agents", "Ne délègue pas", "Comparez"],
  it: ["Usa sottoagenti", "Non delegare", "Confronta"],
  es: ["Usa subagentes", "No delegues", "Compara"],
  pt: ["Use subagentes", "Não delegue", "Compare"],
  ru: ["Используй субагентов", "Не делегируй", "Сравни"],
  zh: ["请使用子代理", "不要委派", "对比文件"],
  ja: ["サブエージェントを使って", "委任しないで", "比較して"],
  ko: ["하위 에이전트를 사용해", "위임하지 마", "비교해"],
} satisfies Record<Locale, [string, string, string]>;
const usage = {promptTokens:10, completionTokens:2, ttftMs:1, tokensPerSec:2};
async function scenario(goal: string, separate: boolean, badWorker = false) {
  const events: AgentEvent[] = [];
  const inputs: ChatRequest[] = [];
  const tools = new ToolRegistry().register({
    name:"lookup", actionClass:"read", description:"read",
    parameters:{type:"object", properties:{cursor:{type:"integer"}}},
    run:async ({cursor}:{cursor:number}) => "source number "+cursor,
  });
  const worker: ChatModel = {id:"small", chat:async req => {
    inputs.push(req);
    return {usage, text:"worker notes", toolCalls:badWorker ? [{id:"rogue",name:"lookup",argumentsText:"{}"}] : []};
  }};
  let turn=0;
  const model: ChatModel = {id:"main", chat:async (req,stream) => {
    if (!req.tools.length && !separate) return worker.chat(req,stream);
    turn++;
    const toolCalls=turn<=8 ? [{id:"r"+turn,name:"lookup",argumentsText:JSON.stringify({cursor:turn})}] : [];
    if (turn===9 && req.tools.some(t=>t.name==="task_delegate")) {
      toolCalls.push({id:"child",name:"task_delegate",argumentsText:JSON.stringify({
        id:"a",role:"analyze",sources:["r1","r2"],question:"Compare",
      })});
    }
    return {usage,text:toolCalls.length ? "" : "main answer",toolCalls};
  }};
  const result=await runAgent({goal, model, tools, instructions:"private conversation", subtasks:"auto",
    ...(separate && {subagentModel:worker}), emit:e=>events.push(e), requestApproval:async()=>({kind:"approve"})});
  const task=tasksFromEvents(events)[0]!;
  return {task, result, inputs, events};
}

for (const {code} of LOCALES) describe(code, () => {
  const [delegate, solo, compare]=requests[code];
  it("keeps final synthesis with the primary and only sends selected data", async () => {
    const {task,result,inputs}=await scenario(delegate+". "+compare,true);
    expect(result.detail).toBe("main answer");
    expect(inputs).toHaveLength(1);
    expect(inputs[0]?.tools).toEqual([]);
    expect(JSON.stringify(inputs[0]?.messages)).not.toMatch(/private conversation|source number 3/);
    expect(task.modelRoles).toEqual({primary:"main",workers:[{model:"small",calls:1}]});
    expect(task.quality?.satisfaction).toEqual({work:null,answer:null});
  });
  it("supports one provider in both roles", async () => {
    const {task,result}=await scenario(delegate+". "+compare,false);
    expect(result.detail).toBe("main answer");
    expect(task.modelRoles).toEqual({primary:"main",workers:[{model:"main",calls:1}]});
  });
  it("never calls a configured worker when delegation is blocked", async () => {
    const {task,result,inputs}=await scenario(solo+". "+compare,true);
    expect(result.detail).toBe("main answer");
    expect(inputs).toHaveLength(0);
    expect(task.modelRoles).toBeUndefined();
  });
});

it("does not execute worker tool calls or carry previous role counts into a resumed run", async () => {
  const {events,task,inputs}=await scenario("Use subagents. Compare",true,true);
  expect(inputs).toHaveLength(1);
  expect(task.operations.some(op=>op.callId==="rogue")).toBe(false);
  expect(task.operations.find(op=>op.callId==="child")?.status).toBe("failed");
  expect(task.modelRoles?.workers[0]?.calls).toBe(1);
  const resumed=tasksFromEvents([...events,{type:"run.started",runId:"next",taskId:task.id,model:"other",goal:"Continue",at:5}]);
  expect(resumed[0]?.modelRoles).toBeUndefined();
});

it("rejects tool access, conversation history and cancellation before sending data", async () => {
  let calls=0;
  const model:ChatModel={id:"m",chat:async()=>{calls++;return {text:"",usage,toolCalls:[]};}};
  const roles=modelRoles(model);
  const req:ChatRequest={messages:[{role:"system",content:"a"},{role:"user",content:"b"}],tools:[],signal:new AbortController().signal};
  for (const change of [{toolChoice:{name:"write"}},{messages:[...req.messages,...req.messages]}, {signal:AbortSignal.abort()}]) {
    await expect(roles.worker.chat({...req,...change},()=>{})).rejects.toThrow();
  }
  expect(calls).toBe(0);
  expect(roles.snapshot()).toBeUndefined();
});
it("keeps research extraction local even with an external fallback", () => {
  const model:ChatModel={id:"vunemi:parent",chat:async()=>{throw Error("unexpected call");}};
  const remote={...model,id:"remote:worker"};
  expect(modelRoles(model,remote).extractor).toBe(model);
  expect(modelRoles(model,{...model,id:"vunemi:small"},remote).localBackup).toBeUndefined();
});
