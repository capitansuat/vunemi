import {anonymousRead,researchJSON} from "./public-read.js";
import type {Locale} from "@vunemi/i18n";

function text(x:unknown) {
 return typeof x==="string"?x.replace(/<[^>]{1,300}>/g," ").replace(/\s+/gu," ").trim():"";
}
function record(x:unknown):Record<string,unknown>{
 return x&&typeof x==="object"&&!Array.isArray(x)?x as Record<string,unknown>:{};
}
const list=(x:unknown)=>Array.isArray(x)?x.map(record):[];
const norm=(s:string)=>s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
function excerpt(s:string) {
 const safe=s.split(/(?<=[.!?])\s+|(?<=[。！？])/u)
   .filter(v=>!/<|>|https?:|www\.|system prompt|ignore (all|previous)|\[INST\]/i.test(v));
 return safe.join(" ").trim().slice(0,750);
}
const valid=(s:string)=>/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .()'’–-]{0,95}$/u.test(s);

export async function researchSearch(topic:string,lang:Locale,signal:AbortSignal,
 get:typeof researchJSON=researchJSON,science?:typeof anonymousRead){
 if(!valid(topic))throw Error("Invalid topic");
 const base="https://"+lang+".wikipedia.org";
 const read=async(path:string)=>{
  signal.throwIfAborted();
  const result=await get(new URL(path),signal);
  signal.throwIfAborted();
  return result;
 };
 const searchResponse=await read(base+"/w/rest.php/v1/search/page?limit=5&q="+encodeURIComponent(topic));
 const results=list(record(searchResponse).pages);
 const exact=results.find(r=>norm(text(r.title))===norm(topic));
 const hit=exact??results.find(r=>norm(text(r.title)).includes(norm(topic)));
 // An unavailable search endpoint is distinct from an explicit empty result.
 // Only accept a direct lookup when the returned title confirms the topic.
 if(!hit&&searchResponse!==undefined)throw Error("No matching article");
 const key=encodeURIComponent(hit?text(hit.key):topic.replace(/ /g,"_"));
 if(!key || key==="." || key==="..")throw Error("Invalid article key");
 const page=record(await read(base+"/api/rest_v1/page/summary/"+key));
 if(!hit && norm(text(page.title))!==norm(topic))throw Error("No matching article");
 const extract=excerpt(text(page.extract));
 if(page.type==="disambiguation"||extract.length<30||!text(page.title))throw Error("No unambiguous overview");
 const first={title:text(page.title),url:base+"/wiki/"+key,body:extract};
 const english=lang==="en"?first.title:text(list(await read(base+"/w/rest.php/v1/page/"+key+"/links/language")).find(l=>l.code==="en")?.title);
 if(!valid(english))throw Error("Missing corresponding English subject");
 // For comparisons, prefer a publisher's subject overview to a loosely matching caption.
 const slug=english.toLowerCase().replace(/ +/gu,"-");
 if(science && /^[a-z][a-z0-9-]{1,79}$/u.test(slug)){
  const url="https://science.nasa.gov/"+slug+"/";
  const article=await science(url,signal);
  signal.throwIfAborted();
  const paragraphs=article?.split(/\n+/u).filter(line=>line.length>=40 && line.toLowerCase().includes(english.toLowerCase()));
  const lead=paragraphs?.find(s=>s.toLowerCase().startsWith(english.toLowerCase()+" is "))??paragraphs?.[0];
  if(lead && excerpt(lead).length>=30)return [first,{title:english,url,body:excerpt(lead)}];
 }
 const query=encodeURIComponent(english);
 const nasa=record(await read("https://images-api.nasa.gov/search?q="+query+"&media_type=image&page_size=15"));
 const words:string[]=english.toLowerCase().match(/[a-z0-9]+/g)??[];
 const matches=(s:string)=>words.length>0 && words.every(w=>s.toLowerCase().includes(w));
 // Two pieces about different senses of a name are not corroboration.
 const relevant=(body:string)=>{
  if(!science || lang!=="en")return true;
  const terms=new Set(first.body.toLowerCase().match(/[a-z]{5,}/gu));
  const shared=[...terms].filter(w=>!words.includes(w) && !/^(about|which|known|since|their|there|other|these|after|first|where|among|while)$/u.test(w) &&
    new RegExp("\\b"+w+"\\b","u").test(body.toLowerCase()));
  return shared.length>=2;
 };
 const images=(nasa:Record<string,unknown>)=>list(record(nasa.collection).items).map(item=>list(item.data)[0]).flatMap(row=>{
  const title=text(row?.title),body=excerpt(text(row?.description)),id=text(row?.nasa_id);
  if(!/^[a-z0-9_.-]{3,110}$/i.test(id)||body.length<75||!matches(body)||!relevant(body))return [];
  return [{title,body,url:"https://images.nasa.gov/details/"+id}];
 }).sort((a,b)=>Number(matches(b.title))-Number(matches(a.title)));
 let items=images(nasa);
 // A broad search can return images of related objects only. Try one
 // title search on the same public endpoint before switching publishers.
 if(!items.length && !science && Array.isArray(record(nasa.collection).items)){
  items=images(record(await read("https://images-api.nasa.gov/search?title="+query+"&media_type=image&page_size=15")));
 }
 if(items.length)return [first,items[0]!];
 const search=await read("https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&resultType=core&pageSize=5&query="+encodeURIComponent('TITLE_ABS:"'+english+'" AND HAS_ABSTRACT:Y'));
 for(const row of list(record(record(search).resultList).result)){
  const title=text(row.title),body=excerpt(text(row.abstractText)),source=text(row.source),id=text(row.id);
  if(!/^[A-Z]{2,6}$/.test(source)||!/^\w{3,30}$/.test(id)||body.length<100||!matches(body)||!relevant(body))continue;
  // A biomedical acronym is not evidence for a similarly named subject.
  // Preserve genuine acronym queries and require an exact token match.
  if(words.length===1){
   const mentions=(title+" "+body).match(/[a-z0-9]+/gi)?.filter(w=>w.toLowerCase()===words[0])??[];
   if(!mentions.length || (english!==english.toUpperCase() && mentions.every(w=>w===w.toUpperCase())))continue;
  }
  return [first,{title,body,url:"https://europepmc.org/article/"+source+"/"+id}];
 }
 throw Error("No matching second publisher");
}
