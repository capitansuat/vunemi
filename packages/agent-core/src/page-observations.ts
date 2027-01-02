// Historical observations remain in their original tool turn, never in the system prompt.
// Keep only complete numeric rows with distinct labels. Never reconstruct missing cells.
export function historicalRows(content: string, limit = 1000): string {
  return numericRows(content, limit, false).join("\n");
}

function numericRows(content: string, limit: number, local: boolean): string[] {
  const lines = content.slice(0, 12000).split("\n");
  const records: string[] = [];
  const cells = (s: string) => s.startsWith("| ") && s.endsWith(" |") && !s.includes("\\|")
    ? s.slice(2, -2).split(" | ").map(x => x.trim()) : [];
  let heading = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^#{1,6} /.test(line)) heading = line;
    const keys = cells(line);
    if (keys.length < 2 || keys.some(k => !k) || new Set(keys).size !== keys.length ||
        lines[i+1] !== "| " + keys.map(() => "---").join(" | ") + " |") continue;
    const prior = lines[i-2]?.trim() ?? "";
    const scope = prior && !prior.startsWith("|") && !prior.startsWith("[tab ") && prior !== heading ? (local ? [prior] : [heading, prior]) : [heading];
    for (let j = i+2; j < lines.length; j++) {
      const row = cells(lines[j]!);
      if (row.length !== keys.length) break;
      if (!row.some(value => /\p{N}/u.test(value))) continue;
      const record = JSON.stringify([scope.filter(Boolean), keys.map((key,k) => [key,row[k]])]);
      if (record.length + 1 > limit) continue;
      limit -= record.length + 1;
      records.push(record);
    }
  }
  return records;
}

