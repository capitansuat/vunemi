import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir,rm,symlink,realpath} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
const api = await import('./browser-lab.mjs').catch(()=>({}));
const sha=b=>createHash('sha256').update(b).digest('hex');
async function fixture(t, components = false){
 const root=await realpath(await mkdtemp(path.join(os.tmpdir(),'lab-test-'))); t.after(()=>rm(root,{recursive:true,force:true}));
 const m=JSON.parse(await readFile(new URL('../runtime/manifest.json',import.meta.url)));
 delete m.electron.sourceVariant;
 if (!components) delete m.componentVariants;
 const raw=Buffer.from(JSON.stringify(m)); const manifestFile=path.join(root,'fixture-manifest.json'); await writeFile(manifestFile,raw);
 const p={schemaVersion:1,kind:'vunemi-source-electron',root,manifestSha256:sha(raw),electron:{...m.electron,actualCommit:m.electron.commit},chromium:{...m.chromium,baseIsAncestor:true,patchedHead:'a'.repeat(40)},tooling:m.tooling,target:m.target,gn:{...m.gn,argsText:`import("${m.gn.import}")\n`+Object.entries(m.gn.args).map(([k,v])=>`${k} = ${JSON.stringify(v)}\n`).join('')},patches:m.patches,components:(m.componentVariants??[]).map(v=>({...v,patchedHead:'9'.repeat(40)})),artifacts:{}};
 for(const key of ['executable','framework']){const file=path.join(root,m.target[key]);await mkdir(path.dirname(file),{recursive:true});await writeFile(file,key);p.artifacts[key]={path:file,bytes:Buffer.byteLength(key),sha256:sha(key)};}
 const save=()=>writeFile(path.join(root,'provenance.json'),JSON.stringify(p));await save();return {root,p,save,manifestFile};
}
test('launcher API exists',()=>assert.equal(typeof api.launch,'function'));
test('missing provenance never invokes runner',async t=>{const f=await fixture(t);await rm(path.join(f.root,'provenance.json'));await assert.rejects(()=>api.launch({root:f.root,manifestFile:f.manifestFile,runner:()=>assert.fail('spawn')}),/provenance/);});
test('valid fixture selects only recorded executable',async t=>{const f=await fixture(t);let call;await api.launch({root:f.root,manifestFile:f.manifestFile,platform:'darwin',arch:'arm64',runner:(...a)=>{call=a;}});assert.equal(call[0],f.p.artifacts.executable.path);assert.equal(call[1].length,1);assert.match(call[1][0],/runtime\/lab$/);});
for(const key of ['executable','framework'])test(`tampered ${key} rejected`,async t=>{const f=await fixture(t);await writeFile(f.p.artifacts[key].path,'tampered');await assert.rejects(()=>api.launch({root:f.root,manifestFile:f.manifestFile,runner:()=>assert.fail('spawn')}),/artifact/);});
for(const field of ['manifestSha256','kind','schemaVersion','target','gn','electron','tooling'])test(`wrong ${field} rejected`,async t=>{const f=await fixture(t);f.p[field]='wrong';await f.save();await assert.rejects(()=>api.launch({root:f.root,manifestFile:f.manifestFile,runner:()=>assert.fail('spawn')}));});
test('stock path rejected even with matching hash',async t=>{const f=await fixture(t);f.p.artifacts.executable.path=process.execPath;await f.save();await assert.rejects(()=>api.launch({root:f.root,manifestFile:f.manifestFile}),/artifact/);});
test('artifact symlink escape rejected',async t=>{const f=await fixture(t);const file=f.p.artifacts.executable.path;await rm(file);await symlink(process.execPath,file);await assert.rejects(()=>api.launch({root:f.root,manifestFile:f.manifestFile}),/artifact/);});
test('production profile alias rejected',async t=>{const f=await fixture(t);const dir=path.join(f.root,'Vunemi');await mkdir(dir);await symlink(dir,path.join(f.root,'Vunemi Browser Lab'));assert.throws(()=>api.profilePath(f.root),/profile/);});

