import {folderQuestion, type FolderQuery} from "./folder-query.js";
import type {ToolRegistry} from "./tools.js";
import type {TaskRecord} from "./tasks.js";
import type {ChatMessage} from "./provider.js";

export type FolderStep =
  | {name:"files_list"; path:string; query:FolderQuery}
  | {name:"files_read"; path:string};
export interface FolderPlan {
  steps:FolderStep[];
  interpret:boolean;
}

// Quoted paths stay literal. Only split conjunctions outside them. Fail the
// entire parse on extra actions rather than silently answering a partial goal.
export function folderPlan(goal:string):FolderPlan|undefined {
  if(goal.length>1600 || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069<>]/u.test(goal))return;
  const literals:string[]=[];
  const text=goal.trim().replace(/[.?!]$/u,"").replace(/"([^"“”]+)"|“([^"“”]+)”/gu,
    (_,a,b)=>"<"+(literals.push(a??b)-1)+">");
  if(/["“”]/u.test(text) || !literals.length || literals.length>7)return;
  const en=/^in <0>\s*,?\s+(.+)$/iu.exec(text);
  const tr=/^<0> klasöründe(?:ki)?\s*,?\s+(.+)$/iu.exec(text);
  const root=literals[0]!;
  if(!/^~?\//.test(root) || root.trim()!==root || /(?:^|\/)\.{1,2}(?:\/|$)/.test(root))return;
  const steps:FolderStep[]=[];
  // Reuse the existing single-question grammar across languages when clauses
  // have their own explicit directory. No inference of missing directories.
  if(!en && !tr){
    for(const part of text.split(/\s*;\s*|\s+(?:and then|then|ardından|sonra)\s+/iu)){
      const q=folderQuestion(part.replace(/<(\d+)>/g,(_,n)=>'"'+literals[Number(n)]+'"'));
      if(!q)return;
      steps.push({name:"files_list",...q});
    }
  }else{
    let body=(en??tr)![1]!.replace(/İ/g,"i").toLowerCase().replace(/\s+/gu," ");
    // Leave the open-ended question to the normal model. It cannot provide
    // paths or new operations to the deterministic part of the plan.
    const tail=en ? /(?:^|[,;] | and | then )read ((?:<\d+>(?:(?:, | and )(?=<))?)+) (?:to |and )?(?:explain|summarize|compare|describe|report|tell me) [^<>]+$/u.exec(body)
      : /(?:^|[,;] | ve | sonra )((?:<\d+>(?:(?:, | ve )(?=<))?)+) dosya(?:sını|larını) okuyup [^<>]+(?:açıkla|özetle|karşılaştır|bildir)$/u.exec(body);
    if(tail && /\b(?:send|delete|copy|move|rename|save|upload|open|execute|write|append|create|read|download|list|count|modify)\b|(?:gönder|kaydet|kopyala|oluştur|yeniden adlandır|çalıştır|taşı|listele|sil)(?:[.! ]|$)/iu.test(tail[0].slice(tail[0].lastIndexOf(">")+1)))return;
    if(tail)body=body.slice(0,tail.index).replace(/(?:,|;| and| ve| then| sonra)$/u,"");
    let prior="";
    for(const part of body.split(/\s*[,;]\s*(?:(?:and|then|ve|sonra|ardından) )?| (?:and then|and|then|ve|ardından|sonra) /u)){
      if(!part && tail && !body)break;
      let clause=part;
      if(en && prior && /^(?:the )?[a-z0-9]+ files$/u.test(part))clause=prior+" "+part;
      const count=en ? /^count (?:the )?(?:([a-z0-9]+) )?files$/u.exec(clause)
        : /^(?:([a-z0-9]+) )?dosyaları(?:nı)? say$/u.exec(clause);
      const list=en ? /^list (?:the )?(?:([a-z0-9]+) )?files(?: alphabetically| in alphabetical order)?$/u.exec(clause)
        : /^(?:([a-z0-9]+) )?dosyaları(?:nı)?(?: alfabetik (?:sırayla|olarak))? listele$/u.exec(clause);
      const newest=en ? /^(?:identify|find|name|show) (?:the )?(?:most recently modified|latest|newest) file$/u.test(clause)
        : /^en son değiştirilen dosyayı (?:bul|göster|belirt)$/u.test(clause);
      if(!count && !list && !newest)return;
      prior=count?"count":list?"list":"";
      const ext=(count??list)?.[1];
      const q=folderQuestion('How many '+(ext?ext+' ':'')+'files are in "'+root+'"?');
      if(!q)return;
      steps.push({name:"files_list",path:root,query:{kind:count?"count":list?"list":"newest",extension:ext,locale:en?"en":"tr"}});
    }
    if(tail){
      for(const match of tail[1]!.matchAll(/<(\d+)>/g)){
        const file=literals[Number(match[1])];
        if(!file || file.trim()!==file || !/^[^.\\/:][^\\/:]*\.txt$/iu.test(file))return;
        steps.push({name:"files_read",path:root.replace(/\/$/,"")+"/"+file});
      }
    }
  }
  if(steps.length<2 || steps.length>6)return;
  return {steps,interpret:steps.some(s=>s.name==="files_read")};
}

export function planEnabled(plan:FolderPlan,tools:ToolRegistry){
  return plan.steps.every(({name})=>tools.sourceOf(name)==="files:read" && tools.get(name)?.actionClass==="read");
}
export function plannedId(runId:string,index:number){return runId+".read."+index+".call";}

export function planLabel(step:FolderStep){
  if(step.name==="files_read")return "Document";
  const {kind,extension,locale}=step.query;
  const label=locale==="tr"?{count:"Sayı",list:"Liste",newest:"Son değiştirilen"}[kind]:
    {count:"Count",list:"List",newest:"Last modified"}[kind];
  return (extension?extension.toUpperCase()+" ":"")+label;
}

// A continuation can reuse a completed, redacted result only from this task,
// with its original call and exact arguments still present in conversation.
// Some providers insert JSON whitespace or escape the path on a model switch.
// Reuse only a single unambiguous path, never a changed read or duplicate key.
function sameReadArgs(args:string,path:string) {
  if(args===JSON.stringify({path}))return true;
  if(args.length>16384 || !/^\s*\{\s*"path"\s*:\s*"(?:[^"\\]|\\.)*"\s*\}\s*$/u.test(args))return false;
  try {return JSON.parse(args).path===path;}catch{return false;}
}
export function priorResult(task:TaskRecord,history:ChatMessage[],step:FolderStep,index:number,callId=plannedId){
  for(const owner of [...task.runIds].reverse()){
    const id=callId(owner,index);
    if(!task.operations.some(o=>o.callId===id && o.runId===owner && o.status==="completed" &&
        o.tool===step.name && o.actionClass==="read"))continue;
    const i=history.findIndex(m=>m.role==="assistant" && m.toolCalls?.length===1 &&
      m.toolCalls[0]?.id===id && m.toolCalls[0].name===step.name &&
      sameReadArgs(m.toolCalls[0].argumentsText,step.path));
    const msg=history[i+1];
    if(i<0 || msg?.role!=="tool" || msg.toolCallId!==id || msg.toolName!==step.name)continue;
    const receipt="\n[Vunemi successful call receipt: "+JSON.stringify(id)+"]";
    if(!msg.content.endsWith(receipt))continue;
    let value=msg.content.slice(0,-receipt.length);
    const start='<untrusted_content source="files_list">\n',end='\n</untrusted_content>';
    if(step.name==="files_list" && value.startsWith(start) && value.endsWith(end))
      value=value.slice(start.length,-end.length);
    if(step.name==="files_list" && !/^\d+$|^```/u.test(value))continue;
    return {id,value};
  }
}

export function readPlanTitles(plan:FolderPlan){
  return plan.steps.map(s=>planLabel(s)+" — "+s.path);
}
