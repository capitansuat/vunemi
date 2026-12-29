import type {Locale} from "@vunemi/i18n";
import {stockList} from "./structured-check.js";

// A bounded, data-only query language. Column names and values are never
// evaluated as code. Every clause must be understood before skipping inference.
const keywords = {
  en:["Sum","Minimum","Maximum","Count","List","Filter","Ascending","Descending"],
  tr:["Topla","En küçük","En büyük","Say","Listele","Filtre","Artan","Azalan"],
  de:["Summe","Minimum","Maximum","Anzahl","Liste","Filter","Aufsteigend","Absteigend"],
  fr:["Somme","Minimum","Maximum","Nombre","Liste","Filtre","Croissant","Décroissant"],
  es:["Suma","Mínimo","Máximo","Cuenta","Lista","Filtro","Ascendente","Descendente"],
  it:["Somma","Minimo","Massimo","Conteggio","Lista","Filtro","Crescente","Decrescente"],
  pt:["Soma","Mínimo","Máximo","Contagem","Lista","Filtro","Crescente","Decrescente"],
  ru:["Сумма","Минимум","Максимум","Количество","Список","Фильтр","По возрастанию","По убыванию"],
  zh:["求和","最小值","最大值","计数","列表","筛选","升序","降序"],
  ja:["合計","最小値","最大値","件数","一覧","フィルター","昇順","降順"],
  ko:["합계","최솟값","최댓값","개수","목록","필터","오름차순","내림차순"],
} satisfies Record<Locale,string[]>;

const name=/^[\p{L}_][\p{L}\p{N}_-]{0,47}$/u;
const token=/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,63}$/u;
const scale=1000000n;
export function decimal(s:string) {
  const match=/^(-?)(0|[1-9]\d{0,17})(?:\.(\d{1,6}))?$/.exec(s);
  if (!match) return;
  return (match[1] ? -1n : 1n)*(BigInt(match[2]!)*scale+BigInt((match[3]??"").padEnd(6,"0")));
}
export function renderDecimal(n:bigint) {
  const abs=n<0n ? -n : n;
  return ((n<0n?"-":"")+String(abs/scale)+"."+String(abs%scale).padStart(6,"0")).replace(/0+$/,"").replace(/\.$/,"");
}

function query(line:string) {
  const parts=line.split(";").map(s=>s.trim());
  const format=/^(?:JSON|NUMBER)$/.test(parts.at(-1)!) ? parts.pop() : undefined;
  if (!parts.length || parts.length>3 || parts.some(s=>!s)) return;
  for (const words of Object.values(keywords)) {
    const clauses=parts.map(part=>{
      const i=part.search(/[:：]/);
      const key=part.slice(0,i).trim().toLowerCase();
      return {op:words.findIndex(w=>w.toLowerCase()===key),arg:part.slice(i+1).trim()};
    });
    const first=clauses[0]!;
    if (first.op<0 || first.op>4 || !name.test(first.arg)) continue;
    if (format && format!==(first.op===4 ? "JSON" : "NUMBER")) continue;
    const filter=clauses[1]?.op===5 ? clauses[1].arg : undefined;
    const order=clauses[filter===undefined ? 1 : 2];
    if (parts.length!==1+Number(filter!==undefined)+Number(!!order)) continue;
    if (order && (first.op!==4 || order.op<6 || !name.test(order.arg))) continue;
    const predicate=filter?.match(/^([\p{L}_][\p{L}\p{N}_-]{0,47})\s*(>=|<=|!=|=|<|>)\s*([^\s]+)$/u);
    if (filter!==undefined && (!predicate || !token.test(predicate[3]!))) continue;
    return {first,order,predicate};
  }
}

export function tableAnswer(goal:string):string|undefined {
  if (goal.length>16000) return;
  const [line,header,...data]=goal.trim().split(/\r?\n/);
  if (!header || !data.length || data.length>500 || line!.length>256) return;
  const plan=query(line!);
  if (!plan) return;
  const parsed=readTable(header,data);
  if (!parsed) return;
  const {columns,rows}=parsed;
  const {first,order,predicate}=plan;
  const value=columns.indexOf(first.arg);
  const key=order ? columns.indexOf(order.arg) : value;
  const field=predicate ? columns.indexOf(predicate[1]!) : value;
  if (Math.min(value,key,field)<0) return;
  let kept=rows;
  if (predicate) {
    const op=predicate[2]!, target=predicate[3]!;
    const n=decimal(target);
    if (n===undefined && op!=="=" && op!=="!=") return;
    if (n!==undefined && rows.some(row=>decimal(row[field]!)===undefined)) return;
    kept=rows.filter(row=>{
      const cell=row[field]!;
      if (n===undefined) return op==="=" ? cell===target : cell!==target;
      const x=decimal(cell)!;
      return op==="=" ? x===n : op==="!=" ? x!==n : op===">" ? x>n : op===">=" ? x>=n : op==="<" ? x<n : x<=n;
    });
  }
  if (first.op===3) return String(kept.length);
  if (first.op===4) {
    if (order) {
      if (kept.some(row=>decimal(row[key]!)===undefined)) return;
      kept.sort((a,b)=>{
        const x=decimal(a[key]!)!,y=decimal(b[key]!)!;
        return (x===y ? 0 : x<y ? -1 : 1)*(order.op===6 ? 1 : -1);
      });
    }
    return JSON.stringify(kept.map(row=>row[value]));
  }
  if (!kept.length && first.op!==0) return;
  if (rows.some(row=>decimal(row[value]!)===undefined)) return;
  const nums=kept.map(row=>decimal(row[value]!)!);
  const result=first.op===0 ? nums.reduce((a,b)=>a+b,0n)
    : nums.reduce((a,b)=>first.op===1 ? (a<b?a:b) : (a>b?a:b));
  return renderDecimal(result);
}

export function inlineAnswer(goal:string) {
  return stockList(goal) ?? tableAnswer(goal);
}

export function readTable(header:string,data:string[]) {
  const sep=[",","|","\t",";"].filter(s=>header.includes(s));
  if (sep.length>1) return;
  const split=(s:string)=>s.split(sep[0]??",").map(c=>c.trim());
  const columns=split(header);
  if (columns.length>32 || !columns.every(c=>name.test(c)) || new Set(columns).size!==columns.length) return;
  const rows=data.map(split);
  if (rows.some(row=>row.length!==columns.length || !row.every(c=>token.test(c)))) return;
  return {columns,rows};
}