import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const policy=require('../runtime/lab/policy.cjs');
test('only HTTP(S) navigation accepted',()=>{for(const u of ['file:///tmp/a','javascript:alert(1)','about:blank','data:text/html,a','vunemi:x'])assert.equal(policy.ordinary(u),false);assert.equal(policy.ordinary('https://example.com'),true);});
test('permission decisions scoped and cancelled on navigation/close',()=>{let url='https://example.com/a',dead=false,results=[],visible;const wc={id:1,getURL:()=>url,isDestroyed:()=>dead};const p=new policy.Permissions(v=>visible=v);p.request(wc,'camera',v=>results.push(v));assert.equal(visible[0].origin,'https://example.com');url='https://other.test';p.decide(1,true);assert.deepEqual(results,[false]);p.request(wc,'microphone',v=>results.push(v));p.cancel(wc);assert.deepEqual(results,[false,false]);p.request(wc,'geolocation',v=>results.push(v));p.decide(3,true);assert.deepEqual(results,[false,false,true]);assert.deepEqual(visible,[]);});
test('IPC rejects subframes, unrelated senders and changed shell URLs',()=>{const frame={url:'file:///shell'},wc={mainFrame:frame};assert.equal(policy.trusted({sender:wc,senderFrame:frame},wc,frame.url),true);assert.equal(policy.trusted({sender:wc,senderFrame:{url:frame.url}},wc,frame.url),false);assert.equal(policy.trusted({sender:{},senderFrame:frame},wc,frame.url),false);assert.equal(policy.trusted({sender:wc,senderFrame:frame},wc,'file:///other'),false);});
test('losing single instance initializes no session or window',async t=>{const f=await fixture(t),calls=[];const app={setName:()=>{},setAppUserModelId:()=>{},getPath:()=>f.root,setPath:(...a)=>{assert.equal(existsSync(a[1]),true);calls.push(a);},requestSingleInstanceLock:()=>false,quit:()=>calls.push('quit'),whenReady:()=>assert.fail('ready on losing instance')};const main=require('../runtime/lab/main.cjs');assert.equal(typeof main.start,'function');await main.start({app});assert.equal(calls.length,3);assert.equal(calls[0][1],path.join(f.root,'Vunemi Browser Lab'));assert.equal(calls[1][0],'sessionData');assert.equal(calls[2],'quit');});

import {EventEmitter} from 'node:events';
import {existsSync} from 'node:fs';
test('pinned constructor rejects undefined webContents while first tabs and popup adoption succeed',async t=>{
 const f=await fixture(t);let win,id=0,command,request,check,device;const views=[];
 class WC extends EventEmitter{constructor(){super();this.id=++id;this.url='';this.mainFrame={url:''};this.dead=false;}getURL(){return this.url;}getTitle(){return 'Test';}isDestroyed(){return this.dead;}setWindowOpenHandler(fn){this.popup=fn;}send(){}async loadURL(url){this.url=url;this.mainFrame.url=url;}close(){this.dead=true;this.emit('destroyed');}}
 class View{constructor(options){if('webContents' in options&&!(options.webContents instanceof WC))throw new TypeError('options.webContents must be a WebContents');this.options=options;this.webContents=options.webContents||new WC();views.push(this);}setBounds(bounds){this.bounds=bounds;}}
 class Window extends EventEmitter{constructor(options){super();this.options=options;this.webContents=new WC();this.dead=false;this.contentView={addChildView:()=>{assert.equal(this.dead,false);},removeChildView:()=>{assert.equal(this.dead,false);}};win=this;}isDestroyed(){return this.dead;}getContentSize(){return [1200,850];}loadURL(url){return this.webContents.loadURL(url);}restore(){}focus(){}}
 assert.throws(()=>new View({webContents:undefined}),/options.webContents must be a WebContents/);
 const ses=new EventEmitter();ses.setPermissionRequestHandler=fn=>request=fn;ses.setPermissionCheckHandler=fn=>check=fn;ses.setDevicePermissionHandler=fn=>device=fn;
 const app=new EventEmitter();Object.assign(app,{setName:()=>{},setAppUserModelId:()=>{},getPath:()=>f.root,setPath:()=>{},requestSingleInstanceLock:()=>true,whenReady:async()=>{},quit:()=>{}});
 await require('../runtime/lab/main.cjs').start({app,BrowserWindow:Window,WebContentsView:View,session:{fromPartition:p=>{assert.equal(p,'persist:vunemi-browser-lab');return ses;}},Menu:{setApplicationMenu:()=>{}},ipcMain:{on:(name,fn)=>command=fn}});
 const first=views[0];assert.equal(first.options.webPreferences.sandbox,true);assert.equal(first.options.webPreferences.nodeIntegration,false);assert.equal(first.options.webPreferences.devTools,false);assert.equal(first.options.webPreferences.preload,undefined);
 assert.equal(check(),false);assert.equal(device(),false);let blocked=false;ses.emit('will-download',{preventDefault:()=>blocked=true});assert.equal(blocked,true);
 const popup=first.webContents.popup({url:'https://example.com/login'});assert.equal(popup.action,'allow');const originalPopup=new WC();const child=popup.createWindow({webContents:originalPopup,webPreferences:{session:ses}});assert.equal(child,originalPopup);assert.equal(child,views[1].webContents);assert.equal(first.webContents.popup({url:'file:///tmp/x'}).action,'deny');
 const event={sender:win.webContents,senderFrame:win.webContents.mainFrame};command({...event,senderFrame:{url:event.senderFrame.url}},{action:'new'});assert.equal(views.length,2);
 command(event,{action:'new'});assert.equal(views.length,3);command(event,{action:'navigate',url:'file:///tmp/a'});assert.equal(views[2].webContents.getURL(),'');command(event,{action:'navigate',url:'https://example.com'});assert.equal(views[2].webContents.getURL(),'https://example.com');
 let allowed;request(views[2].webContents,'camera',v=>allowed=v,{});command(event,{action:'close',id:views[2].webContents.id});assert.equal(allowed,false);assert.equal(views[2].webContents.dead,true);
 win.dead=true;win.emit('closed');assert.equal(first.webContents.dead,true);assert.equal(child.dead,true);
});

