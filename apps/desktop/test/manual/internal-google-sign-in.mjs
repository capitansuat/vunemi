/** Manual comparison: two in-app browsers, no external Chrome, no account/DOM/cookie logging. */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(join(root, "package.json"));
const { build } = await import(require.resolve("vite"));
const electron = require("electron");
const dir = mkdtempSync(join(tmpdir(), "vunemi-internal-google-"));
const bundle = (entry, name, format) => build({ logLevel: "error", configFile: false, root, ssr: { noExternal: true, external: ["electron"] }, build: { ssr: join(root, "src", entry), outDir: dir, emptyOutDir: false, rollupOptions: { output: { entryFileNames: name, format } } } });
await bundle("main/embedded-browser.ts", "embedded.cjs", "cjs");
await bundle("main/web-session.ts", "session.cjs", "cjs");
await bundle("preload/browser-page.ts", "browser-page.cjs", "cjs");
writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "vunemi-internal-google-check", version: "0.6.7", main: "main.cjs" }));
writeFileSync(join(dir, "main.cjs"), String.raw`
const {app,BrowserWindow,WebContentsView,Menu,session}=require('electron');
const {join}=require('node:path');
const {EmbeddedBrowser}=require('./embedded.cjs');
const {secureWebSession}=require('./session.cjs');
app.setPath('userData',join(__dirname,'profile'));app.setName('Vunemi Browser Check');
app.on('window-all-closed',()=>app.quit());
app.whenReady().then(async()=>{
 const win=new BrowserWindow({width:1200,height:850,title:'Vunemi — Dahili Google Giriş Deneyi',webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true}});
 const embedded=new EmbeddedBrowser(()=>new Set(),join(__dirname,'browser-page.cjs'));
 embedded.setHost(win);
 let clean,mode;
 const url='https://accounts.google.com/ServiceLogin?service=mail&continue=https%3A%2F%2Fmail.google.com%2Fmail%2F';
 const observed=new WeakSet();
 function watch(wc,label){if(observed.has(wc))return;observed.add(wc);let previous='';
   const read=(value)=>{let u;try{u=new URL(value)}catch{return}
     const state=u.hostname==='accounts.google.com' ? (/\/rejected/.test(u.pathname)?'REJECTED':/challenge/.test(u.pathname)?'CHALLENGE':/identifier/.test(u.pathname)?'IDENTIFIER':'GOOGLE_SIGN_IN') : u.hostname==='mail.google.com'?'MAIL_OR_REDIRECT':'OTHER_SITE';
     if(previous!==state){previous=state;console.log(JSON.stringify({mode:label,state}));}
   };
   wc.on('did-navigate',(_e,u)=>read(u));wc.on('did-navigate-in-page',(_e,u,main)=>{if(main)read(u)});
 }
 const header=(label)=>'<!doctype html><html lang="tr"><meta charset="UTF-8"><style>body{margin:0;padding:14px 20px;font:14px system-ui;background:#faf7f2;color:#242424}b{font-size:18px}small{display:block;margin-top:7px}</style><b>'+label+'</b><small>Deney menüsü: ⌘1 mevcut Vunemi, ⌘2 temiz dahili oturum. E-posta/şifre kaydedilmez; tarayıcı profili pencere kapatılınca silinir.</small></html>';
 async function open(next){mode=next;for(const t of embedded.state.tabs)embedded.close(t.id);if(clean){win.contentView.removeChildView(clean);clean.webContents.close();clean=null}
   await win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(header(next==='current'?'A — Mevcut Vunemi katmanları':'B — Ajan ve preload olmadan dahili Chromium')));
   const size=win.getContentSize(),bounds={x:0,y:90,width:size[0],height:Math.max(1,size[1]-90)};
   if(next==='current'){embedded.setBounds(bounds);const id=embedded.open('about:blank');const wc=require('electron').webContents.fromId(Number(id));watch(wc,next);await wc.loadURL(url).catch(()=>{});}
   else{const ses=session.fromPartition('persist:human-comparison');secureWebSession(ses,{trusted:()=>new Set(),refused:()=>{}});clean=new WebContentsView({webPreferences:{session:ses,sandbox:true,nodeIntegration:false,contextIsolation:true,backgroundThrottling:false}});clean.setBounds(bounds);win.contentView.addChildView(clean);clean.webContents.setWindowOpenHandler(()=>({action:'deny'}));watch(clean.webContents,next);await clean.webContents.loadURL(url).catch(()=>{});}
   win.setTitle('Vunemi — '+(next==='current'?'A: Mevcut katmanlar':'B: Temiz dahili oturum'));
 }
 win.on('resize',()=>{const size=win.getContentSize(),bounds={x:0,y:90,width:size[0],height:Math.max(1,size[1]-90)};if(mode==='current')embedded.setBounds(bounds);else clean?.setBounds(bounds)});
 Menu.setApplicationMenu(Menu.buildFromTemplate([{label:'Vunemi Browser Check',submenu:[{role:'quit'}]},{label:'Deney',submenu:[{label:'A — Mevcut Vunemi katmanları',accelerator:'CommandOrControl+1',click:()=>void open('current')},{label:'B — Temiz dahili oturum',accelerator:'CommandOrControl+2',click:()=>void open('clean')}]}]));
 console.log(JSON.stringify({electron:process.versions.electron,chromium:process.versions.chrome,externalBrowser:false,debuggerAttached:false,credentialsCaptured:false}));
 await open(process.env.VUNEMI_GOOGLE_TEST_MODE==='clean'?'clean':'current');
}).catch(e=>{console.error(e.name);app.exit(1)});
`);
const child = spawn(electron, [dir], { stdio: "inherit", env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined } });
child.on("exit", code => { rmSync(dir, { recursive: true, force: true }); process.exitCode = code ?? 1; });
