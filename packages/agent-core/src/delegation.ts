/** Session-local measurements. No prompts, source text or answers are retained. */
export class DelegationHistory {
  // Independent of ordinary delegation latency. After two bad range
  // reviews skip the next automatic attempt, then allow a fresh sample.
  private readonly misses=new Map<string,number>();
  rangeResult(parent:string,worker:string,ok:boolean){
    const key=JSON.stringify([parent,worker]);
    if(ok)this.misses.delete(key);
    else this.misses.set(key,Math.min(2,(this.misses.get(key)??0)+1));
    if(this.misses.size>16)this.misses.delete(this.misses.keys().next().value!);
  }
  // Rank only already authorised automatic candidates. Explicit requests
  // retain the configured worker. A successful review clears its penalty.
  rangePenalty(parent:string,worker:string){
    return this.misses.get(JSON.stringify([parent,worker]))??0;
  }
  allowRange(parent:string,worker:string){
    const key=JSON.stringify([parent,worker]);
    if((this.misses.get(key)??0)<2)return true;
    this.misses.delete(key);
    return false;
  }

  private readonly pairs = new Map<string, {ms:number; review:boolean}[]>();

  record(parent:string, child:string, ms:number, review:boolean) {
    if (!Number.isFinite(ms) || ms < 0) return;
    const key = JSON.stringify([parent, child]);
    const samples = this.pairs.get(key) ?? [];
    samples.push({ms, review});
    if (samples.length > 8) samples.shift();
    this.pairs.delete(key);
    this.pairs.set(key, samples);
    if (this.pairs.size > 16) this.pairs.delete(this.pairs.keys().next().value!);
  }

  allowOverlap(parent:string, child:string) {
    const {count,meanMs,reviews}=this.stats(parent,child);
    return count<3 || (meanMs<10_000 && reviews*2<count);
  }

  stats(parent:string, child:string) {
    const samples = this.pairs.get(JSON.stringify([parent, child])) ?? [];
    const count = samples.length;
    const meanMs = count ? samples.reduce((sum,s)=>sum+s.ms,0)/count : 0;
    return {count, meanMs, reviews:samples.filter(s=>s.review).length};
  }
}

export function worthDelegating(goal:string, reads:number, chars:number,
  stats:ReturnType<DelegationHistory["stats"]>, loadMs=0):boolean {
  if (/\b(?:delegate|subagents?)\b|alt ajan/iu.test(goal)) return true;
  const complex = /\b(?:analy[sz]e|compare|review|verify|cross-check|synthesi[sz]e)\b|analiz|karşılaştır|doğrula|sentez/iu.test(goal);
  // A second server adds no independent work for a single lookup.
  const lookup=/\b(?:only|just) (?:the )?(?:first|last|latest|single)\b|sadece (?:ilk|son|tek)\b/iu.test(goal);
  if (lookup && !/\b(?:compare|cross-check|audit)\b|karşılaştır/iu.test(goal)) return false;
  // Limit speculative analysis when a pair is consistently expensive.
  if (!complex && stats.count>=2 && stats.meanMs>=4000 && chars<4800) return false;
  // Do not pay a measured cold start for small, optional analyses.
  if (loadMs>=4000 && reads<12 && chars<4800) return false;
  // A measured launch longer than the recent analysis is only worth
  // offering for substantial inputs. Explicit requests above still win.
  if (stats.count>=2 && loadMs>stats.meanMs && loadMs>=1500 && reads<8 && chars<3200) return false;
  const costly = stats.count >= 3 && (stats.meanMs >= 10_000 || stats.reviews * 2 >= stats.count);
  // Costly pairs can still collect fresh samples on substantial jobs.
  if (costly) return reads >= 14 || chars >= 6000;
  return complex || reads >= 12 || chars >= 2400;
}

type Source = {id:string; text:string};

/** Check explicit associations in structured evidence. Unparsed prose stays unscored. */
export function conflictingClaims(sources:Source[], answer:string):string[] {
  const review = new Set<string>();
  const measures = new Map<string,{id:string; value:number; unit:string}>();
  const batches = new Map<number,{id:string; flag:string|null}>();
  for (const {id,text} of sources) {
    try {
      const data = JSON.parse(text.replace(/\n\[Vunemi successful call receipt: .*\]$/u,""));
      if (Number.isSafeInteger(data?.batch) && (data.flag===null || typeof data.flag==="string"))
        batches.set(data.batch,{id,flag:data.flag});
      if (typeof data?.id !== "string" || !/^[\w-]{1,64}$/.test(data.id)) continue;
      if (typeof data.value!=="number" || !Number.isFinite(data.value) || typeof data.unit!=="string") continue;
      measures.set(data.id,{id,value:data.value,unit:data.unit});
      for (const line of answer.split(/\r?\n/)) {
        const claim = /^\s*(?:[-*] )?([\w-]+)\s*[:=]\s*(-?\d+(?:\.\d+)?)\s*([a-zA-Z%]+)\s*\.?\s*$/.exec(line);
        if (claim && claim[1]===data.id &&
            (Number(claim[2])!==data.value || claim[3]!==data.unit)) review.add(id);
      }
    } catch { /* truncated or unstructured evidence */ }
  }
  for (const line of answer.split(/\r?\n/)) {
    const relation = /^\s*(?:[-*] )?([\w-]+)\s*(>|<|=|is greater than|is less than)\s*([\w-]+)\s*\.?\s*$/.exec(line);
    if (!relation) continue;
    const left = measures.get(relation[1]!);
    const right = measures.get(relation[3]!);
    if (!left || !right) continue;
    const op = relation[2];
    const holds = op==="=" ? left.value===right.value :
      op===">" || op==="is greater than" ? left.value>right.value : left.value<right.value;
    if (!holds || left.unit!==right.unit) {
      review.add(left.id);
      review.add(right.id);
    }
  }
  if (batches.size) {
    for (const match of answer.matchAll(/\b(?:batch|parti)\s*#?(\d+)\s*(?::|has|=|-)?\s*(?:flag\s*[:=]?\s*)?(null|[A-Z][A-Z0-9]{1,19}-\d{2,12})\b/giu)) {
      const batch = batches.get(Number(match[1]));
      if (!batch) return sources.map(s=>s.id);
      if ((match[2]!.toLowerCase()==="null" ? null : match[2])!==batch.flag) review.add(batch.id);
    }
  }
  return [...review];
}
