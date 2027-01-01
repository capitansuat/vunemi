import type {ToolRegistry} from "./tools.js";

// Closed set of system applications. Never turn arbitrary user text into a launch path.
export const localApps = {
  Calculator:"com.apple.calculator", TextEdit:"com.apple.TextEdit",
  Preview:"com.apple.Preview", Calendar:"com.apple.iCal",
} as const;

// The same closed vocabulary accepts typed input and final speech transcripts.
// Every match still goes through desktop_launch and its normal confirmation.
export const launchPhrases = {
  en:["Open Calculator","Open Calendar","Open TextEdit"],
  tr:["Hesap makinesini aç","Takvimi aç","TextEdit’i aç"],
  de:["Öffne den Taschenrechner","Öffne den Kalender","Öffne TextEdit"],
  fr:["Ouvre la calculatrice","Ouvre le calendrier","Ouvre TextEdit"],
  es:["Abre la calculadora","Abre el calendario","Abre TextEdit"],
  it:["Apri la calcolatrice","Apri il calendario","Apri TextEdit"],
  pt:["Abra a calculadora","Abra o calendário","Abra o TextEdit"],
  ru:["Открой калькулятор","Открой календарь","Открой TextEdit"],
  zh:["打开计算器","打开日历","打开文本编辑"],
  ja:["計算機を開いて","カレンダーを開いて","テキストエディットを開いて"],
  ko:["계산기를 열어 줘","캘린더를 열어 줘","텍스트 편집기를 열어 줘"],
} satisfies Record<import("@vunemi/i18n").Locale,[string,string,string]>;
const spoken = (s:string)=>s.normalize("NFC").replace(/[’]/g,"'").replace(/ +/g," ").toLowerCase();
const launches = new Map(Object.values(launchPhrases).flatMap(row =>
  row.map((phrase,i)=>[spoken(phrase),(["Calculator","Calendar","TextEdit"] as const)[i]!] as const)));

// Match a complete spoken instruction. The native resolver independently
// requires one exact installed bundle. No paths or extra arguments.
export function spokenAppName(text:string) {
  if(text.length>120 || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(text))return;
  const phrase=text.trim().replace(/[.!。！]$/u,"").trim();
  const known=launches.get(spoken(phrase));
  if(known)return known;
  const match=/^(?:open|launch|start|öffne|starte|ouvre|lance|abre|inicia|apri|avvia|abra|inicie|открой|запусти) (.+)$/iu.exec(phrase)
    ?? /^(.+?)(?:[’'][\p{L}]+)?(?: uygulamasını)? (?:aç|başlat)$/iu.exec(phrase)
    ?? /^(?:打开|启动) *(.+)$/u.exec(phrase)
    ?? /^(.+?)(?:を開いて|を起動して|을 열어 줘|를 열어 줘| 열어 줘)$/u.exec(phrase);
  const name=match?.[1]?.trim();
  if(!name || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .&+’'()_-]{0,79}$/u.test(name))return;
  const aliases: Record<string,string> = {chrome:"Google Chrome",excel:"Microsoft Excel",word:"Microsoft Word",powerpoint:"Microsoft PowerPoint",
    "hesap makinesi":"Calculator",notlar:"Notes",takvim:"Calendar"};
  const key = name.toLowerCase();
  return Object.hasOwn(aliases, key) ? aliases[key] : name;
}
export function localAction(goal:string, tools:ToolRegistry, offer?: (name:string)=>{label:string}|null) {
  if(goal.length>1600 || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(goal)) return;
  const text=goal.trim().replace(/[.!?]$/u,"");
  function action(name:string, source:string, args:Record<string,string>, read=false) {
    // A disabled launch may only be proposed via the existing single-use approval card.
    // Execution still resolves the live registration and permission in handleCall.
    const tool=tools.get(name) ?? (name==="desktop_launch" && tools.isSwitchedOff(name) && offer?.(name)
      ? tools.getAny(name) : undefined);
    if(tool && tools.sourceOf(name)===source && (read ? tool.actionClass==="read" :
        tool.actionClass==="write-local" && tool.alwaysAsk===true)) return {name,args};
  }
  const exact = launches.get(spoken(goal.trim().replace(/[.!?。！？]$/u,"").trim()));
  if(exact) return action("desktop_launch","desktop:act",{app:exact});
  const launch=/^open ([a-z]+)(?: in the background)?$/i.exec(text) ??
    /^(calculator|preview|textedit|calendar|hesap makinesi)(?:['’]?(?:nı|ni|yı|yi|ı|i|u|ü))?(?: uygulamasını)? (?:arka planda )?aç$/iu.exec(text);
  if(launch){
    const raw=launch[1]!.toLowerCase();
    const app=Object.keys(localApps).find(a=>a.toLowerCase()===(raw==="hesap makinesi"?"calculator":raw));
    if(app)return action("desktop_launch","desktop:act",{app});
  }
  const windows=/^list the visible window titles of "([^"]+)"$/iu.exec(text) ??
    /^"([^"]+)" uygulamasının (?:açık|görünür) pencere başlıklarını listele$/iu.exec(text);
  if(windows && windows[1]!.trim() && !/^\d+$/.test(windows[1]!))
    return action("desktop_windows","desktop:read",{app:windows[1]!,match:"exact"},true);
  const dir=/^create (?:an empty|a new|a) folder at "([^"]+)"$/iu.exec(text) ??
    /^"([^"]+)" (?:yolunda )?(?:boş bir klasör|klasörünü) oluştur$/iu.exec(text);
  const note=/^create a new text file at "([^"]+\.txt)" containing exactly "([^"]*)"$/iu.exec(text) ??
    /^"([^"]+\.txt)" dosyasını "([^"]*)" içeriğiyle oluştur$/iu.exec(text);
  const path=dir?.[1]??note?.[1];
  if(!path || !/^~?\//.test(path) || path.trim()!==path || /(?:^|\/)\.|\/\/|\/$/.test(path))return;
  return note ? action("files_create_text","files:write",{path,content:note[2]!}) :
    action("files_mkdir","files:write",{path});
}

export function windowTitles(raw:string){
  const rows:unknown=JSON.parse(raw)?.windows;
  if(!Array.isArray(rows) || rows.length>200 || rows.some(w=>typeof w?.title!=="string"))throw Error("Invalid window list.");
  if(!rows.length)return "0";
  const names=rows.map(w=>JSON.stringify(w.title).replace(/[`\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu,
    c=>"\\u"+c.charCodeAt(0).toString(16).padStart(4,"0"))).join("\n");
  if(names.length>6000)throw Error("Window list too long.");
  return "```\n"+names+"\n```";
}
