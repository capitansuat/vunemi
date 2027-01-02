// Only complete, explicit summary requests use the single-document route.
// All other tasks retain the normal planner, including calculations and writes.
export function singleDocumentQuestion(question:string):boolean {
  const q=question.trim().replace(/\s+/gu," ").replace(/\s*[.!?。！？]$/u,"").trim();
  if (/^(?:(?:summari[sz]e|résume|resume|resuma|riassumi|перескажи|总结|概括) SOURCE|fasse SOURCE zusammen|SOURCE (?:dosyasını özetle|özetle|(?:dosyasının )?(?:kısa )?özetini ver|を要約して|를 요약해 줘))$/iu.test(q))
    return true;
  if (/\b(?:total|percentage|average|ratio|difference|duration|how many|how much|count|translate|convert|compare|research|then|also|update|add|change|forward|schedule|reply to|use|lookup|look up|other|another|previous|earlier|above|below|yesterday|today|web|browser|tab|window|website)\b/iu.test(q))return false;
  return /^(?:read SOURCE and (?:tell me|explain|describe|report) (?:why|which|what|the|who|when|whether)|summari[sz]e SOURCE with the) [a-z][a-z ,'-]{1,180}$/iu.test(q);
}

type LineRun={line:string;repeat:number};

// Preserve order, multiplicity and every character. Only the model input changes.
// Receipts, recovery and validation always use the complete original document.
export function documentContext(text:string):{text:string}|{lines:LineRun[]} {
  if(text.length<1024 || !text.includes("\n"))return {text};
  const lines:LineRun[]=[];
  for(const line of text.split("\n")){
    const last=lines.at(-1);
    if(last && last.line===line)last.repeat++;
    else lines.push({line,repeat:1});
  }
  return JSON.stringify(lines).length<text.length*0.7?{lines}:{text};
}

// Signs and percentages carry meaning even when the digits are identical.
// A hyphen joining digits is part of a date or range, not a unary minus.
export function quantityIssue(answer:string,source:string):string|undefined {
  const quantities=(s:string)=>Array.from(s.normalize("NFKC").matchAll(
    /(?<![\p{L}\d])([−-]?)(%?)(\d+(?:[.,]\d+)?)(\s*%)?/gu
  ),m=>(m[1]?"-":"")+m[3]+(m[2]||m[4]?"%":""));
  const available=new Set(quantities(source));
  for(const value of quantities(answer)){
    if(!available.has(value) && /[-%]/u.test(value))return "A sign or percentage is unsupported by the source.";
    if(!available.has(value) && (available.has("-"+value)||available.has(value+"%")||available.has("-"+value+"%")))
      return "Preserve the reported sign and percentage.";
  }
}
