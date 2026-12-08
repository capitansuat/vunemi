import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, writeFile, readFile, rm, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { validatePatchedGitlinks } from './browser-runtime-patched-links.mjs';
const exec = promisify(execFile);
async function fixture(t) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'harmless-links-')));
  t.after(() => rm(root, {recursive:true,force:true}));
  const src=path.join(root,'src'), child=path.join(src,'v8'), electron=path.join(src,'electron'), queue=path.join(electron,'patches/v8');
  await mkdir(child,{recursive:true}); await mkdir(queue,{recursive:true}); await mkdir(path.join(electron,'script/lib'),{recursive:true});
  const calls=[];
  const env={...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_AUTHOR_NAME:'Fixture',GIT_AUTHOR_EMAIL:'fixture@example.invalid',GIT_COMMITTER_NAME:'Fixture',GIT_COMMITTER_EMAIL:'fixture@example.invalid'};
  const run=async(file,args,options)=>{calls.push({file,args,...options});return (await exec(file,args,{...options,env:{...options.env,...env},maxBuffer:1024*1024})).stdout;};
  const git=(cwd,...args)=>run('git',args,{cwd,shell:false,env});
  for(const cwd of [src,child]) await git(cwd,'init','-q');
  await writeFile(path.join(child,'a.txt'),'base\n');await git(child,'add','.');await git(child,'commit','-qm','base');
  const base=(await git(child,'rev-parse','HEAD')).trim();
  await writeFile(path.join(src,'ordinary.txt'),'ordinary\n');await git(src,'add','ordinary.txt','v8');await git(src,'commit','-qm','parent pins base');
  await writeFile(path.join(child,'a.txt'),'first\n');await git(child,'commit','-qam','first');
  const first=(await git(child,'rev-parse','HEAD')).trim();
  const patch1=await git(child,'format-patch','-1','--stdout','--no-signature');
  await writeFile(path.join(child,'b.txt'),'second\n');await git(child,'add','.');await git(child,'commit','-qm','second');
  const patch2=await git(child,'format-patch','-1','--stdout','--no-signature');
  const head=(await git(child,'rev-parse','HEAD')).trim();
  // Reproduce import_patches rather than retaining the commits used to export.
  await git(child,'reset','--hard',base);
  const ref='refs/patches/upstream-head-'+createHash('md5').update(path.join(electron,'script/lib')).digest('hex').slice(0,8);
  await git(child,'update-ref',ref,base);await git(child,'update-ref','refs/patches/upstream-head',base);
  await writeFile(path.join(queue,'one.patch'),patch1);await writeFile(path.join(queue,'two.patch'),patch2);
  await git(child,'am',path.join(queue,'one.patch'),path.join(queue,'two.patch'));
  await writeFile(path.join(queue,'.patches'),'one.patch\ntwo.patch\n');
  await writeFile(path.join(electron,'patches/config.json'),JSON.stringify([{repo:'src/v8',patch_dir:'src/electron/patches/v8'}]));
  await writeFile(path.join(electron,'script/lib/git.py'),"_LEGACY_UPSTREAM_HEAD = 'refs/patches/upstream-head'\nUPSTREAM_HEAD = (_LEGACY_UPSTREAM_HEAD + '-' + hashlib.md5(SCRIPT_DIR.encode()).hexdigest()[:8])\n");
  return {root,src,child,electron,queue,run,git,base,first,head,ref,calls,validate:()=>validatePatchedGitlinks({root,manifest:{},run})};
}
test('clean root returns without consulting patch configuration',async()=>{
 const calls=[];assert.deepEqual(await validatePatchedGitlinks({root:'/absent',manifest:{},run:async(...args)=>{calls.push(args);return '';}}),[]);assert.equal(calls.length,1);
 assert.ok(calls[0][1].includes('--ignore-submodules=none'));assert.ok(calls[0][1].includes('-z'));
});
test('real git am leaves parent M; exact cached trees accepted without mutating real index or worktree',async t=>{
 const f=await fixture(t);assert.equal(await f.git(f.src,'status','--porcelain','-z','--untracked-files=no','--ignore-submodules=none'),' M v8\0');
 const index=await readFile(path.join(f.child,'.git/index'));const content=await readFile(path.join(f.child,'a.txt'));
 const result=await f.validate();assert.equal(result.length,1);assert.equal(result[0].base,f.base);assert.equal(result[0].upstreamRef,f.ref);assert.match(result[0].queueDigest,/^[a-f0-9]{64}$/);assert.equal(result[0].patches.length,2);assert.match(result[0].patches[0].sha256,/^[a-f0-9]{64}$/);
 assert.deepEqual(await readFile(path.join(f.child,'.git/index')),index);assert.deepEqual(await readFile(path.join(f.child,'a.txt')),content);
 const apply=f.calls.filter(c=>c.args[0]==='apply');assert.equal(apply.length,2);assert.ok(apply.every(c=>c.env.GIT_INDEX_FILE&&c.args.includes('--cached')&&c.shell===false));
 await assert.rejects(readFile(apply[0].env.GIT_INDEX_FILE));
});
for (const fault of ['ordinary','staged-file','staged-link','unknown','dirty-child','staged-child','wrong-base','wrong-specific-with-valid-legacy','extra','reordered','tree-mismatch','missing-queue','empty-queue','merge','nested-dirty']) test(`reject ${fault}`,async t=>{
 const f=await fixture(t);
 if(fault==='ordinary'||fault==='staged-file'){await writeFile(path.join(f.src,'ordinary.txt'),'changed\n');if(fault==='staged-file')await f.git(f.src,'add','ordinary.txt');}
 if(fault==='staged-link')await f.git(f.src,'add','v8');
 if(fault==='unknown')await writeFile(path.join(f.electron,'patches/config.json'),'[]');
 if(fault==='dirty-child'||fault==='staged-child'){await writeFile(path.join(f.child,'a.txt'),'dirty\n');if(fault==='staged-child')await f.git(f.child,'add','a.txt');}
 if(fault==='wrong-base'||fault==='wrong-specific-with-valid-legacy'){await f.git(f.child,'update-ref',f.ref,'HEAD');if(fault==='wrong-base')await f.git(f.child,'update-ref','refs/patches/upstream-head','HEAD');}
 if(fault==='extra')await f.git(f.child,'commit','--allow-empty','-qm','unauthorized');
 if(fault==='reordered')await writeFile(path.join(f.queue,'.patches'),'two.patch\none.patch\n');
 if(fault==='tree-mismatch')await writeFile(path.join(f.queue,'one.patch'),(await readFile(path.join(f.queue,'one.patch'),'utf8')).replace('+first','+forged'));
 if(fault==='missing-queue')await rm(path.join(f.queue,'.patches'));
 if(fault==='empty-queue')await writeFile(path.join(f.queue,'.patches'),'');
 if(fault==='merge') {await f.git(f.child,'checkout','-qb','side',f.base);await f.git(f.child,'commit','--allow-empty','-qm','side');await f.git(f.child,'checkout','-');await f.git(f.child,'merge','--no-ff','-m','merge','side');}
 if(fault==='nested-dirty') {const original=f.run;f.run=async(file,args,options)=>options.cwd===f.child&&args[0]==='status'?' M nested\0':original(file,args,options);}
 await assert.rejects(validatePatchedGitlinks({root:f.root,manifest:{},run:f.run}));
 const temporary=f.calls.find(c=>c.args[0]==='read-tree')?.env.GIT_INDEX_FILE;if(temporary)await assert.rejects(readFile(temporary));
});
test('missing specific ref falls back only to root-bound legacy base',async t=>{const f=await fixture(t);await f.git(f.child,'update-ref','-d',f.ref);assert.equal((await f.validate())[0].upstreamRef,'refs/patches/upstream-head');});
test('clean check repeated on each validation',async t=>{const f=await fixture(t);await f.validate();await writeFile(path.join(f.child,'a.txt'),'dirty\n');await assert.rejects(f.validate(),/dirty child/);});

test('shared queue proof uses explicit immutable base without consulting upstream refs', async t => {
 const f=await fixture(t);
 const {verifyAuthorizedPatchQueue}=await import('./browser-runtime-patched-links.mjs');
 await f.git(f.child,'update-ref',f.ref,'HEAD');
 const head=(await f.git(f.child,'rev-parse','HEAD')).trim();
 const verify=()=>verifyAuthorizedPatchQueue({directory:f.child,queueDir:f.queue,base:f.base,head,run:f.run,expectedCount:2});
 const before=f.calls.length;
 assert.equal((await verify()).patches.length,2);
 assert.ok(!f.calls.slice(before).some(c=>c.args[0]==='for-each-ref'));
 await assert.rejects(verifyAuthorizedPatchQueue({directory:f.child,queueDir:f.queue,base:f.base,head:f.first,run:f.run,expectedCount:2}),/count differs/);
 await writeFile(path.join(f.queue,'one.patch'),(await readFile(path.join(f.queue,'one.patch'),'utf8')).replace('+first','+wrong'));
 await assert.rejects(verify(),/tree mismatch/);
});
