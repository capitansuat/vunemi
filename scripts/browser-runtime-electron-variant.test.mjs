import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,realpath,rm,copyFile,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const api=await import('./browser-runtime-electron-variant.mjs').catch(()=>({}));
const upstream='61f55c4ce540416b3e43f75f6c0f125d22e5e908';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const electron={url:'https://github.com/electron/electron',commit:upstream};
const descriptor=()=>({electron:{...electron,sourceVariant:{commit:'a'.repeat(40),upstreamCommit:upstream,patches:[{name:'native-auth.patch',sha256:'b'.repeat(64)}]}}});
test('baseline selects upstream without consulting a patch queue',async()=>{
 assert.equal(typeof api.electronRevision,'function');
 assert.equal(api.electronRevision({electron}),upstream);
 assert.equal(await api.electronPatchProof({electron}),undefined);
});
for(const fault of ['base','upstream pin','head','same head','path','digest','extra field','duplicate','empty','queue override'])test(`Electron variant declaration rejects ${fault}`,()=>{
 const m=descriptor(),v=m.electron.sourceVariant;
 if(fault==='base')v.upstreamCommit='0'.repeat(40);
 if(fault==='upstream pin')m.electron.commit=v.upstreamCommit='0'.repeat(40);
 if(fault==='head')v.commit='--help';
 if(fault==='same head')v.commit=upstream;
 if(fault==='path')v.patches[0].name='../outside.patch';
 if(fault==='digest')v.patches[0].sha256='bad';
 if(fault==='extra field')v.patches[0].unexpected=true;
 if(fault==='duplicate')v.patches.push({...v.patches[0]});
 if(fault==='empty')v.patches=[];
 if(fault==='queue override')v.queueDir='/tmp/arbitrary';
 assert.equal(typeof api.electronRevision,'function');
 assert.throws(()=>api.electronRevision(m),/Electron.*variant/i);
});

// Isolated module copy fixes its canonical queue to this disposable repository.
// Only the upstream object ID is mapped to a harmless local base; Git still
// performs real application, ancestry/parent and complete tree comparisons.
async function fixture(t){
 const root=await realpath(await mkdtemp(path.join(tmpdir(),'electron-variant-')));t.after(()=>rm(root,{recursive:true,force:true}));
 const repository=path.join(root,'tooling'),source=path.join(root,'build/src/electron'),queue=path.join(repository,'runtime/patches/electron');
 await mkdir(path.join(repository,'scripts'),{recursive:true});await mkdir(queue,{recursive:true});await mkdir(source,{recursive:true});
 for(const name of ['browser-runtime-electron-variant.mjs','browser-runtime-patched-links.mjs'])await copyFile(new URL(name,import.meta.url),path.join(repository,'scripts',name));
 const mod=await import(pathToFileURL(path.join(repository,'scripts/browser-runtime-electron-variant.mjs')));
 const exec=promisify(execFile),env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('GIT_')));
 Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_AUTHOR_NAME:'Harmless Fixture',GIT_AUTHOR_EMAIL:'fixture@invalid',GIT_COMMITTER_NAME:'Harmless Fixture',GIT_COMMITTER_EMAIL:'fixture@invalid'});
 const git=async(...args)=>(await exec('git',args,{cwd:source,env})).stdout;
 await git('init','-q','--template=');await writeFile(path.join(source,'harmless.txt'),'base\n');await git('add','.');await git('commit','-qm','base');const base=(await git('rev-parse','HEAD')).trim();
 await writeFile(path.join(source,'harmless.txt'),'native fixture\n');await git('commit','-qam','fixture patch');const head=(await git('rev-parse','HEAD')).trim();
 const patch=await git('format-patch','-1','--stdout','--no-signature');await writeFile(path.join(queue,'native-auth.patch'),patch);await writeFile(path.join(queue,'.patches'),'native-auth.patch\n');
 const manifest={electron:{...electron,sourceVariant:{commit:head,upstreamCommit:upstream,patches:[{name:'native-auth.patch',sha256:sha(patch)}]}}};
 const calls=[];
 const run=async(file,args,options)=>{
  calls.push({file,args,...options});
  const mapped=args.map(a=>a.replaceAll(upstream,base));
  const out=(await exec(file,mapped,{...options,env:{...env,...options.env}})).stdout;
  return args[0]==='rev-list'&&args.includes('--parents')?out.replaceAll(base,upstream):out;
 };
 return {mod,root:path.join(root,'build'),source,queue,manifest,git,run,calls,patch};
}
test('real harmless Git queue proves exact linear tree without touching source/index',async t=>{
 const f=await fixture(t),before=await readFile(path.join(f.source,'.git/index'));
 const proof=await f.mod.validateElectronVariant({root:f.root,manifest:f.manifest,run:f.run});
 assert.equal(proof.base,upstream);assert.equal(proof.head,f.manifest.electron.sourceVariant.commit);
 assert.deepEqual(proof.patches,f.manifest.electron.sourceVariant.patches);
 assert.equal(proof.queueDigest,sha(JSON.stringify(proof.patches)));
 assert.deepEqual(await readFile(path.join(f.source,'.git/index')),before);
 assert.equal(await readFile(path.join(f.source,'harmless.txt'),'utf8'),'native fixture\n');
 assert.ok(f.calls.filter(c=>c.args[0]==='apply').every(c=>c.env.GIT_INDEX_FILE&&c.args.includes('--cached')));
});
for(const fault of ['extra commit','dirty source','patch hash','queue text','queue extra','source tree','wrong HEAD','wrong parent','patch symlink','queue symlink'])test(`Electron proof rejects ${fault}`,async t=>{
 const f=await fixture(t),v=f.manifest.electron.sourceVariant;
 if(fault==='extra commit'){await f.git('commit','--allow-empty','-qm','extra');v.commit=(await f.git('rev-parse','HEAD')).trim();}
 if(fault==='dirty source')await writeFile(path.join(f.source,'harmless.txt'),'dirty\n');
 if(fault==='patch hash')await writeFile(path.join(f.queue,'native-auth.patch'),f.patch+'tampered\n');
 if(fault==='queue text')await writeFile(path.join(f.queue,'.patches'),'\nnative-auth.patch\n');
 if(fault==='queue extra')await writeFile(path.join(f.queue,'.patches'),'native-auth.patch\nother.patch\n');
 if(fault==='source tree'){await writeFile(path.join(f.source,'harmless.txt'),'unreviewed\n');await f.git('commit','--amend','-qam','unreviewed');v.commit=(await f.git('rev-parse','HEAD')).trim();}
 if(fault==='wrong HEAD')v.commit='a'.repeat(40);
 if(fault==='patch symlink'){await writeFile(path.join(f.queue,'outside'),f.patch);await rm(path.join(f.queue,'native-auth.patch'));await symlink('outside',path.join(f.queue,'native-auth.patch'));}
 if(fault==='queue symlink'){await writeFile(path.join(f.queue,'outside'),'native-auth.patch\n');await rm(path.join(f.queue,'.patches'));await symlink('outside',path.join(f.queue,'.patches'));}
 const run=fault==='wrong parent'?async(file,args,opts)=>args[0]==='rev-list'&&args.includes('--parents')?`${v.commit} ${'0'.repeat(40)}\n`:f.run(file,args,opts):f.run;
 await assert.rejects(f.mod.validateElectronVariant({root:f.root,manifest:f.manifest,run}));
});

