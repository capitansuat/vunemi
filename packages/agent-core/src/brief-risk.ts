import type {Locale} from "@vunemi/i18n";

// Decide from the same bounded evidence the writer will receive, before
// either local model is loaded. Never route on a topic or a publisher name.
export function needsPrimaryBrief(first:string,second:string){
 const years=new Set((first+"\n"+second).match(/(?<!\d)(?:1[5-9]|20)\d{2}(?!\d)/gu));
 if(years.size>1)return true;
 // English captions or abstracts may describe a reconstruction rather
 // than an observation, or explicitly qualify conflicting findings.
 return /\b(?:artist['’]?s? (?:impression|concept|illustration)|not to scale|hypothetical|conflicting (?:evidence|reports|results)|contradict(?:s|ed|ory)|no evidence|unconfirmed)\b/iu.test(second);
}

// Routing hints only. A missed signal still gets the existing local check.
// Keep each expression bounded by the validated brief field length.
const signals:Record<Locale,RegExp>={
 en:/\b(?:not|never|no|without|unlike|however|contrary|caus\w*|because|due to|led to|result\w*|destroy\w*|prevent\w*|increas\w*|decreas\w*|first|last|million\w*|thousand\w*|percent|years?)\b/iu,
 tr:/(?:değil|hiç|aksine|ancak|neden|sebep|sonucu|yol aç|sayesinde|engelle|yok et|artış|azal|ilk kez|son kez|milyon|yüzde|yıl|madı|medi)/iu,
 de:/(?:nicht|niemals|kein|jedoch|widerspr|ursach|aufgrund|dadurch|führte|zerstör|verhinder|anstieg|million|tausend|prozent|jahr)/iu,
 fr:/(?:jamais|aucun|\bpas\b|cependant|contraire|caus|provoqu|grâce|entra[iî]n|détru|empêch|augment|million|millier|pour cent|\bans?\b)/iu,
 es:/(?:\bno\b|nunca|sin embargo|contrari|caus|debido|provoc|generó|destru|impid|aument|mill[oó]n|miles|por ciento|años?)/iu,
 it:/(?:\bnon\b|\bmai\b|tuttavia|contrari|caus|provoc|dovut|grazie|distru|impedi|aument|milion|migliaia|per cento|\bann[io]\b)/iu,
 pt:/(?:não|nunca|porém|contrári|caus|devido|provoc|result|destru|impedi|aument|milh|milhares|por cento|\banos?\b)/iu,
 ru:/(?:никогда|(?:^|\s)не\s|однако|вопреки|причин|вызва|привел|привёл|из-за|результат|разруш|предотврат|увелич|миллион|тысяч|процент|год|лет)/iu,
 zh:/[不未无無非因致使增减減年百千万萬亿億]|没有|相反|然而|破坏|破壞/u,
 ja:/ない|なかった|ません|しかし|反対|ため|原因|によ[りるっ]|結果|破壊|防[いぐ]|[増減年百千万億]/u,
 ko:/않|없|아니|그러나|반대|때문|인해|원인|결과|파괴|막[았는]|증가|감소|퍼센트|[년백천만억]/u
};
export function briefRisk(lang:Locale,line:string,source:string){
 const claim=line.normalize("NFKC");
 if(signals[lang].test(claim))return "review";
 // Several dates in an excerpt can describe different events.
 if(new Set(source.match(/(?<!\d)(?:1[5-9]|20)\d{2}(?!\d)/gu)).size>1)return "review";
 // The English publisher record may explicitly limit what can be inferred.
 if(/\b(?:not|never|no evidence|simulated|illustration|artist['’]?s? (?:impression|concept)|hypothetical|unconfirmed|estimated)\b/iu.test(source))return "review";
 // A single, unambiguous copied year or percentage still receives the
 // local semantic check. Keep other units and competing values independent.
 if(/[\p{N}%‰]|\b(?:km|kg|mm|mph)\b/iu.test(claim)){
  const number=claim.match(/\d+/gu);
  const values=(text:string)=>text.match(/(?<![\d.,])(?:(?:1[5-9]|20)\d{2}(?!\d)|\d+\s*%)/gu)?.map(v=>v.replace(/\s/g,""))??[];
  const copied=values(claim);
  const sameKind=new Set(values(source.normalize("NFKC")).filter(v=>v.endsWith("%")===copied[0]?.endsWith("%")));
  if(number?.length!==1||copied.length!==1||sameKind.size!==1||!sameKind.has(copied[0]!))return "review";
 }
 return "local";
}
