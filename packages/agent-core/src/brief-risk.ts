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

// A numeric match alone cannot justify changing a measurement's dimension.
// Compare only explicit units, within the corresponding source.
const units = [
 /^(?:km|kilomet(?:er|re)s?|kilómetro[s]?|quilômetros?|chilometri|kilomètres?|км|公里|千米|キロメートル|킬로미터)/iu,
 /^(?:kg|kilograms?|kilogrammes?|кг|公斤|千克|キログラム|킬로그램)/iu,
 /^(?:mi(?:les?)?|millas?|milhas?|miglia|миль|英里|マイル|마일)/iu,
 /^(?:mm|millimet(?:er|re)s?|мм|毫米|ミリメートル|밀리미터)/iu,
 /^(?:m|met(?:er|re)s?|metros?|mètres?|метров|米|メートル|미터)/iu,
];
function measurements(text:string) {
 const found=new Set<string>();
 for(const m of text.normalize("NFKC").matchAll(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*[-‑]?\s*(\p{L}+)/gu)){
  const unit=m[2]!;
  const kind=units.findIndex(re=>{
    const hit=re.exec(unit)?.[0];
    return hit && (hit===unit || /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Hangul}]/u.test(unit.slice(hit.length)));
  });
  if(kind>=0)found.add(m[1]!.replace(",",".")+":"+kind);
 }
 return found;
}

// English example captions and their translations may use different country names.
// Reject an added country only if at least one other country is explicitly grounded.
const SEARCH_COUNTRY_CODES = "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW".split(" ");
const regions = new Map<Locale,[string,string][]>();
function addedRegion(lang:Locale,line:string,source:string) {
 let names=regions.get(lang);
 if(!names){
  const en=new Intl.DisplayNames(["en"],{type:"region"});
  const local=new Intl.DisplayNames([lang],{type:"region"});
  names=SEARCH_COUNTRY_CODES.map(code=>[en.of(code)!,local.of(code)!]);
  regions.set(lang,names);
 }
 const mentions=(text:string,name:string)=>{
  if(!text.includes(name))return false;
  if(/[\p{Script=Han}\p{Script=Hangul}\p{Script=Katakana}]/u.test(name))return name.length>=2;
  return name.length>=4 && new RegExp("(?<![\\p{L}])"+name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"(?![\\p{L}])","u").test(text);
 };
 let matched=false,added=false;
 for(const [original,translated] of names){
  if(!mentions(line,translated))continue;
  if(mentions(source,original))matched=true;
  else added=true;
 }
 return matched && added;
}

export function evidenceMismatch(line:string,source:string,exampleLanguage?:Locale) {
 if(exampleLanguage && addedRegion(exampleLanguage,line,source))return true;
 const allowed=measurements(source);
 for(const measure of measurements(line)) if(!allowed.has(measure))return true;
 // A caption may report a ranking separately from what the camera saw.
 if(exampleLanguage==="en" && /\b(?:image|photograph|observation|photo)\b/i.test(source) &&
    /\b(?:image|photograph|observation|photo|telescope|camera|explorer)\b[^.!?]{0,120}\b(?:shows?|reveals?|proves?|observed|identifies|confirms?|demonstrates?)\b[^.!?]{0,140}\b(?:most|least|largest|smallest|brightest|biggest|heaviest)\b/i.test(line) &&
    !/\b(?:shows?|reveals?|proves?|observed|identifies|confirms?|demonstrates?)\b[^.!?]{0,140}\b(?:most|least|largest|smallest|brightest|biggest|heaviest)\b/i.test(source))return true;
 if(exampleLanguage==="es" && /\bcomputer[- ]simulated\b/i.test(source) && !/\b(?:simulad\w*|simulaci[oó]n|recreaci[oó]n)\b/iu.test(line))return true;
 // An illustration is not evidence that an observation or study took place.
 if(/\bartist['’]?s? (?:impression|concept|illustration)\b/i.test(source) &&
   !/\b(?:observed|studied|photographed|measured)\b/i.test(source) &&
   /\b(?:observed|studied|photographed|measured|beobachtete|observé|observó|osservato|observou|estudou|observaç(?:ão|ões)|medição|mesuré|photographié)(?!\p{L})|gözlem(?:le|ler yap)|исследовал|наблюдал|拍摄了|观测了|観測した|撮影した|관측했|촬영했/iu.test(line))return true;
 if(/\bbefore .{1,75} could\b/i.test(source) &&
   /(?:was (?:drained|emptied)|foi (?:drenad[oa]|esvaziad[oa])|fue vaciad[oa]|a été vidé|wurde entleert|tamamen boşaldı|опустошено|排空了|完全に排水|완전히 배수)/iu.test(line))return true;
 if(/\b(?:before .{1,75} could|might have|could have)\b/i.test(source) &&
   /\b(?:saved|rescued|completely|entirely|fully|totalmente|completamente|entièrement|vollständig)\b|спасти|полностью|tamamen|完全|완전히/iu.test(line) &&
   !/\b(?:saved|rescued|completely|entirely|fully)\b/i.test(source))return true;
 if(/\b(?:images?|photos?)\b.{0,110}\b(?:stretch|area|cover)\b/i.test(source) &&
   /\b(?:completely|entirely|totalmente|completamente|entièrement|vollständig|interamente)\b|полностью|tamamen|完全|완전히/iu.test(line) &&
   !/\b(?:completely|entirely|fully)\b/i.test(source))return true;
 // A measured image span must not become an implied damage footprint.
 if(exampleLanguage==="de" && /\bimages?\b.{0,110}\b(?:stretch|area|cover)\b/i.test(source) &&
    /\d+\s*(?:km|kilometer)/i.test(line) && /vegetation|schäden|zerstör|verwüst/iu.test(line))return true;
 // Do not attach a later image to earlier measurements through "as captured".
 if(new Set(source.match(/\b(?:19|20)\d\d\b/g)).size>1 &&
    /\b(?:19|20)\d\d\b[^.!?]{1,150}\bas (?:captured|recorded|photographed)\b[^.!?]{1,100}\b(?:19|20)\d\d\b/i.test(line))return true;
 return false;
}
