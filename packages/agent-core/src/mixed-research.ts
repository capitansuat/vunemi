import {suspectInstructions} from "./guard.js";

// Bind the public search term separately from the private document and the question.
// Both the coordinator and browser reparse the original user request.
export function mixedResearch(goal:string){
  if(goal.length>1500 || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069<>]/u.test(goal))return;
  const line=goal.trim().replace(/[“”]/gu,'"');
  const en=/^(?:please )?(?:research|look up|investigate) "([^"]+)" (?:using|with|from) two (?:independent |different )?(?:web |online )?sources and (?:compare (?:them|the results) with|check (?:them )?against) (.+)$/iu.exec(line);
  const tr=/^"([^"]+)" konusunu iki (?:bağımsız |farklı )?(?:web |internet )?kaynağından araştır ve (.+?) ile karşılaştır(.*)$/iu.exec(line);
  const topic=(en??tr)?.[1]?.trim();
  if(!topic || !/^[\p{L}][\p{L}\p{M}\p{N} ’'-]{1,79}$/u.test(topic))return;
  const rest=en?.[2]??(tr![2]!+tr![3]!);
  const file=/^(?:"(~?\/[^"]+\.(?:txt|md|csv))"|(~?\/[\p{L}\p{N}_./-]+\.(?:txt|md|csv)))(?:[.?!,] *|$)(.*)$/iu.exec(rest);
  const path=file?.[1]??file?.[2];
  if(!path || /\/\.|\/\/|\\/u.test(path))return;
  const question=file![3]!;
  if(/["/\\]|\b(?:send|post|edit|write|save|delete|open|run|upload|create|share|email|download|publish)\b|gönder|kaydet|oluştur|yayınla|düzenle|sil\b/iu.test(question))return;
  return {topic,path,lang:en?"en" as const:"tr" as const};
}

type Hit={body:string;url:string;title:string};
export function checkedPublishers(raw:string,lang:string):Hit[]{
  const hits:unknown=JSON.parse(raw);
  if(!Array.isArray(hits)||hits.length!==2)throw Error("Two publishers required.");
  for(const [i,h] of hits.entries()){
    if(typeof h?.body!=="string" || h.body.length<30 || h.body.length>800 || suspectInstructions(h.body) ||
       typeof h.url!=="string" || h.url.length>700 || /[<>\s]/u.test(h.url))throw Error("Invalid excerpt.");
    const u=new URL(h.url);
    if(u.href!==h.url || u.protocol!=="https:" || u.username || u.password || u.port || u.hash || u.search ||
       !(i===0?u.hostname===lang+".wikipedia.org" && /^\/wiki\/[^/]+$/u.test(u.pathname):
        (u.hostname==="science.nasa.gov" && /^\/[a-z0-9-]+\/$/u.test(u.pathname)) ||
        (u.hostname==="images.nasa.gov" && /^\/details\/[\w.-]+$/u.test(u.pathname)) ||
        (u.hostname==="europepmc.org" && /^\/article\/[A-Z]+\/\w+$/u.test(u.pathname))))
      throw Error("Unexpected publisher.");
  }
  return hits;
}

const ordinal=/\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|\d+(?:st|nd|rd|th))\b/iu;
const clean=(s:string)=>s.toLowerCase().replace(/\s+/gu," ").trim();

// A rank can only be compared when subject, relation and reference point all match.
// Never treat two different publishers as two confirmations by default.
export function rankVerdict(topic:string,local:string,hits:Hit[]){
  const claim=clean(local).replace(/[.!]$/u,"");
  const rank=ordinal.exec(claim);
  if(!rank || !claim.startsWith(clean(topic)+" is the ") || !claim.includes(" from "))return;
  if(claim.length>280 || rank.index!==clean(topic).length+8 || /[^\p{L}\p{N} -]/u.test(claim))return;
  const position=(text:string)=>{
    const normalized=clean(text);
    const pattern=claim.replace(/[.*+?^${}()|[\]\\]/g,"\\$&").replace(ordinal,ordinal.source);
    const matches=[...normalized.matchAll(new RegExp("(?:^|[.!?] )"+pattern+"(?=[.,;!]|$)","giu"))];
    return new Set(matches.map(m=>m[1])).size===1?matches[0]![1]:undefined;
  };
  const a=position(hits[0]!.body),b=position(hits[1]!.body);
  if(!a || a!==b)return "The two sources do not independently confirm the same position.";
  return (a===rank[0]?"Correct. ":"Incorrect. ")+local.trim().replace(ordinal,a).replace(/[.!]$/u,"")+".";
}
