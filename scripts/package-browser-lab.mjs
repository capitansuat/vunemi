import * as fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import os from 'node:os';
import {validate} from './browser-lab.mjs';
const repo=fileURLToPath(new URL('../',import.meta.url));
const require=createRequire(new URL('../apps/desktop/package.json',import.meta.url));
const files=['package.json','main.cjs','policy.cjs','preload.cjs','shell.html','shell.js','shell.css'];
const inside=(a,b)=>{const r=path.relative(a,b);return r===''||(!r.startsWith(`..${path.sep}`)&&r!=='..'&&!path.isAbsolute(r));};
async function digest(file){const h=createHash('sha256');for await(const b of createReadStream(file))h.update(b);return h.digest('hex');}
// Record the entire bundle, including internal symlinks; reject links outside it.
async function snapshot(base,io){
 const result=[];
 async function visit(dir){for(const name of (await io.readdir(dir)).sort()){
  const file=path.join(dir,name),s=await io.lstat(file),rel=path.relative(base,file);
  if(s.isSymbolicLink()){if(!inside(base,await io.realpath(file)))throw Error('source bundle symlink escape');result.push([rel,'link',await io.readlink(file)]);}
  else if(s.isDirectory()){result.push([rel,'dir',s.mode]);await visit(file);}
  else if(s.isFile())result.push([rel,s.mode,s.size,await digest(file)]);
  else throw Error('unsupported source bundle entry');
 }}
 await visit(base);return JSON.stringify(result);
}
async function outputGuard(root,output,io){
 if(!output||!path.isAbsolute(output)||path.resolve(output)!==output)throw Error('canonical absolute output required');
 if(await io.realpath(path.dirname(output))!==path.dirname(output))throw Error('output parent must exist and be canonical');
 const forbidden=[root,repo,path.join(os.homedir(),'.vunemi-build'),'/Applications',path.join(os.homedir(),'Applications')];
 // Include the primary checkout of this worktree, without invoking git.
 try{const git=await io.readFile(path.join(repo,'.git'),'utf8');const gitdir=git.trim().replace(/^gitdir: /,'');const common=path.resolve(gitdir,(await io.readFile(path.join(gitdir,'commondir'),'utf8')).trim());forbidden.push(path.dirname(common));}catch(e){if(e.code!=='EISDIR'&&e.code!=='ENOENT')throw e;}
 if(forbidden.some(p=>inside(p,output)||inside(output,p))||output.split(path.sep).some(p=>p.endsWith('.app')))throw Error('output overlaps source/production/repository');
 try{await io.lstat(output);}catch(e){if(e.code==='ENOENT')return;throw e;}
 throw Error('output target exists; refusing replacement');
}
function cleanEnv(){const env={...process.env};for(const k of Object.keys(env))if(/^(CSC_|WIN_CSC_|APPLE_|ELECTRON_|NODE_|VUNEMI_|npm_|NPM_|YARN_|PNPM_)/.test(k))delete env[k];env.CSC_IDENTITY_AUTO_DISCOVERY='false';return env;}
export async function packageLab({root,output,platform=process.platform,arch=process.arch,io=fs,runner=promisify(execFile),buildAdapter}={}){
 // No builder import, staging or subprocess before real Task1 provenance passes.
 const p=await validate(root);
 if(platform!=='darwin'||arch!=='arm64'||p.target.os!=='mac'||p.target.cpu!=='arm64'||p.electron.tag!=='v44.7.0')throw Error('macOS ARM64 source Electron 44.7.0 required');
 await outputGuard(root,output,io);
 const bundle=path.resolve(p.artifacts.executable.path,'../../..');
 if(path.basename(bundle)!=='Electron.app'||await io.realpath(bundle)!==bundle)throw Error('recorded Electron.app required');
 const before=await snapshot(bundle,io);
 let builderEntry;
 if(!buildAdapter){const pkg=require('electron-builder/package.json');if(pkg.version!=='26.15.3')throw Error('BLOCKED: electron-builder API audit required for installed version');builderEntry=require.resolve('electron-builder');}
 // Atomic exclusive reservation. Never emptyDir/rm the caller output, even on failure.
 await io.mkdir(output);
 const project=path.join(output,'project'),app=path.join(project,'app'),dist=path.join(output,'electron-dist'),artifacts=path.join(output,'artifacts');
 try{
  await io.mkdir(app,{recursive:true});await io.mkdir(dist);
  await io.cp(bundle,path.join(dist,'Electron.app'),{recursive:true,force:false,errorOnExist:true,verbatimSymlinks:true});
  if(await snapshot(path.join(dist,'Electron.app'),io)!==before)throw Error('staged source bundle differs');
  for(const name of files){const src=path.join(repo,'runtime/lab',name);if(!(await io.lstat(src)).isFile())throw Error('Lab payload must be regular files');await io.copyFile(src,path.join(app,name));}
  const metadata=JSON.parse(await io.readFile(path.join(app,'package.json'),'utf8'));
  if(metadata.name!=='vunemi-browser-lab'||metadata.main!=='main.cjs'||metadata.dependencies||metadata.build||metadata.scripts)throw Error('unexpected Lab package metadata');
  await io.writeFile(path.join(project,'package.json'),JSON.stringify({name:'browser-lab-packaging-workspace',version:'0.0.1',private:true}));
  const options={projectDir:project,mac:['dir'],arm64:true,publish:'never',config:{extends:null,appId:'com.vunemi.browserlab',productName:'Vunemi Browser Lab',executableName:'VunemiBrowserLab',electronVersion:'44.7.0',electronDist:dist,asar:true,npmRebuild:false,nodeGypRebuild:false,buildDependenciesFromSource:false,files:[...files],extraResources:[],extraFiles:[],publish:null,directories:{app,output:artifacts,buildResources:path.join(project,'empty-build-resources')},mac:{extendInfo:{NSBluetoothAlwaysUsageDescription:'Vunemi Browser Lab uses Bluetooth to verify that your nearby phone is present when you use a phone passkey to sign in.'},identity:'-',hardenedRuntime:false,notarize:false,preAutoEntitlements:false,entitlements:null,entitlementsInherit:null,gatekeeperAssess:false}}};
  let buildResult;
  if(buildAdapter)buildResult=await buildAdapter(options);
  else{
   const code='const b=require(process.argv[1]);b.build(JSON.parse(process.argv[2])).then(r=>console.log(JSON.stringify({buildResult:r}))).catch(e=>{console.error(e);process.exitCode=1;});';
   const run=await runner(process.execPath,['-e',code,builderEntry,JSON.stringify(options)],{cwd:project,env:cleanEnv(),shell:false,maxBuffer:16*1024*1024});
   buildResult={stdout:run.stdout,stderr:run.stderr};
  }
  const result={kind:'vunemi-browser-lab-package',root,output,appId:'com.vunemi.browserlab',productName:'Vunemi Browser Lab',sourceManifestSha256:p.manifestSha256,sourceBundleSha256:createHash('sha256').update(before).digest('hex'),signing:'local-ad-hoc',liveAcceptance:false,buildResult};
  // Return is withheld until source checks in finally have passed.
  return result;
 }finally{
  if(JSON.stringify(await validate(root))!==JSON.stringify(p))throw Error('source provenance changed during packaging');
  if(await snapshot(bundle,io)!==before)throw Error('original source bundle changed during packaging');
 }
}
export function parseArgs(args){if(args.length!==4||args[0]!=='--root'||args[2]!=='--output')throw Error('Usage: node scripts/package-browser-lab.mjs --root ABS --output ABS');return {root:args[1],output:args[3]};}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 Promise.resolve().then(()=>packageLab(parseArgs(process.argv.slice(2)))).then(result=>console.log(JSON.stringify(result,null,2))).catch(e=>{console.error(e.message);process.exitCode=1;});
}
