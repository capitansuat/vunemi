// Only a complete instruction can authorize this path. No paths or commands from cells.
export function tableJob(goal: string) {
  // Only admit a bounded review of ranges. Preserve the original path and column spelling.
  const review = /\s+(?:(?:sonucu|sonuçları)\s+)?(alt ajanla|alt ajan kullanarak|ana modelle|tek modelle|otomatik olarak)\s+(?:değerlendir|incele|analiz et)[.,]\s+(?:en büyük|en yüksek)\s+farkı\s+(?:paylaşan|olan)\s+grupları\s+(?:belirt|listele)[,.]\s+eşitlikte\s+(?:minimumu|en düşük değeri)\s+(?:düşük|daha düşük)\s+olana\s+öncelik ver ve (?:nedenini açıkla|gerekçelendir)\.?$/iu.exec(goal.trim());
  const mixed = !!review;
  const strategy = !review ? "local" : /^alt /iu.test(review[1]!) ? "worker"
    : /^otomatik/iu.test(review[1]!) ? "auto" : "main";
  if(review) goal=goal.trim().slice(0,review.index);
  const sources=/\s+Uç değerlerin kaynak dosyalarını da belirt\.$/u;
  const cite=sources.test(goal.trim());
  if(cite)goal=goal.trim().replace(sources,"");
  goal=normalizeTablePlan(goal);
  const m = /^"([^"\r\n]+)" (?:klasöründeki|dizinindeki) ([1-9]\d{0,4}) (CSV|XLSX|Excel|PDF|Word|DOCX|karma) dosyasını (?:analiz et|incele|tara|karşılaştır)[.,] (?:Sadece|sadece|Yalnızca|yalnızca|Yalnız|yalnız) (\w+) *= *([\w-]+) (?:olan )?satırları(?:nı)? (\w+)(?: alanına| sütununa)? göre grupla[.,] (\w+) için (minimum ve maksimum değerleri farklı olan grupları|en küçük ve en büyük değerleri farklı olan grupları|min ve maks değerleri farklı grupları|toplamları|grup toplamlarını) (?:artan grup sırasıyla|grup adına göre artan sırada) "([^"\r\n]+)" dosyasına (?:kaydet|yaz) ve (?:geri okuyup )?doğrula\.?$/u.exec(goal.trim().replace(/"[^"\r\n]*"|\s+/gu,x=>x.startsWith('"')?x:" "));
  if (!m) return null;
  const [,dir,n,ext,filter,match,key,value,mode,out] = m;
  if (!dir || !n || !ext || !filter || !match || !key || !value || !mode || !out) return null;
  const safe = (p:string) => /^\/(?:[\p{L}\d_-][\p{L}\d_. -]*\/)*[\p{L}\d_-][\p{L}\d_. -]*$/u.test(p);
  if (!safe(dir) || !safe(out) || !out.endsWith(".csv") || out.toLowerCase().startsWith(dir.toLowerCase()+"/")
      || new Set([filter,key,value]).size!==3 || +n>10000) return null;
  if((mixed || cite) && mode.includes("toplam"))return null;
  return {mixed,strategy,dir,count:+n,ext:ext==="Word"?"docx":ext==="Excel"?"xlsx":ext.toLowerCase(),...(cite && {cite:true}),filter,match,key,value,sum:mode.includes("toplam"),out};
}

// Compose a bounded plan from independent clauses. Consume every clause once.
// Paths, column names and requested effects always come from the instruction.
function normalizeTablePlan(goal:string) {
  const source=/^("[^"\r\n]+" (?:klasöründeki|dizinindeki) [1-9]\d{0,4} (?:CSV|XLSX|Excel|PDF|Word|DOCX|karma) dosyasını (?:incele|tara|analiz et|karşılaştır))\.\s+(.+)$/su.exec(goal.trim());
  if(!source)return goal;
  const clauses=source[2]!.trim().replace(/\.$/,"").split(/\.\s+(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  if(clauses.length!==4)return goal;
  let filter="",group="",value="",out="";
  for(const clause of clauses){
    const where=/^(?:Sadece|Yalnızca|sadece|yalnızca) (\w+\s*=\s*[\w-]+) (?:olan )?satırları (?:al|seç|kullan)$/.exec(clause);
    const by=/^(\w+) (?:alanına |sütununa )?göre grupla$/.exec(clause);
    const aggregate=/^(\w+) (?:için )?(toplamlarını hesapla|aralığı sıfır olmayan grupları bul|minimum ve maksimum değerleri farklı olan grupları bul)$/.exec(clause);
    const save=/^(?:Sonucu |sonucu )?(?:artan grup sırasıyla|grup adına göre artan sırada) ("[^"\r\n]+") dosyasına (?:yaz|kaydet) ve (?:geri okuyup )?doğrula$/.exec(clause);
    if(where && !filter)filter=where[1]!;
    else if(by && !group)group=by[1]!;
    else if(aggregate && !value)value=aggregate[1]+" için "+(aggregate[2]!.startsWith("toplam")?"toplamları":"minimum ve maksimum değerleri farklı olan grupları");
    else if(save && !out && clause===clauses.at(-1))out=save[1]!;
    else return goal;
  }
  if(!filter || !group || !value || !out)return goal;
  return source[1]+". Sadece "+filter+" satırlarını "+group+" alanına göre grupla. "+value+" artan grup sırasıyla "+out+" dosyasına yaz ve doğrula.";
}

export function tableWidth(ext:string, cores:number, freeBytes:number, pressure:number|null=null) {
  const fastDocuments = (ext === "pdf" || ext === "karma") &&
    pressure === 1 && cores >= 8 && freeBytes >= 8 * 1024 ** 3;
  const widePdf = fastDocuments && ext === "pdf" && cores >= 10 && freeBytes >= 12 * 1024 ** 3;
  const cap = ext === "csv" ? 7 : widePdf ? 4 : fastDocuments ? 3 : 2;
  if (pressure===4 || freeBytes < 512 * 1024 ** 2) return 1;
  return Math.max(1, Math.min(cap, Math.floor(cores) - 1, pressure===2 || freeBytes < 1024 ** 3 ? 3 : cap));
}

type Job = NonNullable<ReturnType<typeof tableJob>>;
export function tablePaths(job:Job, listing:string) {
  const [header,...entries]=listing.split("\n");
  if (!header?.endsWith(" (newest first):")) throw Error("Incomplete directory listing");
  const paths = entries.map(line=>{
    const file=/^([\p{L}\d_-][\p{L}\d_. -]*)\t[^\t]+\t\d{4}-\d\d-\d\d$/u.exec(line)?.[1];
    if (!file) throw Error("Unsupported directory entry");
    return file;
  }).filter(file=>job.ext==="karma"?/\.(?:csv|xlsx|docx|pdf|txt)$/i.test(file):file.toLowerCase().endsWith("."+job.ext));
  if (paths.length!==job.count || new Set(paths).size!==paths.length) throw Error("Unexpected file count");
  return paths.sort().map(file=>job.dir+"/"+file);
}

// Quoted fields may include commas and escaped quotes. Embedded line breaks
// are outside this bounded reader and fail closed.
function fields(line:string) {
  const values:string[]=[];
  const token=/(?:"((?:""|[^"\r\n])*)"|([^",\r\n]*))(,|$)/y;
  for (;;) {
    const m=token.exec(line);
    if (!m || values.length>=64) throw Error("Unsupported CSV row");
    values.push(m[1]===undefined ? m[2]! : m[1].replace(/""/g,'"'));
    if (!m[3]) return values;
  }
}

