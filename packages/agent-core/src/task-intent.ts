import { LOCALES, tIn, type Locale } from "@vunemi/i18n";

// The language of an instruction need not match the UI or the source document.
// These are scheduling hints only. They never select a tool or grant permission.
interface Phrases {
  resume: string[];
  solo: RegExp;
  serial: RegExp;
  delegate: RegExp;
  analyze: RegExp;
  compare: RegExp;
  lookup: RegExp;
  order: RegExp;
  independent: RegExp;
  joint: RegExp;
}

const phrases = {
  en: {
    resume: ["continue", "resume", "continue where you left off", "pick up where you left off", "please continue"],
    solo: /single model only|use (?:only )?(?:one|a single) model|only use one model|without (?:any )?sub[ -]?agents?|(?:do not|don't|never) (?:delegate|use (?:any |a )?sub[ -]?agents?)|no sub[ -]?agents?/,
    serial: /sequential(?:ly)?|one (?:page|batch|record|file) at a time|in sequence|one by one|not in parallel/,
    delegate: /delegate|sub[ -]?agents?/, analyze: /analy[sz]e|review|verify|synthesi[sz]e/,
    compare: /compare|cross-check|audit/, lookup: /(?:only|just) (?:the )?(?:first|last|latest|single)/,
    independent: /each (?:source|file|document|table|record) (?:independently|separately)/, joint: /rank|combine|across|together|versus|synthesi[sz]e|not|never|without/,
    order: /in (?:batch |source |original )?order/,
  },
  tr: {
    resume: ["devam et", "kaldığın yerden devam et", "kaldigin yerden devam et", "kaldığımız yerden devam edelim", "devam edelim", "kaldığımız yerden devam et", "lütfen devam et"],
    solo: /tek model(?:le)? (?:çalış|yap|kullan)|tek modelle|alt ajan(?:ları?|ı)? (?:kullanma|açma)(?:yın)?|alt ajansız|alt ajan kullanmadan|devretme/,
    serial: /sırayla|tek tek|ardışık|paralel çalış(?:ma|tırma)/,
    delegate: /alt ajan(?:la|lar|ları|lara)?|devret/, analyze: /analiz|incele|doğrula|sentez/,
    compare: /karşılaştır|kıyasla|denetle/, lookup: /(?:sadece|yalnızca) (?:ilk|son|tek)/,
    independent: /her (?:kaynağı|dosyayı|belgeyi|tabloyu|kaydı) (?:bağımsız|ayrı)(?: ayrı)?/, joint: /sırala|birleştir|birlikte|değil|yapma|ayırma|inceleme/,
    order: /sırasıyla|sıralı|kaynak sırasına göre/,
  },
  de: {
    resume: ["weiter", "mach weiter", "mache weiter", "fortsetzen", "fahre fort", "fahr fort", "weiter machen", "weitermachen", "bitte fortfahren", "fortfahren", "mach dort weiter, wo du aufgehört hast"],
    solo: /nicht delegieren|delegiere nicht|(?:keine|ohne) (?:sub|unter)-?agenten|keinen (?:sub|unter)-?agenten|verwende (?:die )?(?:sub|unter)-?agenten nicht|nur ein modell/,
    serial: /nacheinander|der reihe nach|sequenziell|nicht parallel/,
    delegate: /delegiere|delegieren|(?:sub|unter)-?agent(?:en)?/, analyze: /analysieren?|prüfen?|überprüfen?|verifizieren?/,
    compare: /vergleichen?|abgleichen/, lookup: /nur (?:die|den|das) (?:erste|letzte|neueste)n?/,
    independent: /jede(?:s|n)? (?:quelle|datei|dokument|tabelle|eintrag) (?:einzeln|separat|unabhängig)/, joint: /gemeinsam|zusammen|kombinieren|nicht|niemals/,
    order: /in (?:der )?(?:ursprünglichen |angegebenen )?reihenfolge/,
  },
  fr: {
    resume: ["continue", "continuez", "reprends", "reprenez", "poursuis", "poursuivez", "continuer", "reprendre", "reprends là où tu t'es arrêté"],
    solo: /ne dél(?:ègue|éguez) pas|sans (?:les |aucun )?sous[ -]?agents?|n'utilis(?:e|ez) pas de sous[ -]?agents?|un seul modèle/,
    serial: /dans l'ordre|successivement|séquentiellement|(?:l')?un après l'autre|pas en parallèle/,
    delegate: /délègue|déléguez|sous[ -]?agents?/, analyze: /analys(?:e|ez|er)|vérifi(?:e|ez|er)|examin(?:e|ez|er)/,
    compare: /compar(?:e|ez|er)|recoup(?:e|ez)/, lookup: /(?:seulement|uniquement) (?:le|la) (?:premier|dernier|première|dernière)/,
    independent: /chaque (?:source|fichier|document|tableau) (?:indépendamment|séparément)/, joint: /ensemble|combine|ne|pas|jamais/,
    order: /dans l'ordre(?: original| des sources)?/,
  },
  es: {
    resume: ["continúa", "continua", "continúe", "continúa donde lo dejaste", "continuar", "sigue", "reanuda", "retoma donde lo dejaste"],
    solo: /no delegues?|no delegar|sin subagentes?|no uses? subagentes?|no utilices subagentes?|un solo modelo|un único modelo/,
    serial: /en secuencia|en serie|secuencialmente|uno por uno|en orden|no en paralelo/,
    delegate: /delega|delegar|subagentes?/, analyze: /analizar?|verificar?|revisar?/,
    compare: /comparar?|contrastar?/, lookup: /(?:solo|solamente) (?:el|la) (?:primer[oa]?|últim[oa])/,
    independent: /cada (?:fuente|archivo|documento|tabla) (?:por separado|independientemente)/, joint: /juntos|combina|no|nunca/,
    order: /en (?:el )?orden(?: original| de las fuentes)?/,
  },
  it: {
    resume: ["continua", "prosegui", "riprendi", "riprendi da dove eri rimasto"],
    solo: /non delegare|senza (?:sotto|sub)[ -]?agent[ei]|non (?:usare|utilizzare) (?:sotto|sub)[ -]?agent[ei]|un solo modello|un unico modello/,
    serial: /in sequenza|in serie|uno alla volta|uno per uno|non in parallelo/,
    delegate: /delega|delegare|(?:sotto|sub)[ -]?agent[ei]/, analyze: /analizza(?:re)?|verifica(?:re)?|esamina(?:re)?/,
    compare: /confronta(?:re)?|compara(?:re)?/, lookup: /solo (?:il|la) (?:prim[oa]|ultim[oa])/,
    independent: /ogni (?:fonte|file|documento|tabella) (?:separatamente|indipendentemente)/, joint: /insieme|combina|non|mai/,
    order: /in ordine|nell'ordine/,
  },
  pt: {
    resume: ["continue", "continuar", "retome", "prossiga", "retomar", "continue de onde parou"],
    solo: /não delegue|não delegar|sem subagentes?|não uses? subagentes?|um (?:só|único) modelo/,
    serial: /em sequência|sequencialmente|um de cada vez|um por um|não em paralelo/,
    delegate: /delegue|delegar|subagentes?/, analyze: /analise|analisar|verifique|revise/,
    compare: /compare|comparar|confronte/, lookup: /(?:apenas|somente) (?:o|a) (?:primeir[oa]|últim[oa])/,
    independent: /cada (?:fonte|ficheiro|arquivo|documento|tabela) (?:separadamente|individualmente)/, joint: /juntos|combine|não|nunca/,
    order: /em ordem|na ordem/,
  },
  ru: {
    resume: ["продолжай", "продолжи", "продолжить", "продолжайте", "возобнови", "продолжи с того места, где остановился"],
    solo: /не делегируй(?:те)?|без субагентов|не используй(?:те)? субагентов|не используй(?:те)? подагентов|только одну модель|одной моделью/,
    serial: /по порядку|последовательно|по очереди|по одному|не параллельно/,
    delegate: /делегируй(?:те)?|субагент(?:а|ы|ам|ов)?/, analyze: /(?:про)?анализируй(?:те)?|проверь(?:те)?|изучи(?:те)?/,
    compare: /сравни(?:те)?|сопоставь(?:те)?/, lookup: /только (?:перв|последн)[а-яё]+/,
    independent: /кажд(?:ый|ую) (?:источник|файл|документ|таблицу) (?:отдельно|независимо)/, joint: /вместе|объедини|не|никогда/,
    order: /по порядку|в (?:исходном |указанном )?порядке/,
  },
  zh: {
    resume: ["继续", "继续执行", "继续上次的任务", "从上次中断的地方继续", "请继续"],
    solo: /(?:不要|禁止|不用|不)(?:使用|调用|启用)?(?:子代理|子智能体|委派|委托)|只使用一个模型|只用一个模型|仅使用一个模型/,
    serial: /按顺序|依次|逐个|逐一|串行|不要并行/,
    delegate: /委派|委托|子代理|子智能体/, analyze: /分析|核实|审查|验证|检查/,
    compare: /比较|对比|交叉核对/, lookup: /(?:仅|只)(?:看|读|读取)?(?:第一|最后|最新)/,
    independent: /(?:分别|独立|单独)(?:分析|检查|处理)每(?:个|份|张)(?:来源|文件|文档|表格)/, joint: /合并|一起|不要|不能|禁止|不应/,
    order: /按(?:原始|原|来源|源文件)?顺序/,
  },
  ja: {
    resume: ["続けて", "続けてください", "続行", "再開", "再開して", "続きから", "前回の続きから再開して"],
    solo: /委任しない|委譲しない|サブエージェント(?:を|は)?(?:使わず|使わない|使用しない)|単一モデルのみ|一つのモデルだけ/,
    serial: /順番に|順に|一つずつ|逐次|並列にしない/,
    delegate: /委任|委譲|サブエージェント/, analyze: /分析|解析|検証|確認/,
    compare: /比較|照合/, lookup: /(?:最初|最後|最新)の?[^。！？]{0,8}(?:だけ|のみ)/,
    independent: /(?:各|それぞれの)(?:資料|ファイル|文書|表)を(?:個別に|別々に|独立して)/, joint: /まとめて|一緒に|統合|しない|せず/,
    order: /順番に|元の順|資料の順/,
  },
  ko: {
    resume: ["계속해", "계속", "계속해 줘", "계속해줘", "계속하세요", "이어서 해줘", "재개해", "계속해 주세요", "이어서 진행해"],
    solo: /위임하지 마|하위 에이전트(?:를)? (?:사용하지|쓰지) 마|서브 ?에이전트(?:를)? 사용하지 마|하나의 모델만|한 모델만/,
    serial: /순서대로|차례대로|순차적으로|하나씩|병렬로 하지 마/,
    delegate: /위임|하위 에이전트|서브 ?에이전트/, analyze: /분석|검토|검증|확인/,
    compare: /비교|대조/, lookup: /(?:첫|마지막|최신) [가-힣]{1,8}만/,
    independent: /각 (?:자료|파일|문서|표)(?:를|을)? (?:각각|개별적으로|따로|독립적으로)/, joint: /함께|합쳐|통합|하지 마|않/,
    order: /순서대로|원래 순서/,
  },
} satisfies Record<Locale, Phrases>;

