const path=require('node:path');
const {mkdirSync}=require('node:fs');
const {pathToFileURL}=require('node:url');
const {profilePath,ordinary,trusted,Permissions}=require('./policy.cjs');
const SHELL=pathToFileURL(path.join(__dirname,'shell.html')).href;
async function start({app,BrowserWindow,WebContentsView,session,ipcMain,Menu}){
 app.setName('Vunemi Browser Lab');app.setAppUserModelId('com.vunemi.browserlab');
 const profile=profilePath(app.getPath('appData'));
 mkdirSync(profile,{recursive:true,mode:0o700});
 app.setPath('userData',profile);app.setPath('sessionData',profile);
 if(!app.requestSingleInstanceLock()){app.quit();return;}
 await app.whenReady();Menu.setApplicationMenu(null);
 const ses=session.fromPartition('persist:vunemi-browser-lab');
 const win=new BrowserWindow({title:'Vunemi Browser Lab',width:1200,height:850,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,devTools:false,preload:path.join(__dirname,'preload.cjs')}});
 let tabs=[],active=null,requests=[];
 const send=()=>{if(!win.isDestroyed())win.webContents.send('lab:state',{tabs:tabs.filter(v=>!v.webContents.isDestroyed()).map(v=>({id:v.webContents.id,title:v.webContents.getTitle()||'New tab',url:v.webContents.getURL()})),active:active&&!active.webContents.isDestroyed()?active.webContents.id:undefined,requests});};
 const permissions=new Permissions(p=>{requests=p;send();});
 ses.setPermissionCheckHandler(()=>false);
 ses.setPermissionRequestHandler((wc,p,cb,d)=>permissions.request(wc,p,cb,d));
 ses.setDevicePermissionHandler(()=>false);
 ses.on('will-download',e=>e.preventDefault());
 function layout(){if(active&&!win.isDestroyed()){const [w,h]=win.getContentSize();active.setBounds({x:0,y:200,width:w,height:Math.max(0,h-200)});}}
 function select(v){if(win.isDestroyed()){active=null;return;}if(active)win.contentView.removeChildView(active);active=v;if(v)win.contentView.addChildView(v);layout();send();}
 function close(v){permissions.cancel(v.webContents);tabs=tabs.filter(t=>t!==v);if(active===v)select(tabs.at(-1)||null);if(!v.webContents.isDestroyed())v.webContents.close();send();}
 function add(options){
  const v=new WebContentsView({...(options?.webContents!==undefined?{webContents:options.webContents}:{}),webPreferences:{...options?.webPreferences,session:ses,sandbox:true,contextIsolation:true,nodeIntegration:false,nodeIntegrationInSubFrames:false,nodeIntegrationInWorker:false,webSecurity:true,allowRunningInsecureContent:false,webviewTag:false,devTools:false,preload:undefined}});
  const wc=v.webContents;tabs.push(v);
  wc.on('will-navigate',(e,url)=>{permissions.cancel(wc);if(!ordinary(url))e.preventDefault();});
  wc.on('will-redirect',(e,url)=>{permissions.cancel(wc);if(!ordinary(url))e.preventDefault();});
  wc.on('will-frame-navigate',e=>{if(!ordinary(e.url))e.preventDefault();});
  wc.on('did-start-navigation',()=>permissions.cancel(wc));
  wc.on('did-navigate',send);wc.on('did-navigate-in-page',send);wc.on('page-title-updated',send);
  wc.on('destroyed',()=>{
   // Cancellation publishes synchronously: remove the dead tab and select first.
   tabs=tabs.filter(t=>t!==v&&!t.webContents.isDestroyed());
   if(active===v)select(tabs.at(-1)||null);
   permissions.cancel(wc);send();
  });
  wc.setWindowOpenHandler(({url})=>ordinary(url)?{action:'allow',overrideBrowserWindowOptions:{webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,nodeIntegrationInSubFrames:false,nodeIntegrationInWorker:false,webSecurity:true,allowRunningInsecureContent:false,webviewTag:false,devTools:false,session:ses}},createWindow:opts=>add(opts).webContents}:{action:'deny'});
  wc.on('select-bluetooth-device',(e,devices,cb)=>{e.preventDefault();cb('');});
  select(v);return v;
 }
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 win.webContents.on('will-navigate',e=>e.preventDefault());
 ipcMain.on('lab:command',(event,c)=>{
  if(!trusted(event,win.webContents,SHELL)||!c||typeof c!=='object')return;
  const v=tabs.find(t=>t.webContents.id===c.id),wc=active?.webContents;
  if(c.action==='new')add();
  else if(c.action==='select'&&v)select(v);
  else if(c.action==='close'&&v)close(v);
  else if(c.action==='permission')permissions.decide(c.id,c.allow);
  else if(c.action==='navigate'&&wc&&ordinary(c.url)){permissions.cancel(wc);wc.loadURL(c.url).catch(()=>{});}
  else if(c.action==='back'&&wc?.navigationHistory.canGoBack())wc.navigationHistory.goBack();
  else if(c.action==='forward'&&wc?.navigationHistory.canGoForward())wc.navigationHistory.goForward();
  else if(c.action==='reload'&&wc)wc.reload();
  else if(c.action==='state')send();
 });
 win.on('resize',layout);win.on('closed',()=>{for(const v of [...tabs]){permissions.cancel(v.webContents);if(!v.webContents.isDestroyed())v.webContents.close();}});
 app.on('second-instance',()=>{if(!win.isDestroyed()){win.restore();win.focus();}});
 app.on('window-all-closed',()=>app.quit());
 await win.loadURL(SHELL);add();
}
module.exports={start};
if(require.main===module){const electron=require('electron');start(electron).catch(()=>{console.error('Browser Lab initialization failed');electron.app.quit();});}