// Six fixed decimal places keep both addition and comparisons exact.
function decimal(input:string) {
  const m=/^(-?)(\d{1,18})(?:\.(\d{1,6}))?$/.exec(input);
  if(!m) throw Error("Invalid or oversized table");
  return BigInt(m[1]!+m[2]!+(m[3]??"").padEnd(6,"0"));
}
function display(v:bigint) {
  const digits=(v<0n?-v:v).toString().padStart(7,"0");
  return (v<0n?"-":"")+digits.slice(0,-6)+("."+digits.slice(-6)).replace(/\.?0+$/,"");
}

function rows(text:string, excel:boolean) {
  const lines=text.replace(/^\uFEFF/,"").replace(/\r?\n$/,"").split(/\r?\n/);
  if (!excel) return lines.map(fields);
  // A flat sheet with contiguous cells, no formulas, gaps or extra sheets.
  if (!/^Sheet: [\w -]+$/.test(lines.shift()??"")) throw Error("Unsupported sheet");
  const grid:string[][]=[];
  for (const line of lines) {
    const cell=/^([A-Z])([1-9]\d*): (.*)$/.exec(line);
    if (!cell || cell[3]!.startsWith("formula=")) throw Error("Unsupported cell");
    if (Number(cell[2])===grid.length+1) grid.push([]);
    const row=grid.at(-1);
    if (!row || Number(cell[2])!==grid.length || cell[1]!.charCodeAt(0)!==65+row.length) throw Error("Non-contiguous sheet");
    row.push(cell[3]!);
  }
  return grid;
}