// Keep the exact text of a requested item alongside, but separate from,
// table rows. Only a local caption can override the enclosing heading.
// This is a bounded view of the current read, never a new source of facts.
export function scopedEvidence(goal:string, content:string):string | undefined {
  const page=content.slice(0,12000);
  if (!page.includes("| --- |")) return;
  const tokens=(s:string)=>s.normalize("NFC").match(/[\p{L}\p{N}_-]+/gu) ?? [];
  const requested=new Set(tokens(goal.slice(0,2000)).filter(t=>/\p{L}/u.test(t)).map(t=>t.toLowerCase()));
  const details:string[][]=[];
  let heading="";
  for(const line of page.split("\n")){
    if(/^#{1,6} /.test(line)){ heading=line.slice(0,120); continue; }
    if(line.length>200 || !/\d/.test(line) || /^[|[<#]/.test(line) || line.includes("://")) continue;
    if(!tokens(line).some(t=>requested.has(t.toLowerCase()) && (t.length>2 || /\p{Lu}|\p{Lo}/u.test(t)))) continue;
    details.push([heading,line]);
    if(details.length===4)break;
  }
  if(!details.length)return;
  const tables=numericRows(page,900,true);
  if(!tables.length)return;
  return JSON.stringify({details,tables:tables.map(row=>JSON.parse(row))});
}

export const PAGE_CONTEXT = "Keep each observation tied to its source, section, period, entity and exact column. Use only the explicit pair for a direct comparison. Omit unrelated neighbours and their values unless requested. Never infer ordering rules or causes from rank. Separate individual, weekly and cumulative figures. A correction challenges only the disputed claim: recheck it without discarding other supported facts. Only call two values conflicting if subject, metric, period and unit all match. For missing or conflicting data, try another permitted read if useful, report both observations and unresolved gaps. Never infer freshness, a result from placeholders, or split fused digits by guesswork.";

// Tie this hint to the current request and tab. No page data becomes instructions.
export function pageReadHint(turns: readonly {role:string; toolName?:string; content:string}[]): string | undefined {
  const seen = new Map<string, Set<string>>();
  for (let i=turns.length-1; i>=0; i--) {
    const turn=turns[i]!;
    if (turn.role==="user" && turn.content.startsWith("<user_request>")) break;
    if (turn.role!=="tool" || !turn.toolName?.startsWith("page_")) continue;
    if (!["page_describe","page_read","page_wait"].includes(turn.toolName)) break;
    const source=turn.content.match(/^(?:\[tab \d+\]) [^\n]+ — https?:\/\/[^\n]+/m)?.[0];
    if (!source) continue;
    const kinds=seen.get(source) ?? new Set<string>();
    if (/\(no visible text\)|\(the page has no readable content yet\)/.test(turn.content)) {
      if (kinds.has("empty")) return "This source stayed empty on a second read. Do not wait or repeat it. Use earlier supported observations and explicitly identify what remains unverified.";
      kinds.add("empty");
    } else if (/\| --- \||\bcolumnheader\b/.test(turn.content)) {
      kinds.add(turn.toolName);
      if (kinds.has("page_read") && kinds.has("page_describe")) return "Both the text and structure of this table are available. Use those receipts for all supported plan steps. Address the user's exact comparison, not a broader ranking. If only asked about this page, finish from it now. Distinguish displayed numbers from confirmed live status. Give a concise answer with separate observed and unknown facts. Never state a cause, ranking rule, timing or completion status unless explicitly shown. A zero alone proves none of them. For a pair, answer who leads within that pair first or say that the live comparison is unknown. Do not follow unrelated links or repeat reads.";
    }
    seen.set(source,kinds);
  }
}

// Accept only direct siblings and complete cells. Accessible row names
// may concatenate text, so never use those names to infer numeric values.
function accessibleTables(page:string) {
  const tables:string[][][]=[];
  let rows:string[][]|undefined, row:string[]|undefined;
  let depth=-1, rowDepth=-1;
  for (const line of page.split("\n")) {
    const node=line.match(/^( *)\[\d+\] (\w+)(?: "([^"]*)")?/);
    if(!node) continue;
    const level=node[1]!.length, role=node[2]!;
    if(level<=depth) rows=undefined;
    if(level<=rowDepth) row=undefined;
    if(role==="table" || role==="grid"){
      rows=[]; tables.push(rows); depth=level; row=undefined;
    } else if(rows && role==="row"){
      row=[]; rows.push(row); rowDepth=level;
    } else if(row && level===rowDepth+2 && ["columnheader","cell","gridcell","rowheader"].includes(role)){
      row.push(node[3]??"");
    }
  }
  return tables.flatMap(([header,...rows])=>header && header.length>=2 && header.every(Boolean)
    ? [rows.filter(r=>r.length===header.length && r.every(Boolean))] : []);
}

// Use the same four fields in both renderings. Never split joined digits.
export function displayedPairs(page:string) {
  const source=page.slice(0,12000);
  const linked=[...source.matchAll(/^( *)\[\d+\] link "([^"\n]{2,70})"\n\1(\d+)\n\1(\d+)\n\1\[\d+\] link "([^"\n]{2,70})"$/gm)]
    .map(m=>[m[2]!,m[3]!,m[4]!,m[5]!] as const);
  return [...source.matchAll(/^- \[([^\]\n]{2,70})\]\(https?:\/\/[^)\n]+\) (\d+) \| (\d+) \[([^\]\n]{2,70})\]\(https?:\/\/[^)\n]+\)$/gm)]
    .map(m=>[m[1]!,m[2]!,m[3]!,m[4]!] as const).concat(linked);
}

