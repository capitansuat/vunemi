import {briefRequest} from "./web-brief.js";
import { groupRequest, aggregate } from "./group-query.js";
import { tableAnswer } from "./table-query.js";
import { stockList } from "./structured-check.js";
import type { Locale } from "@vunemi/i18n";
import type { TaskRecord, TaskOperation } from "./tasks.js";

export type Vote = "up" | "down" | null;
export type FeedbackTarget = "work" | "answer";
export type Satisfaction = Record<FeedbackTarget, Vote>;
type Count = { actual: number; expected: number };
export interface TaskQuality {
  version: 1;
  runId: string;
  // Cumulative execution evidence, including failed attempts before a retry.
  technical: {
    completed: number; failed: number; uncertain: number; skipped: number;
    sourceReads: number; writes: number; verifiedReads: number;
  };
  instructions: {
    contentCorrect?: boolean;
    formatCorrect?: boolean;
    plan?: Count;
    list?: Count;
    json?: boolean;
  };
  satisfaction: Satisfaction;
}

// Deliberately narrow. Only recognize direct response instructions, never
// search quoted material or apply one UI language as a fallback for another.
const formats = {
  en: [/^(?:answer|respond|summarize|summarise)(?: (?:it|this))? in (?:exactly )?(\d+) (?:bullet points?|bullets?)$/iu, /^(?:return |respond with )?(?:only json|json only)$/iu],
  tr: [/^(?:bunu )?(?:tam olarak )?(\d+) madde(?:de|yle| halinde) (?:özetle|yanıtla|cevapla)$/iu, /^sadece json(?: olarak)?(?: döndür| yanıtla| ver)?$/iu],
  de: [/^(?:antworte in|fasse (?:es |das )?in) (?:genau )?(\d+) stichpunkten?(?: zusammen)?$/iu, /^nur json(?: zurückgeben)?$/iu],
  fr: [/^(?:réponds|résume) en (?:exactement )?(\d+) (?:points?|puces?)$/iu, /^(?:uniquement du json|json uniquement)$/iu],
  it: [/^(?:rispondi|riassumi) in (?:esattamente )?(\d+) punti(?: elenco)?$/iu, /^solo json$/iu],
  es: [/^(?:responde|resume) en (?:exactamente )?(\d+) (?:puntos|viñetas)$/iu, /^solo json$/iu],
  pt: [/^(?:responda|resuma) em (?:exatamente )?(\d+) (?:pontos|tópicos)$/iu, /^(?:apenas|somente) json$/iu],
  ru: [/^(?:ответь|резюмируй) (?:ровно )?в (\d+) пунктах$/iu, /^только json$/iu],
  zh: [/^(?:请)?(?:用|分成?)(\d+)(?:个)?(?:要点|点)(?:回答|总结)$/u, /^(?:请)?只(?:输出|返回)\s*json$/iu],
  ja: [/^(?:ちょうど)?(\d+)(?:つの箇条書き|項目|点)で(?:答えて|まとめて)(?:ください)?$/u, /^json\s*のみ(?:で回答)?$/iu],
  ko: [/^(?:정확히 )?(\d+)개(?:의)? 항목으로 (?:답해|요약해)(?: 주세요)?$/u, /^json만(?: 출력)?$/iu],
} satisfies Record<Locale, [RegExp, RegExp]>;

