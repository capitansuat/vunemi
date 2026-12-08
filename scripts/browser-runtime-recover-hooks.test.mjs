import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as recovery from './browser-runtime-recover-hooks.mjs';
const exec = promisify(execFile);
const literal = "solutions = [{'name': 'src/electron', 'url': 'https://github.com/electron/electron', 'deps_file': 'DEPS', 'managed': False, 'custom_deps': {}, 'custom_vars': {}, 'safesync_url': ''}]\n\n";
const parseLiteral = async filename => {
 const {stdout}=await exec('python3',['-c',`import ast, json, pathlib, sys
module = ast.parse(pathlib.Path(sys.argv[1]).read_text())
assert len(module.body) == 1, 'config must contain exactly one assignment'
statement = module.body[0]
assert isinstance(statement, ast.Assign) and len(statement.targets) == 1
assert isinstance(statement.targets[0], ast.Name) and statement.targets[0].id == 'solutions'
print(json.dumps(ast.literal_eval(statement.value)))`,filename]);
 return JSON.parse(stdout);
};
for (const fails of [false, true]) test(`alternate hooks preserve original config on ${fails ? 'failure' : 'success'}`, async t => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'harmless-hooks-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const original = Buffer.from(literal);
  await writeFile(path.join(root, '.gclient'), original);
  await writeFile(path.join(root, '.gclient_entries'), 'entries = {}\n');
  let invoked = false;
  assert.equal(typeof recovery.runRemainingHooks, 'function');
  const operation = recovery.runRemainingHooks({ root, original, runhooks: async name => {
    invoked = true;
    assert.deepEqual(await readFile(path.join(root, '.gclient')), original);
    assert.equal(path.basename(name), name);
    assert.equal(await readFile(path.join(root, name + '_entries'), 'utf8'), 'entries = {}\n');
    const config = await readFile(path.join(root, name), 'utf8');
    const solutions=await parseLiteral(path.join(root,name));
    assert.deepEqual(solutions,[{...JSON.parse((await exec('python3',['-c','import ast,json,sys; print(json.dumps(ast.literal_eval(ast.parse(sys.argv[1]).body[0].value)))',literal])).stdout)[0],custom_hooks:[{name:'patch_chromium'}]}]);
    assert.deepEqual(Object.keys(solutions[0].custom_hooks[0]),['name']);
    if (fails) throw new Error('remaining hook failed');
  }});
  if (fails) await assert.rejects(operation, /remaining hook failed/); else await operation;
  assert.equal(invoked, true);
  assert.deepEqual(await readFile(path.join(root, '.gclient')), original);
  assert.equal(await readFile(path.join(root, '.gclient_entries'), 'utf8'), 'entries = {}\n');
  assert.deepEqual((await readdir(root)).filter(n => n.startsWith('.browser-runtime-recover-hooks-')), []);
});

for (const during of [false,true]) test(`unexpected config edits ${during?'during':'before'} hooks are not overwritten`,async t=>{
 const root=await realpath(await mkdtemp(path.join(os.tmpdir(),'harmless-edit-')));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const file=path.join(root,'.gclient'),original=Buffer.from(literal);
 await writeFile(file,during?original:'other\n');await writeFile(path.join(root,'.gclient_entries'),'entries = {}\n');let invoked=false;
 await assert.rejects(recovery.runRemainingHooks({root,original,runhooks:async()=>{invoked=true;await writeFile(file,'other\n');}}),/concurrent unexpected/);
 assert.equal(invoked,during);assert.equal(await readFile(file,'utf8'),'other\n');
 assert.deepEqual((await readdir(root)).filter(n=>n.startsWith('.browser-runtime-recover-hooks-')),[]);
});

for(const fault of ['none','platform','own-git','nonempty','wrong-root','wrong-link','wrong-index','wrong-condition']) test(`Fontconfig exclusion ${fault}`,async t=>{
 const {mkdir}=await import('node:fs/promises');
 const root=await realpath(await mkdtemp(path.join(os.tmpdir(),'harmless-fontconfig-')));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const src=path.join(root,'src'),font='third_party/fontconfig/src',directory=path.join(src,font),base='b707078e6e8bb6fd115e2080e69b3194c05e4f1c';
 await mkdir(directory,{recursive:true});
 await writeFile(path.join(src,'DEPS'),`deps = {'src/${font}': {'url': 'https://example.invalid/@${base}', 'condition': '${fault==='wrong-condition'?'checkout_mac':'checkout_linux'}'}}`);
 if(fault==='own-git')await mkdir(path.join(directory,'.git'));
 if(fault==='nonempty')await writeFile(path.join(directory,'unexpected'),'text');
 const git=async(cwd,args)=>args[0]==='rev-parse'?(fault==='wrong-root'?directory:src)+'\n':args[0]==='ls-tree'?`160000 commit ${fault==='wrong-link'?'0'.repeat(40):base}\t${font}\0`:`160000 ${fault==='wrong-index'?'0'.repeat(40):base} 0\t${font}\0`;
 const op=recovery.validateFontconfigExclusion({root,git,platform:fault==='platform'?'linux':'darwin'});
 if(fault==='none')assert.equal((await op).applicable,false);else await assert.rejects(op);
});

