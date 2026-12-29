import { expect, it, describe } from "vitest";
import { runAgent } from "../src/agent.js";
import { ToolRegistry } from "../src/tools.js";
import type { ChatModel } from "../src/provider.js";
import type { AgentEvent } from "../src/events.js";
import { getLocale, setLocale, LOCALES, type Locale } from "@vunemi/i18n";
import { taskIntent, isResumeCommand, requiresSourceOrder } from "../src/task-intent.js";
import { needsAnalysis } from "../src/subtask.js";
import { independentQuestion } from "../src/independent.js";
import { worthDelegating } from "../src/delegation.js";
import { reviewRequirements } from "../src/output-review.js";

// Independent of the selected UI language. Each row describes the same task.
const examples = {
  en: ["Continue", "Do not delegate", "Do this in sequence", "Compare", "Use subagents", "Analyze each file separately", "in source order", "only the first"],
  tr: ["Devam et", "Alt ajan kullanma", "Sırayla yap", "Karşılaştır", "Alt ajan kullan", "Her dosyayı ayrı ayrı incele", "sırasıyla", "sadece ilk"],
  de: ["Mach weiter", "Keine Unteragenten verwenden", "Nacheinander erledigen", "Vergleiche", "Nutze Unteragenten", "Analysiere jede Datei separat", "in der ursprünglichen Reihenfolge", "nur die erste"],
  fr: ["Continuez", "Ne délègue pas", "Fais-le dans l’ordre", "Comparez", "Utilise des sous-agents", "Analyse chaque fichier séparément", "dans l’ordre des sources", "uniquement le premier"],
  es: ["Continúa", "No delegues", "Hazlo en secuencia", "Compara", "Usa subagentes", "Analiza cada archivo por separado", "en el orden original", "solo el primero"],
  it: ["Continua", "Non delegare", "Fallo in sequenza", "Confronta", "Usa sottoagenti", "Analizza ogni file separatamente", "in ordine", "solo il primo"],
  pt: ["Continue", "Não delegue", "Faça em sequência", "Compare", "Use subagentes", "Analise cada arquivo separadamente", "na ordem original", "apenas o primeiro"],
  ru: ["Продолжай", "Не делегируй", "Выполняй по порядку", "Сравни", "Используй субагентов", "Проверь каждый файл отдельно", "в исходном порядке", "только первый"],
  zh: ["继续", "不要委派", "按顺序执行", "对比文件", "请使用子代理", "分别分析每个文件", "按原始顺序", "只看第一个"],
  ja: ["続けて", "委任しないで", "順番に実行して", "比較して", "サブエージェントを使って", "各ファイルを個別に分析して", "元の順で", "最初の一つだけ"],
  ko: ["계속해", "위임하지 마", "순서대로 처리해", "비교해", "하위 에이전트를 사용해", "각 파일을 따로 분석해", "원래 순서대로", "첫 파일만"],
} satisfies Record<Locale, [string,string,string,string,string,string,string,string]>;