function responseChecks(goal: string, answer: string, at:number): TaskQuality["instructions"] {
  const brief=briefRequest(goal);
  if(brief){
    // Citation shape is observable. Neither authorship nor truth can be inferred from it.
    const sections=answer.trim().split("\n\n");
    const refs=sections[2]?.split("\n")??[];
    return {formatCorrect:sections.length===3 && sections[0]!.endsWith(" [1]") &&
      sections[1]!.endsWith(" [2]") && refs.length===2 &&
      refs[0]!.startsWith("[1] https://"+brief.lang+".wikipedia.org/wiki/") &&
      /^\[2\] https:\/\/(?:images\.nasa\.gov\/details|europepmc\.org\/article)\//.test(refs[1]!)};
  }
  const grouped=groupRequest(goal,at);
  if (grouped) {
    const expected=aggregate(grouped);
    return {contentCorrect:answer.trim()===expected,formatCorrect:grouped.json || expected==="[]" ?
      isPairs(answer) : answer.trim().split("\n").every(line=>/^- \S+ \| -?\d+(?:\.\d+)?$/.test(line))};
  }
  const expectedTable=tableAnswer(goal);
  if (expectedTable!==undefined) {
    if (expectedTable.startsWith("[")) {
      try {
        const values:unknown=JSON.parse(answer);
        return {contentCorrect:JSON.stringify(values)===expectedTable,formatCorrect:Array.isArray(values)};
      } catch { return {contentCorrect:false,formatCorrect:false}; }
    }
    return {contentCorrect:answer.trim()===expectedTable,formatCorrect:/^-?\d+(?:\.\d+)?$/.test(answer.trim())};
  }
  const expectedList=stockList(goal);
  if (expectedList) {
    const rows=answer.trim().split(/\r?\n/);
    return {
      contentCorrect: rows.map(row=>row.replace(/^[-*•]\s+/, "")).join("\n")===expectedList.replace(/^- /gm,""),
      formatCorrect: rows.length===2 && rows.every(row=>/^[-*•]\s+[A-Z][A-Z0-9_-]*\s*\|\s*\d+$/.test(row)),
    };
  }
  if (goal.length > 512) return {};
  const request = goal.normalize("NFKC").trim().replace(/[.!。]$/u, "");
  for (const [list, json] of Object.values(formats)) {
    if (json.test(request)) {
      try { JSON.parse(answer); return { json: true }; }
      catch { return { json: false }; }
    }
    const expected = Number(list.exec(request)?.[1]);
    if (expected > 0 && expected <= 10000) {
      let actual = 0;
      let fence = "";
      for (const line of answer.split(/\r?\n/)) {
        const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
        if (marker) {
          if (!fence) fence = marker;
          else if (marker.startsWith(fence)) fence = "";
        } else if (!fence && /^(?:[-*+•・]|\d+[.)、])(?:[ \t]+\S|(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]))/u.test(line)) actual++;
      }
      return { list: { actual, expected } };
    }
  }
  return {};
}

export function assessTaskQuality(
  task: TaskRecord, assessment: { remaining: readonly unknown[]; uncertain: readonly TaskOperation[] },
  answer: string | undefined, tracking: (name: string) => boolean,
): TaskQuality {
  const technical = { completed: 0, failed: 0, uncertain: 0, skipped: 0, sourceReads: 0, writes: 0, verifiedReads: 0 };
  const uncertain = new Set(assessment.uncertain);
  for (const op of task.operations) {
    if (tracking(op.tool) || op.parentCallId) continue;
    if (uncertain.has(op)) technical.uncertain++;
    else if (op.status === "failed") technical.failed++;
    else if (op.status === "completed") {
      technical.completed++;
      switch (op.fileEvidence?.kind) {
        case "source-read": technical.sourceReads++; break;
        case "write": technical.writes++; break;
        case "verified-read": technical.verifiedReads++; break;
      }
    } else technical.skipped++;
  }
  const instructions = answer === undefined ? {} : responseChecks(task.goal, answer,task.createdAt);
  if (task.planAccepted && task.steps.length) {
    instructions.plan = { actual: task.steps.length - assessment.remaining.length, expected: task.steps.length };
  }
  return { version: 1, runId: task.activeRunId, technical, instructions, satisfaction: { work: null, answer: null } };
}

function isPairs(answer:string) {
  try {
    const pairs:unknown=JSON.parse(answer);
    return Array.isArray(pairs) && pairs.every(pair=>Array.isArray(pair) && pair.length===2 && typeof pair[0]==="string" && Number.isFinite(pair[1]));
  } catch { return false; }
}
