import {it,expect,vi} from "vitest";
import {quickCommand} from "../src/quick-command.js";
import {runAgent,directLocalAction} from "../src/agent.js";
import {ToolRegistry} from "../src/tools.js";
import {setLocale,type Locale} from "@vunemi/i18n";

const cases = {
 en:["Open Chrome and go to Google","Go to Google","Open a new tab","Previous tab","Scroll down","Zoom to 125 percent","Open Apple Music and play","Switch to Safari","Open YouTube"],
 tr:["Chrome’u aç ve Google’a git","Google’a git","Yeni sekme aç","Önceki sekmeye dön","Sayfayı biraz aşağı kaydır","Ekranı yüzde 125 büyüt","Apple Music’i aç ve oynat","Safari’ye geç","YouTube’u aç"],
 de:["Öffne Chrome und gehe zu Google","Gehe zu Google","Öffne einen neuen Tab","Vorheriger Tab","Nach unten scrollen","Zoom auf 125%","Apple Music abspielen","Wechsle zu Safari","Öffne YouTube"],
 es:["Abre Chrome y ve a Google","Ve a Google","Abre una pestaña nueva","Pestaña anterior","Desplázate hacia abajo","Zoom al 125%","Reproduce Apple Music","Cambia a Safari","Abre YouTube"],
 fr:["Ouvre Chrome et va sur Google","Va sur Google","Ouvre un nouvel onglet","Onglet précédent","Défile vers le bas","Zoom à 125 %","Lance la lecture sur Apple Music","Passe à Safari","Ouvre YouTube"],
 it:["Apri Chrome e vai su Google","Vai su Google","Apri una nuova scheda","Scheda precedente","Scorri in basso","Zoom al 125%","Riproduci Apple Music","Passa a Safari","Apri YouTube"],
 pt:["Abra Chrome e acesse o Google","Acesse Google","Abra uma nova aba","Aba anterior","Role para baixo","Zoom em 125%","Reproduza Apple Music","Mude para Safari","Abra YouTube"],
 ru:["Открой Chrome и перейди на Google","Перейди на Google","Открой новую вкладку","Предыдущая вкладка","Прокрути вниз","Масштаб 125%","Включи Apple Music","Переключись на Safari","Открой YouTube"],
 zh:["打开Chrome并访问Google","访问Google","打开新标签页","上一个标签页","向下滚动","缩放到125%","播放Apple Music","切换到Safari","打开YouTube"],
 ja:["Chromeを開いてGoogleに移動して","Googleに移動して","新しいタブを開いて","前のタブに戻って","下にスクロール","125%に拡大","Apple Musicを再生して","Safariに切り替えて","YouTubeを開いて"],
 ko:["Chrome을 열고 Google로 이동해줘","Google로 이동","새 탭 열어 줘","이전 탭으로 돌아가","아래로 스크롤","125%로 확대","Apple Music 재생","Safari로 전환","YouTube 열어 줘"]
} satisfies Record<Locale,string[]>;
for(const [lang,row] of Object.entries(cases))it(lang+" routes nine exact commands through approval without chat",async()=>{
 setLocale(lang as Locale);
 try {
 const expected=["navigate","google","new","previous","down","zoom","play","Safari","youtube"];
 for(const [i,goal] of row.entries()){
   const q=quickCommand(goal+".");
   expect(q && ("action" in q?q.action:q.kind==="switch"?q.app:q.kind),goal).toBe(expected[i]);
   expect(quickCommand(goal+"; quit")).toBeUndefined();
   if(!i)continue;
   const name=i===6?"music_control":"browser_step";
   const run=vi.fn(async()=> "ok"),chat=vi.fn(async():Promise<never>=>{throw Error("model called")});
   const approve=vi.fn(async()=>({kind:"approve" as const}));
   const tools=new ToolRegistry().register({name,description:"test",alwaysAsk:true,actionClass:"write-local",onDemand:"browsers",parameters:{type:"object",properties:{action:{type:"string"}},required:["action"]},run},"apps:request");
   const result=await runAgent({goal,tools,directAction:true,model:{id:"local",chat},emit:()=>{},requestApproval:approve});
   expect(result.status,result.detail).toBe("done");
   expect(approve).toHaveBeenCalledOnce();expect(chat).not.toHaveBeenCalled();expect(run).toHaveBeenCalledOnce();
   expect(directLocalAction({goal,tools,unattended:true})).toBeUndefined();
   expect(directLocalAction({goal,tools,planEveryTask:true})).toBeUndefined();
 }
 }finally{setLocale("en")}
});
it.each(["previous tab?","open https://evil.test","Play music and send","new tab\nopen Google","Go to Google and buy","Open Apple Music","Open Apple Notes","Go to Google.com"])("does not route %s",goal=>expect(quickCommand(goal)).toBeUndefined());
