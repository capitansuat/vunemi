// Anonymous documents only. Do not follow redirects, load subresources, run
// scripts or use a browser profile. The existing browser owns dynamic pages.
import {lookup} from "node:dns/promises";
import {request} from "node:https";
import {isIP} from "node:net";
import {Parser} from "htmlparser2";
import {checkNavigation,isPrivateAddress} from "./url-policy.js";

const maxBytes=2*1024*1024;
export function publicURL(raw:string) {
  try {
    const u=new URL(raw);
    if (raw.length>1500 || u.href!==raw || u.protocol!=="https:" || !u.hostname.includes(".") ||
        u.port || u.search || u.hash || u.username || u.password || /[?#]/.test(raw) ||
        isIP(u.hostname) || checkNavigation(raw)) return;
    return u;
  } catch { return; }
}

export function publicText(html:string) {
  if (!html || html.length>maxBytes || html.includes("\uFFFD")) return;
  const blocks:string[]=[],main:string[]=[];
  let line="",depth=0,hidden=0,article=0,failed=false;
  const boundary=/^(?:article|main|h[1-6]|p|li|tr|div|blockquote|section|br|dd|dt|pre)$/;
  const flush=()=>{
    const t=line.replace(/\s+/gu," ").trim();
    if (t) { blocks.push(t); if (article) main.push(t); }
    line="";
  };
  const parser=new Parser({
    onopentag(tag,attrs){
      if (++depth>150 || blocks.length>5000) failed=true;
      if (hidden || failed) return;
      if (/^(?:script|style|svg|noscript|nav|footer|aside|template|form|iframe|head|canvas|dialog|object|button)$/.test(tag) ||
          attrs.hidden!==undefined || attrs["aria-hidden"]==="true" || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(attrs.style??"")) {
        hidden=depth; return;
      }
      if (boundary.test(tag)) flush();
      if (!article && (tag==="article" || tag==="main" || attrs.role==="main")) article=depth;
      if (tag==="td" || tag==="th") line+=" ";
    },
    ontext(text){ if (!hidden && !failed) line+=text; },
    onclosetag(tag){
      if (!hidden && (boundary.test(tag) || depth===article)) flush();
      if (depth===article) article=0;
      if (depth===hidden) hidden=0;
      depth--;
    },
  });
  parser.end(html);
  flush();
  const content=(main.join("\n").length>=220?main:blocks).join("\n");
  if (failed || content.length<180 || /(?:enable javascript to continue|checking your browser|verify you are human|just a moment\.\.\.|access denied)/i.test(content.slice(0,700))) return;
  return content.slice(0,60000);
}

export async function anonymousRead(raw:string,signal:AbortSignal) {
  signal.throwIfAborted();
  const url=publicURL(raw);
  if (!url) return;
  return fetchDocument(url,signal,false);
}

// Keep authenticated, redirected, and arbitrary API requests out of this path.
export async function researchJSON(url:URL,signal:AbortSignal):Promise<unknown>{
  if(url.protocol!=="https:"||url.port||url.username||url.password||url.hash||url.href.length>1900||
    !(/^(?:tr|en|de|fr|it|es|pt|ru|zh|ja|ko)\.wikipedia\.org$/.test(url.hostname) &&
      /^\/(?:w\/rest\.php\/v1\/(?:search\/page|page\/[^/]+\/links\/language)|api\/rest_v1\/page\/summary\/[^/]+)$/.test(url.pathname) ||
      url.hostname==="images-api.nasa.gov"&&url.pathname==="/search" ||
      url.hostname==="www.ebi.ac.uk"&&url.pathname==="/europepmc/webservices/rest/search"))return;
  const raw=await fetchDocument(new URL(url.href),signal,true);
  if(raw)try{return JSON.parse(raw);}catch{return;}
}

async function fetchDocument(url:URL,signal:AbortSignal,json:boolean){
  signal.throwIfAborted();
  const bounded=AbortSignal.any([signal,AbortSignal.timeout(12000)]);
  try {
    // Pin the validated address while retaining TLS verification for the original host.
    const dns=lookup(url.hostname,{all:true});
    const addresses=await new Promise<Awaited<typeof dns>>((resolve,reject)=>{
      const abort=()=>reject(bounded.reason);
      bounded.addEventListener("abort",abort,{once:true});
      dns.then(resolve,reject).finally(()=>bounded.removeEventListener("abort",abort));
      if(bounded.aborted)abort();
    });
    if (!addresses.length || addresses.some(({address})=>isPrivateAddress(address))) return;
    const ip=addresses.find(a=>a.family===4) ?? addresses[0]!;
    bounded.throwIfAborted();
    return await new Promise<string|undefined>((resolve,reject)=>{
      const req=request(url,{agent:false,signal:bounded,family:ip.family,
        lookup:(_host,_options,cb)=>cb(null,ip.address,ip.family),
        headers:{accept:json?"application/json":"text/html,text/plain","accept-encoding":"identity","user-agent":json?"Vunemi/1.0 (https://vunemi.com; public research)":"Vunemi/1.0 (public research)"}},res=>{
        const type=res.headers["content-type"]??"";
        const stop=()=>{res.destroy();resolve(undefined);};
        res.on("error",reject);
        if(json&&res.statusCode===429){
          const seconds=Number(res.headers["retry-after"]);
          reject(Object.assign(new Error("Research provider rate limit"),{retryAfter:Number.isFinite(seconds)?Math.max(1,seconds):60}));
          res.destroy();
          return;
        }
        if (res.statusCode!==200 || !(json?/^application\/(?:[\w.+-]+\+)?json(?:;|$)/i:/^text\/(?:html|plain)(?:;|$)/i).test(type) ||
            /charset=/i.test(type) && !/charset=["']?utf-?8\b/i.test(type) ||
            res.headers["content-disposition"] || Number(res.headers["content-length"])>maxBytes ||
            (res.headers["content-encoding"]??"identity")!=="identity") return stop();
        let size=0;
        const chunks:Buffer[]=[];
        res.on("data",(chunk:Buffer)=>{
          size+=chunk.length;
          if (size>maxBytes) return stop();
          chunks.push(chunk);
        });
        res.on("end",()=>{
          if (!res.complete || size>maxBytes) return resolve(undefined);
          const text=Buffer.concat(chunks).toString("utf8");
          if(json)return resolve(text.includes("\uFFFD")?undefined:text);
          try { resolve(/^text\/plain/i.test(type) ? (text.length>=180&&!text.includes("\uFFFD")?text.slice(0,60000):undefined) : publicText(text)); }
          catch {resolve(undefined);}
        });
      });
      req.on("error",reject);
      req.end();
    });
  } catch (err){signal.throwIfAborted();if(err instanceof Error && "retryAfter" in err)throw err;return;}
}
