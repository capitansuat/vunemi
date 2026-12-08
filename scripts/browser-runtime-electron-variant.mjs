import {readFile,realpath,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import {verifyAuthorizedPatchQueue} from './browser-runtime-patched-links.mjs';

const upstream='61f55c4ce540416b3e43f75f6c0f125d22e5e908';
// Never accept a queue path from a manifest, CLI option, or caller.
const queueDir=fileURLToPath(new URL('../runtime/patches/electron',import.meta.url));
const hex=(value,length)=>typeof value==='string'&&new RegExp(`^[a-f0-9]{${length}}$`).test(value);
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=detail=>{throw Error(`Electron source variant: ${detail}`);};
function variant(manifest){
 const v=manifest.electron.sourceVariant;
 if(v===undefined)return;
 if(!v || manifest.electron.commit!==upstream || v.upstreamCommit!==upstream
   || !hex(v.commit,40) || v.commit===upstream
   || !equal(Object.keys(v).sort(),['commit','patches','upstreamCommit'])
   || !Array.isArray(v.patches) || !v.patches.length
   || v.patches.some(p=>!p || !equal(Object.keys(p).sort(),['name','sha256'])
     || typeof p.name!=='string' || !/^[A-Za-z0-9_.-]+\.patch$/.test(p.name) || !hex(p.sha256,64))
   || new Set(v.patches.map(p=>p.name)).size!==v.patches.length)fail('unsupported declaration');
 return v;
}
export function electronRevision(manifest){return variant(manifest)?.commit??manifest.electron.commit;}
async function canonicalFile(file){
 if(await realpath(file)!==file || !(await lstat(file)).isFile())fail('noncanonical patch queue/file');
 return readFile(file);
}
// Launcher checks only immutable manifest/queue evidence, never the source tree.
export async function electronPatchProof(manifest){
 const v=variant(manifest);if(!v)return;
 if(await realpath(queueDir)!==queueDir || !(await lstat(queueDir)).isDirectory())fail('noncanonical patch directory');
 const queue=await canonicalFile(path.join(queueDir,'.patches'));
 if(!queue.equals(Buffer.from(v.patches.map(p=>p.name).join('\n')+'\n')))fail('queue differs from declaration');
 const patches=[];
 for(const p of v.patches){
  const bytes=await canonicalFile(path.join(queueDir,p.name));
  if(!bytes.length || digest(bytes)!==p.sha256)fail('patch hash mismatch');
  patches.push({name:p.name,sha256:p.sha256});
 }
 return {base:v.upstreamCommit,head:v.commit,queueDigest:digest(JSON.stringify(patches)),patches};
}
export async function validateElectronVariant({root,manifest,run}){
 const expected=await electronPatchProof(manifest);if(!expected)return;
 const directory=path.join(root,'src/electron');
 if(!path.isAbsolute(root) || await realpath(root)!==root || await realpath(directory)!==directory)fail('noncanonical source checkout');
 // Attest real objects, never a checkout's local replace-ref substitutions.
 const proofRun=(file,args,options)=>run(file,args,{...options,env:{...options.env,GIT_NO_REPLACE_OBJECTS:'1'}});
 const git=args=>proofRun('git',args,{cwd:directory,env:{GIT_OPTIONAL_LOCKS:'0'},shell:false});
 if((await git(['rev-parse','--show-toplevel'])).trim()!==directory)fail('wrong source toplevel');
 if((await git(['rev-parse','HEAD'])).trim()!==expected.head)fail('wrong HEAD');
 if(await git(['status','--porcelain','-z','--untracked-files=no','--ignore-submodules=none']))fail('tracked source changes');
 const observed=await verifyAuthorizedPatchQueue({directory,queueDir,base:expected.base,head:expected.head,run:proofRun,expectedCount:expected.patches.length});
 if(!equal(observed,expected) || !equal(await electronPatchProof(manifest),expected))fail('patch proof changed');
 if((await git(['rev-parse','HEAD'])).trim()!==expected.head)fail('wrong HEAD after proof');
 if(await git(['status','--porcelain','-z','--untracked-files=no','--ignore-submodules=none']))fail('tracked source changes after proof');
 return observed;
}