test('Electron proof rejects a merge even when its tree matches the patch',async t=>{
 const f=await fixture(t),v=f.manifest.electron.sourceVariant;
 const base=(await f.git('rev-parse','HEAD^')).trim(),tree=(await f.git('rev-parse','HEAD^{tree}')).trim();
 // A two-parent object with an otherwise authorized tree must not pass.
 const merge=(await f.git('commit-tree',tree,'-p',base,'-p',v.commit,'-m','harmless merge')).trim();
 await f.git('reset','--hard',merge);v.commit=merge;
 await assert.rejects(f.mod.validateElectronVariant({root:f.root,manifest:f.manifest,run:f.run}));
});
test('Electron queue proof binds multiple patches in declared order',async t=>{
 const f=await fixture(t),v=f.manifest.electron.sourceVariant;
 await writeFile(path.join(f.source,'second.txt'),'second harmless change\n');await f.git('add','.');await f.git('commit','-qm','second');
 v.commit=(await f.git('rev-parse','HEAD')).trim();
 const patch=await f.git('format-patch','-1','--stdout','--no-signature');
 await writeFile(path.join(f.queue,'second.patch'),patch);v.patches.push({name:'second.patch',sha256:sha(patch)});
 await writeFile(path.join(f.queue,'.patches'),'native-auth.patch\nsecond.patch\n');
 assert.equal((await f.mod.validateElectronVariant({root:f.root,manifest:f.manifest,run:f.run})).patches.length,2);
 // Even a declaration changed to match reversed queue bytes cannot authorize
 // applying the second patch's tree to the first commit.
 v.patches.reverse();await writeFile(path.join(f.queue,'.patches'),'second.patch\nnative-auth.patch\n');
 await assert.rejects(f.mod.validateElectronVariant({root:f.root,manifest:f.manifest,run:f.run}),/tree mismatch/);
});
test('source symlink cannot redirect the canonical Electron checkout',async t=>{
 const f=await fixture(t),{rename}=await import('node:fs/promises');
 await rename(f.source,f.source+'-other');await symlink(f.source+'-other',f.source);
 await assert.rejects(f.mod.validateElectronVariant({root:f.root,manifest:f.manifest,run:f.run}),/noncanonical/);
});
test('source changed during proof is rejected before observation is returned',async t=>{
 const f=await fixture(t);let changed=false;
 const run=async(file,args,options)=>{
  const value=await f.run(file,args,options);
  if(args[0]==='write-tree'&&!changed){changed=true;await writeFile(path.join(f.source,'harmless.txt'),'concurrent dirty source\n');}
  return value;
 };
 await assert.rejects(f.mod.validateElectronVariant({root:f.root,manifest:f.manifest,run}),/tracked source changes/);
});

test('Git replace refs cannot disguise an unreviewed Electron commit tree',async t=>{
 const f=await fixture(t),v=f.manifest.electron.sourceVariant,reviewed=v.commit;
 await writeFile(path.join(f.source,'harmless.txt'),'unreviewed real tree\n');await f.git('commit','--amend','-qam','unreviewed tree');
 v.commit=(await f.git('rev-parse','HEAD')).trim();
 await f.git('replace',v.commit,reviewed);
 await f.git('reset','--hard',v.commit);
 await assert.rejects(f.mod.validateElectronVariant({root:f.root,manifest:f.manifest,run:f.run}));
});