const stats = {count:0, meanMs:0, reviews:0};
const message = (s:string) => ({role:"user" as const,content:"<user_request>\n"+s+"\n</user_request>"});
for (const {code} of LOCALES) describe(code, () => {
  const [resume, solo, seq, compare, delegate, separate, order, lookup] = examples[code];
  it("resumes only an exact request and retains new review instructions", () => {
    expect(isResumeCommand("  "+resume.normalize("NFD")+"！ ")).toBe(true);
    for (const text of [resume+"?", '"'+resume+'"', resume+" "+compare, resume+".pdf"])
      expect(isResumeCommand(text)).toBe(false);
    expect(reviewRequirements([message("A"),message(resume),message(compare)],"A")).toBe(compare);
  });
  it("honours a single-model constraint above mixed-language delegation", () => {
    const goal=compare+". "+solo;
    expect(needsAnalysis(goal)).toBe(false);
    expect(taskIntent("Use subagents. "+solo).blocked).toBe(true);
    expect(worthDelegating(goal,25,50000,stats)).toBe(false);
  });
  it("keeps simple sequential reading on the parent",()=>{
    expect(needsAnalysis(seq)).toBe(false);
    expect(taskIntent(seq+" "+compare)).toMatchObject({sequential:true,allowAnalysis:true,comparison:true});
  });
  it("applies delegation cost rules and explicit requests",()=>{
    expect(worthDelegating(delegate,2,40,stats,5000)).toBe(true);
    expect(worthDelegating(lookup,20,10000,stats)).toBe(false);
    expect(worthDelegating(compare,2,50,stats)).toBe(true);
    expect(worthDelegating(compare,2,50,stats,5000)).toBe(false);
  });
  it("keeps a real delegation serial even when the worker supports overlap",async()=>{
    const usage={promptTokens:10,completionTokens:2,ttftMs:1,tokensPerSec:2};
    const events: AgentEvent[]=[];
    let turn=0, overlapChecks=0;
    const worker:ChatModel={id:"worker",canOverlap:async()=>{overlapChecks++;return true;},
      chat:async()=>({text:"AA-10 KB-20",toolCalls:[],usage})};
    const tools=new ToolRegistry().register({name:"lookup",actionClass:"read",description:"read",
      parameters:{type:"object",properties:{cursor:{type:"integer"}}},
      run:async({cursor}:{cursor:number})=>JSON.stringify({code:cursor===1?"AA-10":cursor===2?"KB-20":null})});
    const parent:ChatModel={id:"main",chat:async req=>{
      turn++;
      const toolCalls=turn<=9?[{id:"r"+turn,name:"lookup",argumentsText:JSON.stringify({cursor:turn})}]:[];
      if(turn===9 && req.tools.some(t=>t.name==="task_delegate"))toolCalls.push({
        id:"child",name:"task_delegate",argumentsText:JSON.stringify({id:"a",role:"analyze",sources:["r1","r2"],question:order})});
      return {text:turn>9?"AA-10 KB-20":"",toolCalls,usage};
    }};
    const result=await runAgent({goal:seq+". "+compare,model:parent,tools,subtasks:"auto",subagentModel:worker,
      emit:e=>events.push(e),requestApproval:async()=>({kind:"approve"})});
    expect(result.status).toBe("done");
    expect(events).toContainEqual(expect.objectContaining({type:"tool.started",callId:"child",subagent:{model:"worker",parallel:false}}));
    expect(overlapChecks).toBe(0);
  });
  it("separates independent requests but not cross-source comparisons",()=>{
    expect(independentQuestion(separate)).toBe(true);
    expect(independentQuestion(separate+" "+compare)).toBe(false);
    expect(independentQuestion(separate+" "+solo)).toBe(false);
    expect(requiresSourceOrder(order)).toBe(true);
  });
});
it("handles Turkish casing, accents and Unicode boundaries without switching UI locale",()=>{
  expect(isResumeCommand("KALDIĞIN YERDEN DEVAM ET!")).toBe(true);
  expect(isResumeCommand("Resume with a new task")).toBe(false);
  expect(taskIntent('Translate "use subagents"').explicit).toBe(false);
  expect(taskIntent("related reviewable undelegated").explicit).toBe(false);
  expect(taskIntent("Do not delegate. Compare").blocked).toBe(true);
  expect(taskIntent("Raporları karşılaştır. N’utilisez pas de sous-agents.").blocked).toBe(true);
});

it.each(LOCALES.map(({code})=>code))("routes all eleven instruction languages with UI set to %s", ui => {
  const prior=getLocale();
  try {
    setLocale(ui);
    for(const [resume,solo,serial,compare,delegate] of Object.values(examples)){
      expect(isResumeCommand(resume)).toBe(true);
      expect(taskIntent(solo).blocked).toBe(true);
      expect(taskIntent(serial).sequential).toBe(true);
      expect(taskIntent(compare).comparison).toBe(true);
      expect(taskIntent(delegate).explicit).toBe(true);
    }
  } finally {
    setLocale(prior);
  }
});
