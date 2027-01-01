import { navigationPhrase } from "./local-navigation.js";
import { spokenAppName } from "./local-actions.js";

export const quickSites = {
  google: "https://www.google.com/", youtube: "https://www.youtube.com/",
  github: "https://github.com/", wikipedia: "https://www.wikipedia.org/",
} as const;
export type Site = keyof typeof quickSites;
export type QuickBrowser = "Google Chrome" | "Safari";
export type BrowserAction = "new" | "previous" | "next" | "down" | "up" | "zoom" | "reset" | Site;
type Quick = {kind:"page"; action:BrowserAction} | {kind:"music"; action:"play"|"pause"} |
  {kind:"switch"; app:QuickBrowser} | {kind:"navigate"; browser:QuickBrowser; url:string};

// Full, finite utterances only. Never splice a transcript into a URL or script.
const templates = [
  ["new tab|open a new tab|open new tab","previous tab|go back to the previous tab|go to the previous tab","next tab|go to the next tab","scroll down|scroll down a little","scroll up","zoom to 125%|zoom to 125 percent","reset zoom","play apple music|open apple music and play","pause apple music","switch to @","go to @|visit @"],
  ["yeni sekme aç|yeni bir sekme aç","önceki sekmeye dön|önceki sekmeye geç","sonraki sekmeye geç","sayfayı biraz aşağı kaydır|aşağı kaydır|sayfayı aşağı kaydır","yukarı kaydır","ekranı yüzde 125 büyüt|ekranı %125 büyüt|%125 yakınlaştır","yakınlaştırmayı sıfırla","apple music'i aç ve oynat|apple music aç ve oynat|apple music'i oynat","apple music'i duraklat","@'ye geç|@'a geç","@'a git|@'e git|@'ya git|@'ye git"],
  ["neuen tab öffnen|öffne einen neuen tab","vorheriger tab|zum vorherigen tab","nächster tab","nach unten scrollen","nach oben scrollen","zoom auf 125%","zoom zurücksetzen","apple music abspielen","apple music pausieren","wechsle zu @","gehe zu @"],
  ["ouvre un nouvel onglet","onglet précédent","onglet suivant","défile vers le bas","défile vers le haut","zoom à 125%","réinitialise le zoom","lance la lecture sur apple music","mets apple music en pause","passe à @","va sur @"],
  ["abre una pestaña nueva","pestaña anterior","pestaña siguiente","desplázate hacia abajo","desplázate hacia arriba","zoom al 125%","restablece el zoom","reproduce apple music","pausa apple music","cambia a @","ve a @"],
  ["apri una nuova scheda","scheda precedente","scheda successiva","scorri in basso","scorri in alto","zoom al 125%","ripristina zoom","riproduci apple music","metti in pausa apple music","passa a @","vai su @"],
  ["abra uma nova aba","aba anterior","próxima aba","role para baixo","role para cima","zoom em 125%","redefinir zoom","reproduza apple music","pause apple music","mude para @","acesse @"],
  ["открой новую вкладку","предыдущая вкладка","следующая вкладка","прокрути вниз","прокрути вверх","масштаб 125%","сбрось масштаб","включи apple music","приостанови apple music","переключись на @","перейди на @"],
  ["打开新标签页","上一个标签页","下一个标签页","向下滚动","向上滚动","缩放到125%","重置缩放","播放apple music","暂停apple music","切换到@","访问@"],
  ["新しいタブを開いて","前のタブに戻って","次のタブに移動して","下にスクロール","上にスクロール","125%に拡大","ズームをリセット","apple musicを再生して","apple musicを一時停止して","@に切り替えて","@に移動して"],
  ["새 탭 열어 줘","이전 탭으로 돌아가","다음 탭으로 이동","아래로 스크롤","위로 스크롤","125%로 확대","확대 초기화","apple music 재생","apple music 일시 정지","@로 전환","@로 이동"],
];
const exact = new Map<string,Quick>();
for(const row of templates) row.forEach((patterns,i)=>{
  for(const pattern of patterns.split("|")){
    const action=(["new","previous","next","down","up","zoom","reset"] as const)[i];
    if(action) exact.set(pattern,{kind:"page",action});
    else if(i<9) exact.set(pattern,{kind:"music",action:i===7?"play":"pause"});
    else if(i===9) for(const app of ["Google Chrome","Safari"] as const)
      exact.set(pattern.replace("@",app==="Safari"?"safari":"chrome"),{kind:"switch",app});
    else for(const site of Object.keys(quickSites) as Site[]) exact.set(pattern.replace("@",site),{kind:"page",action:site});
  }
});
export function quickCommand(text:string): Quick | undefined {
  if(text.length>120 || /[\x00-\x1f\x7f]/u.test(text))return;
  const nav=navigationPhrase(text);
  if(nav)return {kind:"navigate",...nav};
  const key=text.normalize("NFC").replace(/İ/g,"i").toLowerCase().trim().replace(/[.!。！]$/u,"")
    .replace(/[’‘]/gu,"'").replace(/ +/g," ").replace(/ +%/g,"%");
  const match=exact.get(key);
  if(match)return match;
  const app=spokenAppName(text);
  if(app==="Google Chrome" || app?.toLowerCase()==="safari")return {kind:"switch",app:app==="Google Chrome"?app:"Safari"};
  const site=app?.toLowerCase();
  if(site && Object.hasOwn(quickSites,site))return {kind:"page",action:site as Site};
}
