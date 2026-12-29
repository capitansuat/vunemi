import type {ToolRegistry} from "./tools.js";

// Closed set of system applications. Never turn arbitrary user text into a launch path.
export const localApps = {
  Calculator:"com.apple.calculator", TextEdit:"com.apple.TextEdit",
  Preview:"com.apple.Preview", Calendar:"com.apple.iCal",
} as const;

export function localAction(goal:string, tools:ToolRegistry) {
  if(goal.length>1600 || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(goal)) return;
  const text=goal.trim().replace(/[.!?]$/u,"");
  function action(name:string, source:string, args:Record<string,string>, read=false) {
    const tool=tools.get(name);
    if(tool && tools.sourceOf(name)===source && (read ? tool.actionClass==="read" :
        tool.actionClass==="write-local" && tool.alwaysAsk===true)) return {name,args};
  }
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
