import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import * as api from './package-browser-lab.mjs';
import {validate} from './browser-lab.mjs';
async function fixture(t){
 const base=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'lab-package-')));t.after(()=>fs.rm(base,{recursive:true,force:true}));
 const root=path.join(base,'source');await fs.mkdir(root);
 const bytes=await fs.readFile(new URL('../runtime/manifest.json',import.meta.url)),m=JSON.parse(bytes);
 const sha=b=>createHash('sha256').update(b).digest('hex');
 // Synthetic artifacts use the current manifest's actual revision and real queue hashes.
 const variant=m.electron.sourceVariant;
 let patchProof;
 if(variant){
  const queue=new URL('../runtime/patches/electron/',import.meta.url);
  const names=(await fs.readFile(new URL('.patches',queue),'utf8')).trimEnd().split('\n');
  const patches=await Promise.all(names.map(async name=>({name,sha256:sha(await fs.readFile(new URL(name,queue)))})));
  assert.deepEqual(patches,variant.patches,'fixture patch queue must match current manifest');
  patchProof={base:variant.upstreamCommit,head:variant.commit,queueDigest:sha(JSON.stringify(patches)),patches};
 }
 const p={schemaVersion:1,kind:'vunemi-source-electron',root,manifestSha256:sha(bytes),electron:{...m.electron,actualCommit:variant?.commit??m.electron.commit,...(patchProof?{patchProof}:{})},chromium:{...m.chromium,baseIsAncestor:true,patchedHead:'a'.repeat(40)},components:(m.componentVariants??[]).map(v=>({...v,patchedHead:'b'.repeat(40)})),target:m.target,tooling:m.tooling,patches:m.patches,gn:{...m.gn,argsText:`import("${m.gn.import}")\n`+Object.entries(m.gn.args).map(([k,v])=>`${k} = ${JSON.stringify(v)}\n`).join('')},artifacts:{}};
 for(const k of ['executable','framework']){const file=path.join(root,m.target[k]);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,k);p.artifacts[k]={path:file,bytes:Buffer.byteLength(k),sha256:sha(k)};}
 await fs.writeFile(path.join(root,'provenance.json'),JSON.stringify(p));
 // Establish a valid starting point before any rejection test mutates the fixture.
 await validate(root);
 return {base,root,p,output:path.join(base,'fresh-lab'),platform:'darwin',arch:'arm64'};
}
test('packaging API exists',()=>assert.equal(typeof api.packageLab,'function'));
test('missing provenance stops before builder, runner or output creation',async t=>{const f=await fixture(t);await fs.rm(path.join(f.root,'provenance.json'));await assert.rejects(()=>api.packageLab({...f,buildAdapter:()=>assert.fail('builder'),runner:()=>assert.fail('runner')}),/provenance/);await assert.rejects(fs.stat(f.output),{code:'ENOENT'});});
for(const bad of ['stock','tampered','platform','existing','source-output','repo-output','alias'])test(`rejects ${bad} without builder or cleanup`,async t=>{
 const f=await fixture(t);let sentinel,invoked=false;
 if(bad==='stock'){f.p.artifacts.executable.path=process.execPath;await fs.writeFile(path.join(f.root,'provenance.json'),JSON.stringify(f.p));}
 if(bad==='tampered')await fs.writeFile(f.p.artifacts.framework.path,'bad');
 if(bad==='platform')f.arch='x64';
 if(bad==='existing'){await fs.mkdir(f.output);sentinel=path.join(f.output,'keep');await fs.writeFile(sentinel,'keep');}
 if(bad==='source-output')f.output=path.join(f.root,'lab');
 if(bad==='repo-output')f.output=path.resolve('dist-new-lab');
 if(bad==='alias'){await fs.symlink(f.base,path.join(f.base,'alias'));f.output=path.join(f.base,'alias','fresh');}
 await assert.rejects(()=>api.packageLab({...f,buildAdapter:()=>{invoked=true;},runner:()=>{invoked=true;}}));assert.equal(invoked,false);if(sentinel)assert.equal(await fs.readFile(sentinel,'utf8'),'keep');
});
test('isolated payload and distribution use independent inodes and fixed local-only config',async t=>{
 const f=await fixture(t);let called=false;
 const result=await api.packageLab({...f,buildAdapter:async options=>{
 called=true;const c=options.config;assert.equal(c.appId,'com.vunemi.browserlab');assert.equal(c.productName,'Vunemi Browser Lab');assert.equal(c.electronVersion,'44.7.0');assert.equal(c.asar,true);assert.equal(c.mac.identity,'-');assert.equal(c.mac.notarize,false);assert.equal(c.extends,null);assert.deepEqual(options.mac,['dir']);assert.equal(options.arm64,true);assert.equal(options.publish,'never');assert.equal(c.npmRebuild,false);assert.deepEqual(c.extraResources,[]);assert.deepEqual(c.extraFiles,[]);
 const staged=path.join(c.electronDist,'Electron.app/Contents/MacOS/Electron');const a=await fs.stat(staged),b=await fs.stat(f.p.artifacts.executable.path);assert.notEqual(a.ino,b.ino);await fs.writeFile(staged,'stage changed');assert.equal(await fs.readFile(f.p.artifacts.executable.path,'utf8'),'executable');
 const payload=path.join(options.projectDir,'app');assert.deepEqual((await fs.readdir(payload)).sort(),['main.cjs','package.json','policy.cjs','preload.cjs','shell.css','shell.html','shell.js']);const pkg=JSON.parse(await fs.readFile(path.join(payload,'package.json')));assert.equal(pkg.main,'main.cjs');assert.equal(pkg.build,undefined);return ['fixture-result'];
 }});assert.equal(called,true);assert.deepEqual(result.buildResult,['fixture-result']);assert.equal(result.liveAcceptance,false);
});
test('source revalidated even when builder fails',async t=>{const f=await fixture(t);await assert.rejects(()=>api.packageLab({...f,buildAdapter:async()=>{await fs.writeFile(f.p.artifacts.executable.path,'tampered');throw Error('build failed');}}),/artifact/);});
test('runner receives fixed build command and sanitized environment',async t=>{const f=await fixture(t);let call;await api.packageLab({...f,runner:async(...args)=>{call=args;return {stdout:'[]'};}});assert.equal(call[0],process.execPath);assert.equal(call[1][0],'-e');assert.equal(call[2].shell,false);assert.equal(call[2].env.CSC_IDENTITY_AUTO_DISCOVERY,'false');assert.equal(call[2].env.NODE_OPTIONS,undefined);assert.equal(call[2].env.ELECTRON_RUN_AS_NODE,undefined);});
test('exclusive output reservation preserves a concurrently created target',async t=>{
 const f=await fixture(t);const sentinel=path.join(f.output,'concurrent');
 const io={...fs,mkdir:async(file,...args)=>{if(file===f.output){await fs.mkdir(file);await fs.writeFile(sentinel,'keep');}return fs.mkdir(file,...args);}};
 await assert.rejects(()=>api.packageLab({...f,io,buildAdapter:()=>assert.fail('builder')}),{code:'EEXIST'});assert.equal(await fs.readFile(sentinel,'utf8'),'keep');
});
test('escaping bundle symlinks fail before staging',async t=>{
 const f=await fixture(t);await fs.symlink(process.execPath,path.join(path.dirname(f.p.artifacts.executable.path),'escape'));
 await assert.rejects(()=>api.packageLab({...f,buildAdapter:()=>assert.fail('builder')}),/symlink escape/);await assert.rejects(fs.stat(f.output),{code:'ENOENT'});
});
test('mutating an unrecorded source resource is caught after builder success',async t=>{
 const f=await fixture(t);const resource=path.join(path.dirname(f.p.artifacts.executable.path),'resource');await fs.writeFile(resource,'before');
 await assert.rejects(()=>api.packageLab({...f,buildAdapter:async()=>{await fs.writeFile(resource,'after');return [];}}),/original source bundle changed/);
});
test('CLI rejects extra Electron flags instead of forwarding them',()=>{
 assert.deepEqual(api.parseArgs(['--root','/source','--output','/fresh']),{root:'/source',output:'/fresh'});
 for(const args of [[],['--root','/source','--output','/fresh','--remote-debugging-port=9222'],['--output','/fresh','--root','/source']])assert.throws(()=>api.parseArgs(args),/Usage/);
});
test('fs.cp staging failure cannot invoke builder or delete reserved output',async t=>{
 const f=await fixture(t);const io={...fs,cp:async()=>{throw Error('copy failed');}};
 await assert.rejects(()=>api.packageLab({...f,io,buildAdapter:()=>assert.fail('builder')}),/copy failed/);assert.equal((await fs.stat(f.output)).isDirectory(),true);assert.equal(await fs.readFile(f.p.artifacts.executable.path,'utf8'),'executable');
});
test('serialized mac metadata explains phone passkey proximity without adding privileged capabilities',async t=>{
 const f=await fixture(t);let config;
 await api.packageLab({...f,runner:async(binary,args)=>{config=JSON.parse(args[3]).config;return {stdout:'[]'};}});
 const info=config.mac.extendInfo;
 assert.equal(typeof info?.NSBluetoothAlwaysUsageDescription,'string');
 assert.match(info.NSBluetoothAlwaysUsageDescription,/Bluetooth/);
 assert.match(info.NSBluetoothAlwaysUsageDescription,/nearby phone/);
 assert.match(info.NSBluetoothAlwaysUsageDescription,/passkey/);
 assert.deepEqual(Object.keys(info),['NSBluetoothAlwaysUsageDescription']);
 assert.equal(config.mac.entitlements,null);assert.equal(config.mac.entitlementsInherit,null);assert.equal(config.mac.preAutoEntitlements,false);assert.equal(config.mac.identity,'-');
 assert.equal(config.appId,'com.vunemi.browserlab');assert.equal(config.electronVersion,'44.7.0');
 assert.equal(path.isAbsolute(config.electronDist),true);assert.equal(path.relative(f.output,config.electronDist),'electron-dist');
 assert.deepEqual(config.files,['package.json','main.cjs','policy.cjs','preload.cjs','shell.html','shell.js','shell.css']);
});
