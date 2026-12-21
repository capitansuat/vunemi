// Complete, user-bound source sets only. Never discover commands or paths
// in a web page, document, or workbook.
export type Research =
  | {kind:"web"; urls:string[]; json:boolean}
  | {kind:"report"; documents:string[]; topic:string; book:string; out:string};

export function researchPlan(goal:string):Research|null {
  const web=/^Vunemi tarayıcısında (https:\/\/[^\s"]+) ile (https:\/\/[^\s"]+) (JSON kayıtlarını|sayfalarını) ayrı ayrı açarak araştır\. İngilizce başlıklarıyla yayın ayı\/yılı bilgilerini içeren iki kısa Türkçe maddede kapsam farkını kaynak bağlantılarıyla karşılaştır\.$/u.exec(goal.trim());
  if(web){
    const urls=web.slice(1,3);
    try {
      if(new Set(urls).size!==2 || urls.some(raw=>{
        const url=new URL(raw);
        return url.href!==raw || url.username || url.password || url.hash || url.search || url.port;
      }))return null;
    } catch{return null;}
    return {kind:"web",urls,json:web[3]==="JSON kayıtlarını"};
  }
  const match=/^("[^"\n]+"(?: ile "[^"\n]+"){1,5}) belgelerinde "([\p{L}\d -]{2,60})" konusunu araştır\. "([^"]+)" dosyasındaki tüm sayfaların SUM toplamlarını doğrula\. Kaynaklı raporu "([^"]+)" olarak kaydet ve geri okuyup doğrula\.$/u.exec(goal.trim());
  if(!match)return null;
  const documents=Array.from(match[1]!.matchAll(/"([^"]+)"/g),m=>m[1]!);
  const topic=match[2]!.trim(),book=match[3]!,out=match[4]!;
  const paths=[...documents,book,out];
  if(!topic || !documents.every(d=>/\.(pdf|docx)$/i.test(d)) || !/\.xlsx$/i.test(book) ||
     !/\.(?:docx|pdf|xlsx)$/i.test(out) || new Set(paths.map(p=>p.toLowerCase())).size!==paths.length ||
     new Set(paths.map(p=>base(p).toLowerCase())).size!==paths.length ||
     paths.some(p=>!/^\/(?:[\p{L}\d_][\p{L}\d_. -]*\/)*[\p{L}\d_][\p{L}\d_. -]*$/u.test(p)))return null;
  return {kind:"report",documents,topic,book,out};
}

const base=(p:string)=>p.split("/").at(-1)!;
const clean=(s:string)=>s.replace(/\s+/g," ").trim();

export function publication(raw:string,url:string,json:boolean,budget:number){
  const head=raw.slice(0,raw.indexOf("\n"));
  if(!head.startsWith("[tab ") || !head.endsWith(" — "+url))throw Error("Unexpected research page");
  const body=raw.slice(head.length).split("\n[Read:")[0]!.split("\n\n[Whole page text")[0]!.trim();
  let title:string,date:string,abstract:string;
  if(json){
    const record=JSON.parse(body);
    title=record.title; date=record.pub_date??record.date; abstract=record.abstract;
  }else{
    title=head.slice(head.indexOf("] ")+2,-url.length-3).split(" | ")[0]!.replace(/^RFC\s*\d+:\s*/i,"");
    date=/\b(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{4}\b/.exec(body.slice(0,2000))?.[0]??"";
    abstract=body.split(/^#{1,4} +\[?Abstract\b.*$/im)[1]?.split(/^#/m)[0]??"";
  }
  if(typeof title!=="string" || !/^[\p{L}\d][\p{L}\d .,:()/-]{0,149}$/u.test(title) ||
     typeof date!=="string" || !/^[A-Za-z]+ \d{4}$/.test(date) || typeof abstract!=="string" || !clean(abstract))
    throw Error("Missing publication metadata");
  return {title,date,url,abstract:clean(abstract).slice(0,budget)};
}

// Technical identifiers and numerical claims must occur in the same source.
// This catches invented acronyms, not general paraphrase errors.
export function turkishProse(line:string){
  // Catch common untranslated function words and predicates, retaining
  // technical names and acronyms. This is a language check only.
  return !/\b(?:the|which|that|and|with|describes?|defines?|establish(?:es)?|indicates?|specif(?:y|ies)|includes?|provides?|explains?|controls?|supports?)\b/i.test(line);
}
export function supportedSummary(line:string,source:{title:string;abstract:string;date:string}){
  const facts=new Set((source.title+" "+source.abstract+" "+source.date).match(/[\p{L}\d]+/gu));
  const anchor=source.title.match(/\b[A-Z]{2,}\b/)?.[0];
  if(anchor && !line.match(/[\p{L}\d]+/gu)?.includes(anchor))return false;
  return !!line && turkishProse(line) && line.length<=240 && !/https?:|[<>\[\]]|\p{Script=Han}/iu.test(line) &&
    (line.match(/[\p{L}\d]+/gu)??[]).every(token=>!/[A-Z]{2,}|\d/.test(token)||facts.has(token));
}

// Flat, contiguous line-item sheets, one exact integer SUM per sheet.
// A cached answer never suffices. Reject unknown formulas and extra cells.
export function sheetTotals(text:string){
  const pages=text.trim().split(/^Sheet: /m);
  if(pages.shift()!=="" || !pages.length || pages.length>20)throw Error("Unsupported workbook");
  const seen=new Set<string>();
  return pages.map(page=>{
    const [name,a,b,...cells]=page.trim().split(/\r?\n/);
    if(!name || !/^[\p{L}\d][\p{L}\d _-]*$/u.test(name) || seen.has(name.toLowerCase()) ||
       !a?.startsWith("A1: ") || !b?.startsWith("B1: ") || cells.length<4 || cells.length%2)throw Error("Invalid sheet layout");
    seen.add(name.toLowerCase());
    const last=cells.length/2+1;
    let total=0n;
    for(let r=2;r<last;r++){
      const label=cells[2*r-4]!,value=cells[2*r-3]!;
      if(!label.startsWith("A"+r+": ") || label.includes("formula=") || !value.startsWith("B"+r+": ") || !/^-?\d{1,14}$/.test(value.split(": ")[1]??"") || value.split(": ").length!==2)throw Error("Unsupported line item");
      total+=BigInt(value.split(": ")[1]!);
    }
    if(!/^A\d+: (?:Total|Toplam)$/i.test(cells.at(-2)!) || !cells.at(-2)!.startsWith("A"+last+": ") ||
      cells.at(-1)!=="B"+last+": formula=SUM(B2:B"+(last-1)+"); cached="+total)throw Error("Formula or cached total differs from source cells");
    const unit=b.slice(4);
    if(!/^[\p{L}][\p{L}\d %/-]{0,32}$/u.test(unit) || a.includes("formula="))throw Error("Unsupported headers");
    return {name,total:String(total),cell:"B"+last,unit};
  });
}

export function makeReport(job:Extract<Research,{kind:"report"}>,texts:string[],workbook:string){
  if(texts.length!==job.documents.length)throw Error("Incomplete sources");
  const rows=[["Kaynak","Bulgu"]];
  texts.forEach((text,i)=>{
    if(text.length>120000 || text.includes("[… the first"))throw Error("Incomplete document");
    const sentence=clean(text).split(/(?<=[.!?])\s+/).find(s=>s.toLocaleLowerCase("tr").includes(job.topic.toLocaleLowerCase("tr")));
    if(!sentence || sentence.length>420 || !/^[\p{L}\d][\p{L}\d ,.'’():%!?/-]*$/u.test(sentence))throw Error("Missing or unsupported source excerpt");
    rows.push([base(job.documents[i]!),sentence]);
  });
  for(const {name,total,cell,unit} of sheetTotals(workbook))rows.push([base(job.book)+" / "+name+" / "+cell,"Toplam "+total+" "+unit]);
  const title=job.topic+" araştırması";
  const markdown="# "+title+"\n\n"+rows.slice(1).map(([source,value])=>"## "+source+"\n\n"+value).join("\n\n");
  const sheet=/\.xlsx$/i.test(job.out);
  const args=sheet?{path:job.out,rows}:{path:job.out,markdown};
  const verify=(raw:string)=>{
    const expected=sheet?rows.flatMap(([k,v],i)=>["A"+(i+1)+": "+k,"B"+(i+1)+": "+v]).join("\n"):[title,...rows.slice(1).flat()].join(" ");
    const body=sheet?raw.replace(/^Sheet: [^\n]+\n/,""):raw;
    if(clean(body)!==clean(expected))throw Error("Saved report differs from source evidence");
  };
  return {args,verify,rows};
}


/** Bind each translated statement to its own abstract, even if two
 * publications share the same main abbreviation. */
export function publicationLine(value:unknown,source:{title:string;abstract:string;date:string}){
  if(!value || typeof value!=="object")return null;
  const {quote,summary}=value as {quote?:unknown;summary?:unknown};
  if(typeof quote!=="string"||typeof summary!=="string")return null;
  const snippet=clean(quote);
  if(snippet.length<12||snippet.split(" ").length<4||snippet.split(" ").length>25||
     !clean(source.abstract).includes(snippet)||!supportedSummary(summary,source))return null;
  return clean(summary);
}