// A comparison in a list and a ranking table are distinct relationships.
// Only flag an explicit switch to an unrequested third party in the same
// comparison block. Never transfer labels or instructions from the page.
export function pairIssue(goal:string, answer:string, page:string):string | undefined {
  const fold=(s:string)=>s.normalize("NFC").toLowerCase();
  const mentions=(s:string,name:string)=>new RegExp("(?<![\\p{L}\\p{N}])"+name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"(?![\\p{L}\\p{N}])","u").test(fold(s));
  const direct=/kim önde|who (?:is ahead|leads|is leading)|wer führt|qui mène|quién va ganando|quem lidera|chi è in vantaggio|кто лидирует|谁领先|どちらがリード|누가 앞/iu.test(goal);
  const followUp=direct || /rakib|rakip|counterpart|opponent|partner/iu.test(goal);
  const pairs=displayedPairs(page).filter(([a,,,b])=>fold(a)!==fold(b) &&
    (mentions(goal,fold(a)) || mentions(goal,fold(b)) ||
      (followUp && mentions(answer,fold(a)) && mentions(answer,fold(b)))));
  if(pairs.length!==1)return;
  const [a,x,y,b]=pairs[0]!;
  const left=fold(a),right=fold(b);
  const [subject,other]=mentions(goal,right) ? [right,left] : [left,right];
  if (!mentions(answer,other) && !direct) return;
  const linkedText=answer.replace(/\*{1,2}/g,"").replace(/[ \t]*[-–—][ \t]*/g,"–");
  const tables=page.split(/\n\s*\n/).filter(section=>section.includes("| --- |"))
    .map(section=>section.split("\n").filter(line=>line.startsWith("| ") && line.endsWith(" |") && /\d/.test(line))
      .map(line=>line.slice(2,-2).split(" | ")));
  if(page.includes("columnheader")) tables.push(...accessibleTables(page));
  let hasPeer=false;
  for (const table of tables) {
    const rows=table.map(row=>row.map(fold));
    for (const row of rows) {
      const at=row.indexOf(subject);
      if (at<0) continue;
      for (const peer of rows.slice(0,50)) {
        const third=peer[at];
        if (!third || peer.length!==row.length || third===subject || third===other || !/^[\p{L}][\p{L} .'-]{1,69}$/u.test(third) ||
            mentions(goal,third)) continue;
        hasPeer=true;
        if(!mentions(answer,third)) continue;
        const linked=mentions(linkedText,subject+"–"+third) || mentions(linkedText,third+"–"+subject);
        const mixed=linked || answer.split(/\n\s*\n/).some(block=>{
          if (!mentions(block,subject) || !mentions(block,third)) return false;
          const values=new Set(block.match(/\b\d+\b/g));
          return row.some((v,k)=>{
            const w=peer[k]!;
            if (!/^\d+$/.test(v) || !/^\d+$/.test(w) || v===w || !values.has(v) || !values.has(w)) return false;
            // A pair of short numbers may just be row indices or periods.
            if (v.length>=2 && w.length>=2 && !mentions(goal,v) && !mentions(goal,w)) return true;
            return !mentions(block,other) && new RegExp("\\b(?:"+v+"\\s*[-–—:]\\s*"+w+"|"+w+"\\s*[-–—:]\\s*"+v+")\\b").test(block);
          });
        });
        if (mixed) return "The directly paired row and a separate table use different counterparts. Answer the direct comparison only using the two names in that row. If live status is not confirmed, say so. Give the requested subject's own columns separately. Do not name unrequested third parties, even in notes. Adjacent table entries establish no pairing.";
      }
    }
  }
  if(direct && hasPeer && (!mentions(answer,other) ||
      !(new RegExp("\\b"+x+"\\s*[-–—:|/]\\s*"+y+"\\b").test(answer.replace(/\*/g,"")) ||
        /unknown|unclear|cannot tell|not confirmed|bilinmiyor|belirsiz|doğrulanam|unbekannt|inconnu|desconocido|desconhecido|sconosciuto|неизвестно|未知|不明|알 수 없/iu.test(answer))))
    return "Address the direct pair. Quote the two displayed values in source order separated by a dash. Explain whether the live lead is established. Never substitute a table position.";
}

// Only challenge a positive claim about freshness on an observed numeric
// table. Negated claims and explicit uncertainty are valid answers.
export function freshnessIssue(answer:string,page:string):string|undefined {
  if (!/\| --- \||\b(?:columnheader|gridcell)\b/.test(page) || !/\d/.test(page)) return;
  const claim=/\b(?:stale|outdated|out.of.date|placeholder|obsolete|veraltet|obsolète|desactualizad[oa]|desatualizad[oa]|obsolet[oa])\b|güncel değil|eski (?:bir )?(?:kayıt|veri)|устарел|已过时|古いデータ|오래된 데이터/iu;
  const uncertain=/\b(?:unclear|unknown|unconfirmed|unverified|cannot|can't|whether|no evidence|not (?:a |necessarily )?|isn't |doesn't |unable to)\b|bilinmiyor|söylenemez|belirsiz|doğrulanam|不明|无法确认|불분명/iu;
  for(const sentence of answer.slice(0,12000).split(/[.!?\n。！？]/u)){
    const match=sentence.match(claim);
    if (!match || uncertain.test(sentence)) continue;
    if (!page.toLowerCase().includes(match[0].toLowerCase()))
      return "The read does not establish freshness or explain the discrepancy. Remove guesses about age, delay or placeholders. Report each observed value with its scope and state that timing and cause are unknown.";
  }
}