test('in-progress Git operation is rejected without deleting it',async t=>{
 const {mkdir}=await import('node:fs/promises');
 const root=await realpath(await mkdtemp(path.join(os.tmpdir(),'harmless-gitop-')));
 t.after(()=>rm(root,{recursive:true,force:true}));
 await mkdir(path.join(root,'.git/rebase-apply'),{recursive:true});
 await writeFile(path.join(root,'.git/rebase-apply/keep'),'keep');
 await assert.rejects(recovery.assertNoGitOperation(root,async(cwd,args)=>`.git/${args.at(-1)}\n`),/in-progress/);
 assert.equal(await readFile(path.join(root,'.git/rebase-apply/keep'),'utf8'),'keep');
});

test('alternate cache changes cannot contaminate the real cache and unrelated files survive cleanup',async t=>{
 const root=await realpath(await mkdtemp(path.join(os.tmpdir(),'harmless-altcache-')));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const original=Buffer.from(literal);
 await writeFile(path.join(root,'.gclient'),original);
 await writeFile(path.join(root,'.gclient_entries'),'verified entries\n');
 const unrelated='.browser-runtime-recover-hooks-existing';
 await writeFile(path.join(root,unrelated),'keep');
 await recovery.runRemainingHooks({root,original,runhooks:async name=>{
  await writeFile(path.join(root,name+'_entries'),'gclient updated alternate cache\n');
  assert.equal(await readFile(path.join(root,'.gclient_entries'),'utf8'),'verified entries\n');
 }});
 assert.deepEqual(await readFile(path.join(root,'.gclient')),original);
 assert.equal(await readFile(path.join(root,'.gclient_entries'),'utf8'),'verified entries\n');
 assert.equal(await readFile(path.join(root,unrelated),'utf8'),'keep');
 assert.deepEqual((await readdir(root)).filter(n=>n.startsWith('.browser-runtime-recover-hooks-')),[unrelated]);
});

test('missing verified entries cache prevents runhooks without altering config',async t=>{
 const root=await realpath(await mkdtemp(path.join(os.tmpdir(),'harmless-noentries-')));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const original=Buffer.from(literal);await writeFile(path.join(root,'.gclient'),original);
 let invoked=false;
 await assert.rejects(recovery.runRemainingHooks({root,original,runhooks:async()=>{invoked=true;}}),/ENOENT/);
 assert.equal(invoked,false);assert.deepEqual(await readFile(path.join(root,'.gclient')),original);
});

const parserDirectory=process.env.BROWSER_RUNTIME_PINNED_GCLIENT_EVAL_DIR;
test('real pinned ParseLocalConfig accepts generated literal and rejects obsolete subscript/duplicate assignments', {skip:!parserDirectory}, async t=>{
 const root=await realpath(await mkdtemp(path.join(os.tmpdir(),'harmless-real-parser-')));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const original=Buffer.from(literal);
 await writeFile(path.join(root,'.gclient'),original);await writeFile(path.join(root,'.gclient_entries'),'entries = {}\n');
 await recovery.runRemainingHooks({root,original,runhooks:async name=>{
  const {stdout}=await exec('python3',['-c',`import gclient_eval, json, pathlib, sys
original = pathlib.Path(sys.argv[1]).read_text()
for invalid in [original + "solutions[0]['custom_hooks'] = [{'name': 'patch_chromium'}]\\n", original + "solutions = []\\n"]:
 try:
  gclient_eval.ParseLocalConfig(invalid, '.gclient')
 except Exception as error:
  assert 'invalid assignment' in str(error), str(error)
 else:
  raise AssertionError('obsolete config unexpectedly accepted')
expected = gclient_eval.ParseLocalConfig(original, '.gclient')
expected['solutions'][0]['custom_hooks'] = [{'name': 'patch_chromium'}]
actual = gclient_eval.ParseLocalConfig(pathlib.Path(sys.argv[2]).read_text(), sys.argv[2])
assert actual == expected, (actual, expected)
print(json.dumps(actual))`,path.join(root,'.gclient'),path.join(root,name)],{env:{...process.env,PYTHONPATH:parserDirectory}});
  assert.deepEqual(JSON.parse(stdout).solutions[0].custom_hooks,[{name:'patch_chromium'}]);
 }});
 assert.deepEqual(await readFile(path.join(root,'.gclient')),original);
 assert.equal(await readFile(path.join(root,'.gclient_entries'),'utf8'),'entries = {}\n');
 assert.deepEqual((await readdir(root)).filter(n=>n.startsWith('.browser-runtime-recover-hooks-')),[]);
});
