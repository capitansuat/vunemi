import {electronRevision,electronPatchProof} from './browser-runtime-electron-variant.mjs';
import {readFile,realpath,stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {createRequire} from 'node:module';
import {isDeepStrictEqual as equal} from 'node:util';
const require=createRequire(import.meta.url);
export const {profilePath}=require('../runtime/lab/policy.cjs');
const manifestURL=new URL('../runtime/manifest.json',import.meta.url);
async function hash(file){const h=createHash('sha256');for await(const b of createReadStream(file))h.update(b);return h.digest('hex');}
export async function validate(root,{manifestFile=manifestURL}={}){
 if(!root||!path.isAbsolute(root)||await realpath(root)!==root)throw Error('canonical absolute root required');
 let p;try{p=JSON.parse(await readFile(path.join(root,'provenance.json'),'utf8'));}catch{throw Error('missing/malformed provenance');}
 const bytes=await readFile(manifestFile),m=JSON.parse(bytes);
 const check=(ok,label)=>{if(!ok)throw Error(`invalid provenance: ${label}`);};
 check(p.schemaVersion===1&&p.kind==='vunemi-source-electron'&&p.root===root,'identity');
 check(p.manifestSha256===createHash('sha256').update(bytes).digest('hex'),'manifest');
 const electronCommit=electronRevision(m),electronProof=await electronPatchProof(m);
 check(equal(p.electron,{...m.electron,actualCommit:electronCommit,...(electronProof?{patchProof:electronProof}:{})}),'electron');
 check(p.chromium?.version===m.chromium.version&&p.chromium?.baseCommit===m.chromium.baseCommit&&p.chromium?.baseIsAncestor===true&&/^[a-f0-9]{40}$/.test(p.chromium?.patchedHead),'chromium');
 check(equal(p.chromium?.sourceVariant,m.chromium.sourceVariant),'chromium.sourceVariant');
 const expectedComponents=m.componentVariants??[];
 check(Array.isArray(p.components)&&p.components.length===expectedComponents.length,'components');
 check(p.components.every((component,i)=>{
  if(!component||typeof component!=='object')return false;
  const {patchedHead,...fixed}=component;
  return typeof patchedHead==='string'&&/^[a-f0-9]{40}$/.test(patchedHead)&&equal(fixed,expectedComponents[i]);
 }),'components');
 check(equal(p.tooling,m.tooling)&&equal(p.target,m.target)&&equal(p.patches,m.patches),'target/tooling/patches');
 const argsText=`import("${m.gn.import}")\n`+Object.entries(m.gn.args).map(([k,v])=>`${k} = ${JSON.stringify(v)}\n`).join('');
 check(equal(p.gn,{...m.gn,argsText}),'gn');
 for(const key of ['executable','framework']){
  const a=p.artifacts?.[key],expected=path.join(root,m.target[key]);
  check(a?.path===expected,'artifact path');
  check(await realpath(expected)===expected,'artifact realpath');
  const s=await stat(expected);check(s.isFile()&&s.size>0&&s.size===a.bytes&&await hash(expected)===a.sha256,'artifact bytes/hash');
 }
 return p;
}
export async function launch({root,runner,manifestFile,platform=process.platform,arch=process.arch}={}){
 const p=await validate(root,{manifestFile});
 if(platform!=='darwin'||arch!=='arm64')throw Error('macOS ARM64 required');
 const env={...process.env};for(const k of Object.keys(env))if(/^(ELECTRON_|NODE_|VUNEMI_)/.test(k))delete env[k];
 const args=[fileURLToPath(new URL('../runtime/lab',import.meta.url))];
 if(runner)return runner(p.artifacts.executable.path,args,{env,shell:false,stdio:'ignore'});
 return new Promise((resolve,reject)=>{const child=spawn(p.artifacts.executable.path,args,{env,shell:false,stdio:'ignore'});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error(`Lab exited ${code}`)));});
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length!==4||process.argv[2]!=='--root'){console.error('Usage: node scripts/browser-lab.mjs --root ABSOLUTE_PATH');process.exitCode=1;}
 else launch({root:process.argv[3]}).catch(e=>{console.error(e.message);process.exitCode=1;});
}