test('popup self-close cancels pending permission once and selects surviving tab without destroyed getters',async t=>{
 const f=await fixture(t),views=[],states=[];let win,request,command,nextId=0;
 class WC extends EventEmitter{
  constructor(){super();this.id=++nextId;this.url='';this.dead=false;this.mainFrame={url:''};}
  getURL(){if(this.dead)throw Error('getURL on destroyed WebContents');return this.url;}
  getTitle(){if(this.dead)throw Error('getTitle on destroyed WebContents');return 'Test';}
  isDestroyed(){return this.dead;}
  setWindowOpenHandler(fn){this.popup=fn;}
  send(channel,state){states.push(state);}
  async loadURL(url){this.url=url;this.mainFrame.url=url;}
  close(){this.dead=true;this.emit('destroyed');}
 }
 class View{constructor(options){this.webContents=options.webContents||new WC();views.push(this);}setBounds(){}}
 class Window extends EventEmitter{
  constructor(){super();this.webContents=new WC();this.contentView={addChildView:v=>this.selected=v,removeChildView:()=>{this.selected=null;}};win=this;}
  isDestroyed(){return false;}getContentSize(){return [1200,850];}loadURL(url){return this.webContents.loadURL(url);}
 }
 const ses=new EventEmitter();ses.setPermissionRequestHandler=fn=>request=fn;ses.setPermissionCheckHandler=()=>{};ses.setDevicePermissionHandler=()=>{};
 const app=new EventEmitter();Object.assign(app,{setName:()=>{},setAppUserModelId:()=>{},getPath:()=>f.root,setPath:()=>{},requestSingleInstanceLock:()=>true,whenReady:async()=>{},quit:()=>{}});
 await require('../runtime/lab/main.cjs').start({app,BrowserWindow:Window,WebContentsView:View,session:{fromPartition:()=>ses},Menu:{setApplicationMenu:()=>{}},ipcMain:{on:(_name,fn)=>command=fn}});
 const first=views[0],popup=first.webContents.popup({url:'https://example.com/login'}).createWindow({});
 await popup.loadURL('https://example.com/login');
 const decisions=[];request(popup,'camera',allow=>decisions.push(allow),{});
 assert.equal(states.at(-1).requests.length,1);assert.equal(win.selected,views[1]);
 assert.doesNotThrow(()=>popup.close());
 assert.deepEqual(decisions,[false]);assert.equal(win.selected,first);
 assert.equal(states.at(-1).active,first.webContents.id);
 assert.deepEqual(states.at(-1).tabs.map(tab=>tab.id),[first.webContents.id]);
 assert.deepEqual(states.at(-1).requests,[]);
 assert.doesNotThrow(()=>popup.emit('destroyed'));assert.deepEqual(decisions,[false]);
 // A state publication can also precede another destroyed tab's cleanup listener.
 first.webContents.dead=true;
 assert.doesNotThrow(()=>command({sender:win.webContents,senderFrame:win.webContents.mainFrame},{action:'state'}));
 assert.deepEqual(states.at(-1).tabs,[]);assert.equal(states.at(-1).active,undefined);
});
for (const mode of ['missing', 'mismatched']) test(`source variant ${mode} rejected before runner`, async t => {
 const f = await fixture(t);
 if (mode === 'missing') delete f.p.chromium.sourceVariant;
 else f.p.chromium.sourceVariant = {...f.p.chromium.sourceVariant, reason: 'forged'};
 await f.save();
 await assert.rejects(() => api.launch({root:f.root,manifestFile:f.manifestFile,runner:()=>assert.fail('spawn')}), /sourceVariant/);
});