export function summarizeTables(job:Job, texts:string[]) {
  const accumulator=tableAccumulator(job);
  for(const text of texts) accumulator.add(text);
  return accumulator.finish();
}

export function tableAccumulator(job:Job) {
  let files=0;
  const groups=new Map<string,{min:bigint;max:bigint;total:bigint}>();
  const selected:[string,bigint][]=[];
  const origins=new Map<string,{low:string;high:string}>();
  let scanned=0;
  function add(text:string,path?:string) {
    if(++files>job.count) throw Error("Unexpected source");
    const excel=job.ext==="xlsx" || (job.ext==="karma" && /\.xlsx$/i.test(path??""));
    const document=job.ext==="docx" || job.ext==="pdf" || job.ext==="karma" && /\.(?:docx|pdf|txt)$/i.test(path??"");
    const [header,...data]=rows(document?text.trim().split(/\r?\n/).filter(line=>line.trim()).join("\n"):text,excel);
    if (!header || header.length<3 || header.some(k=>!k.trim()) || new Set(header).size!==header.length || ![job.key,job.filter,job.value].every(k=>header.includes(k))) throw Error("Unexpected columns");
    const k=header.indexOf(job.key), f=header.indexOf(job.filter), vIndex=header.indexOf(job.value);
    for (const row of data) {
      const key=row[k]!, status=row[f]!, number=row[vIndex]!;
      if (++scanned>1300000 || row.length!==header.length || !key || !status || !/^[A-Za-z0-9_][\w.-]{0,79}$/.test(key)
          || !/^[\w-]+$/.test(status)) throw Error("Invalid or oversized table");
      const v=decimal(number);
      if (status!==job.match) continue;
      selected.push([key,v]);
      const g=groups.get(key)??{min:v,max:v,total:0n};
      if(job.cite){
        const file=path?.split("/").at(-1);
        if(!file)throw Error("Missing source name");
        const origin=origins.get(key)??{low:file,high:file};
        if(v<g.min || (v===g.min && file<origin.low))origin.low=file;
        if(v>g.max || (v===g.max && file<origin.high))origin.high=file;
        origins.set(key,origin);
      }
      if (v<g.min) g.min=v;
      if (v>g.max) g.max=v;
      g.total+=v;
      groups.set(key,g);
    }
  }
  function finish() {
    if(files!==job.count) throw Error("Missing source");
    const header=job.sum ? job.key+",sum_"+job.value : job.key+",min_"+job.value+",max_"+job.value;
    const lines=[header];
    for (const key of [...groups.keys()].sort()) {
      const {min,max,total}=groups.get(key)!;
      if (job.sum) lines.push([key,display(total)].join(","));
      else if (min!==max) lines.push([key,display(min),display(max)].join(","));
    }
    const content=lines.join("\n")+"\n";
    if (content.length>64000) throw Error("Output too large for readback");
    function priority(){
      const candidates=[...groups.entries()].filter(([,g])=>g.max>g.min);
      const largest=candidates.reduce((n,[,g])=>g.max-g.min>n?g.max-g.min:n,0n);
      const tied=candidates.filter(([,g])=>g.max-g.min===largest)
        .sort(([a,x],[b,y])=>x.min<y.min?-1:x.min>y.min?1:a<b?-1:a>b?1:0);
      return {ids:tied.map(([key])=>key),spread:display(largest)};
    }
    // Row numbers keep compound IDs out of model arithmetic. Map them back
    // only after strict syntax and bounds checks. reviewSummary still verifies
    // the exact spread and the complete ordered list against the source data.
    function rangeInput() {
      const rows=[...groups.entries()].filter(([,g])=>g.max>g.min)
        .sort(([a,x],[b,y])=>x.min<y.min?-1:x.min>y.min?1:a<b?-1:a>b?1:0);
      const data=rows.map(([,g],i)=>[i+1,display(g.max-g.min)]);
      const decode=(raw:string)=>{
        try {
          const value=JSON.parse(raw);
          if(typeof value?.spread!=="string" || !/^\d+(?:\.\d+)?$/.test(value.spread) ||
             !Array.isArray(value.rows) || !value.rows.length || value.rows.length>rows.length ||
             !value.rows.every((n:unknown)=>typeof n==="number" && Number.isInteger(n) && n>0 && n<=rows.length))return "";
          return [value.spread,...value.rows.map((n:number)=>rows[n-1]![0])].join("|");
        } catch { return ""; }
      };
      return {data,decode};
    }
    function assessWorker(notes:string){
      const {ids,spread}=priority();
      const numbers=notes.match(/\d+(?:\.\d+)?/g)??[];
      const labels=notes.match(/[a-zA-Z0-9_][\w.-]*/g)?.map(k=>k.replace(/\.$/,""))??[];
      return {mentioned:ids.filter(id=>labels.includes(id)).length,expected:ids.length,
        hasSpread:numbers.some(n=>n===spread)};
    }
    const citations=job.cite ? [...groups.keys()].sort().filter(k=>groups.get(k)!.min!==groups.get(k)!.max).map(k=>{
      const origin=origins.get(k)!;
      return k+" — min "+origin.low+", max "+origin.high;
    }).join("\n") : "";
    // Do not admit prose that happens to mention a subset of the right numbers.
    // The model proposes an ordered list. The report uses verified values only.
    function reviewSummary(answer:string){
      const {ids,spread}=priority();
      if(!ids.length)return "";
      const parts=answer.trim().split("|").map(v=>v.trim());
      const accepted=parts.length===ids.length+1 && parts[0]===spread &&
        ids.every((id,i)=>parts[i+1]===id);
      const minima=ids.map(id=>id+" ("+display(groups.get(id)!.min)+")").join(", ");
      return (accepted?"":"Model değerlendirmesi doğrulanamadı. ")+
        "Hesaplanan en büyük fark "+spread+". Minimuma göre sıralı gruplar "+minima+
        ". En düşük minimum nedeniyle ilk sırada "+ids[0]+" var.";
    }
    function validCandidate(notes:string){
      const {ids,spread}=priority();
      const tokens=notes.trim().split(/[\s,|;]+/);
      const index=tokens.indexOf(spread);
      if(index<0 || tokens.length!==ids.length+1)return false;
      tokens.splice(index,1);
      return ids.every(id=>tokens.includes(id));
    }
    return {content,citations,priority,rangeInput,assessWorker,reviewSummary,validCandidate,scanned,matched:selected.length,count:lines.length-1,verify(saved:string) {
      // Recompute from individual observations using sorted runs, independent of the accumulator.
      selected.sort(([a,x],[b,y])=>a<b?-1:a>b?1:x<y?-1:x>y?1:0);
      const expected=[header];
      for (let i=0;i<selected.length;) {
        const [key,first]=selected[i]!;
        let total=0n;
        while(i<selected.length && selected[i]![0]===key) total+=selected[i++]![1];
        const last=selected[i-1]![1];
        if(job.sum) expected.push([key,display(total)].join(","));
        else if(first!==last) expected.push([key,display(first),display(last)].join(","));
      }
      if(saved!==expected.join("\n")+"\n") throw Error("Saved data differs from source calculation");
    }};
  }
  return {add,finish};
}

// Shared strict readers for the read-only analysis interpreter.
export { rows as readGrid, decimal as fixedDecimal, display as formatDecimal };