function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/i\u0307/g, "i").replace(/’/g, "'").replace(/\s+/gu, " ").trim();
}
const commandKey = (text: string) => normalize(text).replace(/[.!。]+$/u, "").trimEnd().replaceAll("ı", "i").replaceAll("ğ", "g");
const commands = new Set(Object.values(phrases).flatMap(p => p.resume.map(commandKey)));
// Importing the core for unrelated helpers must not initialize the locale catalogue.
let switchCommands: Set<string> | undefined;
export function isModelSwitchCommand(text: string): boolean {
  if (text.length > 256) return false;
  switchCommands ??= new Set(LOCALES.map(({code}) => commandKey(tIn(code, "chatTask.switchModel.command"))));
  return switchCommands.has(commandKey(text));
}
export function isResumeCommand(text: string): boolean {
  return text.length <= 256 && commands.has(commandKey(text));
}

// JS word boundaries are ASCII-only. Assert Unicode boundaries for spaced
// languages, but allow attached particles and unsegmented text in CJK.
function pattern(key: Exclude<keyof Phrases, "resume">) {
  const spaced: string[] = [], cjk: string[] = [];
  for (const [lang, row] of Object.entries(phrases))
    (["zh", "ja", "ko"].includes(lang) ? cjk : spaced).push(row[key].source);
  const word = "[\\p{L}\\p{M}\\p{N}_]";
  return new RegExp("(?<!" + word + ")(?:" + spaced.join("|") + ")(?!" + word + ")|(?:" + cjk.join("|") + ")", "u");
}
const solo = pattern("solo"), serial = pattern("serial"), delegate = pattern("delegate");
const analyze = pattern("analyze"), compare = pattern("compare"), lookup = pattern("lookup");
const order = pattern("order"), independent = pattern("independent"), joint = pattern("joint");

export function independentSources(question: string) {
  const text = instructionText(question);
  return independent.test(text) && !joint.test(text) && !compare.test(text) && !solo.test(text);
}

export const requiresSourceOrder = (question: string) => order.test(normalize(question));

// A quoted example or file name is not an instruction to start a worker.
function instructionText(goal: string) {
  return normalize(goal).replace(/"[^"]*"|“[^“”]*”|«[^«»]*»|「[^「」]*」|`[^`]*`/gu, " ");
}

export function taskIntent(goal: string) {
  const text = instructionText(goal);
  const blocked = solo.test(text);
  const sequential = serial.test(text);
  const explicit = !blocked && delegate.test(text);
  const comparison = compare.test(text);
  const complex = comparison || analyze.test(text);
  return { blocked, sequential, explicit, comparison, complex, lookup: lookup.test(text),
    allowAnalysis: !blocked && (!sequential || complex || explicit) };
}
