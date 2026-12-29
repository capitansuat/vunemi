// Only accept a complete, unambiguous table and an explicit compact output
// contract. Unknown clauses, truncation markers and mixed schemas fall through.
import type { Locale } from "@vunemi/i18n";

type Rule = [RegExp, RegExp, RegExp, RegExp];
const stock: Record<Locale,Rule> = {
  en: [/^list only in[- ]stock (?:items|products)/i,/descending (?:quantity|stock)/i,/(?:two|2) bullet(?: points|s)?/i,/code and quantity per line/i],
  tr: [/^sadece stokta bulunan ürünleri/i,/azalan miktar/i,/(?:iki|2) madde/i,/her satırda bir kod ve miktar/i],
  de: [/^liste nur verfügbare produkte/i,/absteigender menge/i,/zwei stichpunkten/i,/code und eine menge pro zeile/i],
  fr: [/^liste uniquement les articles en stock/i,/quantité décroissante/i,/deux puces/i,/code et une quantité par ligne/i],
  es: [/^enumera solo los artículos disponibles/i,/orden descendente de cantidad/i,/dos viñetas/i,/código y una cantidad por línea/i],
  it: [/^elenca solo gli articoli disponibili/i,/ordine decrescente di quantità/i,/due punti elenco/i,/codice e una quantità per riga/i],
  pt: [/^liste apenas os itens em estoque/i,/ordem decrescente de quantidade/i,/dois tópicos/i,/código e uma quantidade por linha/i],
  ru: [/^перечисли только товары в наличии/i,/убыванию количества/i,/двумя пунктами/i,/каждой строке укажи код и количество/i],
  zh: [/^仅列出有库存的商品/,/数量降序/,/两个项目符号/,/每行一个代码和数量/],
  ja: [/^在庫がある商品だけ/,/数量の多い順/,/2つの箇条書き/,/各行にコードと数量のみ/],
  ko: [/^재고가 있는 상품만/,/수량 내림차순/,/두 개의 글머리 기호/,/한 줄에 코드와 수량만/],
};
const totals: Record<Locale,Rule> = {
  en: [/^(?:sum|add) (?:the )?approved quantities/i,/both sources/i,/exclude pending/i,/only (?:the )?total and (?:both )?source ids/i],
  tr: [/^[İi]ki kaynaktaki/i,/onaylı miktarları topla/i,/bekleyenleri hariç/i,/yalnızca toplamı ve iki kaynak kimliğini/i],
  de: [/^addiere die genehmigten mengen/i,/beiden quellen/i,/ignoriere ausstehende/i,/nur die summe und beide quellen-ids/i],
  fr: [/^additionne les quantités approuvées/i,/deux sources/i,/exclue[sz]? les lignes en attente/i,/seulement le total et les deux identifiants/i],
  es: [/^suma las cantidades aprobadas/i,/ambas fuentes/i,/excluye las pendientes/i,/solo el total y los dos identificadores/i],
  it: [/^somma le quantità approvate/i,/entrambe le fonti/i,/escludi quelle in sospeso/i,/solo il totale e i due identificativi/i],
  pt: [/^some as quantidades aprovadas/i,/duas fontes/i,/exclua as pendentes/i,/apenas o total e os dois identificadores/i],
  ru: [/^сложи одобренные количества/i,/обоих источников/i,/исключи ожидающие/i,/только сумму и идентификаторы/i],
  zh: [/^将两个来源/,/已批准的数量相加/,/排除待审批/,/只输出总数和两个来源的编号/],
  ja: [/^両方の情報源/,/承認済み数量を合計/,/保留中を除外/,/合計と両方のソースIDだけ/],
  ko: [/^두 출처/,/승인된 수량을 합산/,/대기 중인 항목은 제외/,/합계와 두 출처 ID만/],
};

// After removing the semantic clauses, accept only connective words and
// presentation instructions. An extra filter must not be silently dropped.
const connectors: Record<Locale,RegExp> = {
  en:/^(?:in|as|one|across|items|give|return|please|from|the|and|using|no|other|text|with|show|output)$/i,
  tr:/^(?:sırasıyla|olacak|şekilde|yle|listele|başka|metin|ekleme|tut|yaz|göster|lütfen)$/i,
  de:/^(?:nach|in|auf|je|ein|kein|weiterer|text|aus|einträge|nenne|bitte)$/i,
  fr:/^(?:par|en|un|aucun|autre|texte|des|indique|sources)$/i,
  es:/^(?:en|con|un|sin|más|texto|de|indica|las|fuentes)$/i,
  it:/^(?:in|un|nessun|altro|testo|di|indica|delle|fonti)$/i,
  pt:/^(?:em|um|sem|outro|texto|das|informe|fontes)$/i,
  ru:/^(?:по|маркированного|списка|в|без|другого|текста|из|одобрения|укажи|обоих|источников)$/i,
  zh:/^(?:按|排列|用|不要添加其他文字|中|项)$/,
  ja:/^(?:を|に|で示してください|を記載してください|の|し|してください|を示してください)$/,
  ko:/^(?:으로|로|나열하세요|쓰세요|에서|하세요|표시하세요)$/,
};

function matches(text:string, rules:Record<Locale,Rule>) {
  if (text.length>280 || /[\r\n]/.test(text)) return false;
  for (const locale of Object.keys(rules) as Locale[]) {
    const parts=rules[locale];
    if (!parts.every(pattern=>pattern.test(text))) continue;
    const rest=parts.reduce((value,pattern)=>value.replace(pattern," "),text);
    if (rest.split(/[\s,.!，。、]+/u).every(word=>!word || connectors[locale].test(word))) return true;
  }
  return false;
}

export function stockList(goal:string):string | undefined {
  if (goal.length>12000) return;
  const [question, header, ...rows]=goal.trim().split(/\r?\n/);
  if (!header || !/^sku\s*[|,]\s*(?:stock|quantity)$/i.test(header) || !matches(question!,stock)) return;
  const items=new Map<string,number>();
  for (const row of rows) {
    const m=/^([A-Z][A-Z0-9_-]{0,39})\s*([|,])\s*(0|[1-9]\d{0,14})$/.exec(row);
    if (!m || !header.includes(m[2]!) || items.has(m[1]!)) return;
    items.set(m[1]!,Number(m[3]));
  }
  const available=[...items].filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1]);
  if (available.length!==2) return;
  return available.map(([sku,n])=>`- ${sku} | ${n}`).join("\n");
}

export function approvedTotal(question:string, sources:readonly {id:string;tool:string;text:string}[]):string | undefined {
  if (sources.length!==2 || sources[0]!.id===sources[1]!.id || !matches(question.trim(),totals)) return;
  let total=0;
  for (const {id,tool,text} of sources) {
    if (tool!=="files_read" || !/^[a-zA-Z][\w-]{0,63}$/.test(id) || text.length>3200) return;
    const [header,...rows]=text.trim().split(/\r?\n/);
    if (!rows.length || !/^(status,quantity|quantity,status)$/i.test(header!)) return;
    for (const row of rows) {
      const fields=row.split(",");
      if (fields.length!==2) return;
      const [status,value]=/^status/i.test(header!) ? fields : fields.reverse();
      if (!/^(approved|pending)$/i.test(status!) || !/^-?(0|[1-9]\d*)$/.test(value!)) return;
      const n=Number(value);
      if (!Number.isSafeInteger(n)) return;
      if (/^approved$/i.test(status!)) total+=n;
      if (!Number.isSafeInteger(total)) return;
    }
  }
  return [total,...sources.map(s=>s.id)].join(", ");
}