test('component provenance permits a validated descendant HEAD',async t=>{const f=await fixture(t,true);let called=false;await api.launch({root:f.root,manifestFile:f.manifestFile,platform:'darwin',arch:'arm64',runner:()=>{called=true;}});assert.equal(called,true);});
for(const fault of ['missing','partial','fixed field','head','extra field'])test(`component provenance ${fault} rejected before runner`,async t=>{
 const f=await fixture(t,true);
 if(fault==='missing')delete f.p.components;
 if(fault==='partial')f.p.components.pop();
 if(fault==='fixed field')f.p.components[0].textEdits[0].removedText='forged';
 if(fault==='head')f.p.components[0].patchedHead='bad';
 if(fault==='extra field')f.p.components[0].unexpected=true;
 await f.save();await assert.rejects(()=>api.launch({root:f.root,manifestFile:f.manifestFile,runner:()=>assert.fail('runner called')}),/components/);
});

for(const fault of ['count','commit','duplicate','missing V8']) test(`V8 provenance ${fault} rejected before runner`,async t=>{
 const f=await fixture(t,true);
 assert.equal(f.p.components.length,3);
 if(fault==='count')f.p.components[2].textEdits[1].occurrences=1;
 if(fault==='commit')f.p.components[2].commit='0'.repeat(40);
 if(fault==='duplicate')f.p.components[2]=structuredClone(f.p.components[0]);
 if(fault==='missing V8')f.p.components.pop();
 await f.save();
 await assert.rejects(()=>api.launch({root:f.root,manifestFile:f.manifestFile,runner:()=>assert.fail('runner called')}),/components/);
});

async function nativeLabFixture(t){
 const f=await fixture(t),tooling=path.join(f.root,'tooling');
 const {copyFile}=await import('node:fs/promises'),{pathToFileURL}=await import('node:url');
 await mkdir(path.join(tooling,'scripts'),{recursive:true});await mkdir(path.join(tooling,'runtime/lab'),{recursive:true});
 const queue=path.join(tooling,'runtime/patches/electron');await mkdir(queue,{recursive:true});
 for(const name of ['browser-lab.mjs','browser-runtime-electron-variant.mjs','browser-runtime-patched-links.mjs'])await copyFile(new URL(name,import.meta.url),path.join(tooling,'scripts',name));
 await copyFile(new URL('../runtime/lab/policy.cjs',import.meta.url),path.join(tooling,'runtime/lab/policy.cjs'));
 const patch='harmless reviewed patch fixture\n',patches=[{name:'native-auth.patch',sha256:sha(patch)}];
 await writeFile(path.join(queue,'.patches'),'native-auth.patch\n');await writeFile(path.join(queue,'native-auth.patch'),patch);
 const m=JSON.parse(await readFile(f.manifestFile));m.electron.sourceVariant={commit:'a'.repeat(40),upstreamCommit:m.electron.commit,patches};
 const bytes=JSON.stringify(m);await writeFile(f.manifestFile,bytes);f.p.manifestSha256=sha(bytes);
 f.p.electron={...m.electron,actualCommit:'a'.repeat(40),patchProof:{base:m.electron.commit,head:'a'.repeat(40),patches,queueDigest:sha(JSON.stringify(patches))}};await f.save();
 const mod=await import(pathToFileURL(path.join(tooling,'scripts/browser-lab.mjs')));
 return {...f,mod,queue};
}
test('native Electron launcher accepts manifest-bound actual commit and complete queue proof',async t=>{
 const f=await nativeLabFixture(t);let launched=false;
 await f.mod.launch({root:f.root,manifestFile:f.manifestFile,platform:'darwin',arch:'arm64',runner:()=>{launched=true;}});assert.equal(launched,true);
});
for(const fault of ['upstream actual','missing proof','digest','extra proof','patch tamper','queue tamper'])test(`native Electron launcher rejects ${fault} before runner`,async t=>{
 const f=await nativeLabFixture(t);
 if(fault==='upstream actual')f.p.electron.actualCommit=f.p.electron.commit;
 if(fault==='missing proof')delete f.p.electron.patchProof;
 if(fault==='digest')f.p.electron.patchProof.queueDigest='0'.repeat(64);
 if(fault==='extra proof')f.p.electron.patchProof.extra=true;
 if(fault==='patch tamper')await writeFile(path.join(f.queue,'native-auth.patch'),'tampered');
 if(fault==='queue tamper')await writeFile(path.join(f.queue,'.patches'),'outside.patch\n');
 await f.save();await assert.rejects(f.mod.launch({root:f.root,manifestFile:f.manifestFile,runner:()=>assert.fail('runner called')}));
});
