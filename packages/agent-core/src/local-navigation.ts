import type { ToolRegistry } from "./tools.js";

// Whole utterances only. Speech recognition can add punctuation or omit
// apostrophes. No URL, shell fragment or app name comes from free-form text.
const commands = [
  /^(?:google )?(chrome|safari)(?:[ ']?y?[ui])? (?:aç|ac)(?: ve|,)? (google|wikipedia|github|youtube)[ ']?y?[ae] git$/u,
  /^(?:google )?(chrome|safari)[ ']?d[ae] (google|wikipedia|github|youtube)[ ']?y?[ae] git$/u,
  /^open (?:google )?(chrome|safari)(?: and|,)? (?:go to|open|visit) (google|wikipedia|github|youtube)$/u,
  /^öffne (chrome|safari) und (?:gehe zu|öffne) (google|wikipedia|github|youtube)$/u,
  /^ouvre (chrome|safari) et (?:va sur|ouvre) (google|wikipedia|github|youtube)$/u,
  /^abre (chrome|safari) (?:y ve a|e vai a) (google|wikipedia|github|youtube)$/u,
  /^abra (chrome|safari) e acesse(?: o)? (google|wikipedia|github|youtube)$/u,
  /^apri (chrome|safari) e vai su (google|wikipedia|github|youtube)$/u,
  /^открой (chrome|safari) и перейди на (google|wikipedia|github|youtube)$/u,
  /^打开 *(chrome|safari) *[，,]? *(?:并)?(?:访问|打开) *(google|wikipedia|github|youtube)$/u,
  /^(chrome|safari) *を開いて[、,]? *(google|wikipedia|github|youtube) *に移動(?:して)?、?$/u,
  /^(chrome|safari)(?:을|를) 열고 (google|wikipedia|github|youtube)(?:으)?로 이동(?:해 줘|해줘)?$/u,
];
const sites = new Map([["youtube","https://www.youtube.com/"],["google","https://www.google.com/"],["wikipedia","https://www.wikipedia.org/"],["github","https://github.com/"]]);

export function localNavigation(goal: string, tools: ToolRegistry) {
  if (goal.length > 120 || /[\r\n]/.test(goal)) return;
  const tool = tools.get("browser_open_url");
  if (!tool || tools.sourceOf(tool.name) !== "apps:request" || tool.alwaysAsk !== true || tool.actionClass !== "write-local") return;
  return navigationPhrase(goal);
}

export function navigationPhrase(goal:string): {browser:"Google Chrome"|"Safari";url:string}|undefined {
  if (goal.length>120 || /[\x00-\x1f\x7f]/u.test(goal)) return;
  // Local recognizers can spell brand names in the language's script.
  const text = goal.normalize("NFC").trim().replace(/[.!。！]$/u,"").replace(/[’‘]/gu,"'").replace(/\s+/gu," ").replace(/İ/g,"i").toLowerCase()
    .replace(/크롬|クローム|хром/gu,"chrome")
    .replace(/사파리|サファリ|сафари/gu,"safari")
    .replace(/구글|グーグル|谷歌|гугл/gu,"google");
  for (const pattern of commands) {
    const match = pattern.exec(text);
    if (!match) continue;
    const url = sites.get(match[2]!);
    if (url) return {browser: match[1] === "chrome" ? "Google Chrome" : "Safari", url};
  }
}
