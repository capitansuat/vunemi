import {expect,it,vi} from "vitest";
import {LOCALES,tIn} from "@vunemi/i18n";
import {isModelSwitchCommand, tasksFromEvents, ToolRegistry} from "@vunemi/agent-core";
import {AgentSession} from "../../src/main/session.js";
import {EngineService} from "../../src/main/engine/service.js";

const commands = ["Başka bir modelle devam et", "Continue with another model",
  "Mit einem anderen Modell fortfahren", "Continuer avec un autre modèle",
  "Continuar con otro modelo", "Continua con un altro modello", "Continuar com outro modelo",
  "Продолжить с другой моделью", "换一个模型继续", "別のモデルで続けて", "다른 모델로 계속해"];
it.each(commands)("recognizes only a standalone switch request: %s", command=>{
  expect(isModelSwitchCommand(command+"!")).toBe(true);
  expect(isModelSwitchCommand('"'+command+'"')).toBe(false);
  expect(isModelSwitchCommand(command+" + report.csv")).toBe(false);
});
it("has distinct commands for the supported languages",()=>{
  expect(new Set(LOCALES.map(({code})=>tIn(code,"chatTask.switchModel.command")))).toEqual(new Set(commands));
});
it("selects only installed tool-tested models within the weight budget",()=>{
  const service={opts:{binary:"local",totalMemory:100},store:{list:()=>[
    {id:"a",size:5,toolTest:"ok"}, {id:"b",size:20,toolTest:"ok"},
    {id:"c",size:60,toolTest:"ok"}, {id:"d",size:3,toolTest:"failed"},
    {id:"e",size:3}, {id:"f",size:1,toolTest:"unloadable"},
  ]}};
  expect(EngineService.prototype.recoveryModels.call(service as unknown as EngineService)).toEqual(["vunemi:b","vunemi:a"]);
});
function setup(models:string[]){
  const task=tasksFromEvents([
    {type:"run.started",runId:"a",model:"vunemi:a",goal:"Read",at:1},
    {type:"tool.proposed",runId:"a",stepId:"s",callId:"c",tool:"lookup",actionClass:"read",args:{}},
    {type:"tool.finished",runId:"a",callId:"c",ok:true,output:"one",durationMs:1},
    {type:"run.finished",runId:"a",status:"failed",detail:"",at:2},
    {type:"run.started",runId:"b",taskId:"a",model:"vunemi:b",goal:"Continue",at:3},
    {type:"run.finished",runId:"b",status:"failed",detail:"",at:4},
  ])[0]!;
  const prepareModel=vi.fn(async(_spec:string)=>undefined);
  const session=new AgentSession({tools:new ToolRegistry(),latestTask:()=>task,prepareModel,
    grants:new Set(),emit:()=>{},onUntrustedOutput:()=>{},authorize:()=>({kind:"allow"}),
    recoveryModels:()=>models,modelFactory:id=>({id,chat:async()=>({text:"OK",toolCalls:[],
      usage:{promptTokens:1,completionTokens:1,ttftMs:1,tokensPerSec:1}})})});
  return {session,task,prepareModel};
}
it("never cycles through tried models or falls back to cloud",async()=>{
  const {session,task,prepareModel}=setup(["vunemi:b","vunemi:a","openai:remote"]);
  expect(()=>session.submit(commands[0]!,"vunemi:a")).toThrow();
  await expect(session.start(commands[0]!,"vunemi:a")).rejects.toThrow();
  expect(prepareModel).not.toHaveBeenCalled();
  expect(task.runIds).toEqual(["a","b"]);
});
it("honors a selected alternative and leaves the next request unchanged",async()=>{
  const {session,prepareModel}=setup(["vunemi:c","vunemi:d"]);
  await session.start(commands[1]!,"vunemi:d");
  await session.start("Hello","vunemi:a");
  expect(prepareModel.mock.calls.map(([id])=>id)).toEqual(["vunemi:d","vunemi:a"]);
});
it("does not switch for unattended or attached work",async()=>{
  const {session,prepareModel}=setup(["vunemi:c"]);
  await session.start(commands[1]!,"vunemi:a",[],{unattended:true});
  await session.start(commands[1]!,"vunemi:a",["/tmp/example.txt"]);
  expect(prepareModel.mock.calls.map(([id])=>id)).toEqual(["vunemi:a","vunemi:a"]);
});
