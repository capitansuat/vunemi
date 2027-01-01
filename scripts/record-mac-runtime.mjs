// Record only the reviewed, locally built macOS runtime. Never fetch or modify source.
import {readFile, realpath, stat, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = await realpath(process.argv[2]);
const bytes = await readFile(new URL('../runtime/release-mac-arm64.json', import.meta.url));
const m = JSON.parse(bytes);
const sha = data => createHash('sha256').update(data).digest('hex');
const git = (dir,...args) => execFileSync('git',['-C',path.join(root,dir),...args],{encoding:'utf8'}).trim();
const electron = 'src/electron';
assert.equal(git(electron,'rev-parse','HEAD'),m.electron.commit);
assert.equal(git(electron,'rev-parse',m.electron.tag),m.electron.tagObject);
assert.equal(git(electron,'rev-parse',m.electron.tag+'^{}'),m.electron.commit);
assert.equal(git('src','rev-parse','HEAD'),m.chromium.patchedHead);
git('src','merge-base','--is-ancestor',m.chromium.baseCommit,'HEAD');
assert.equal(git('depot_tools','rev-parse','HEAD'),m.tooling.depotToolsCommit);
const version = (await readFile(path.join(root,'src/chrome/VERSION'),'utf8')).trim().split('\n').map(line=>line.split('=')[1]).join('.');
assert.equal(version,m.chromium.version);
const deps = await readFile(path.join(root,electron,'DEPS'),'utf8');
for (const [name,value] of [['node_version',m.tooling.nodeVersion],['chromium_version',version]]) {
  assert.equal(deps.split("'"+name+"':")[1]?.trim().split("'")[1],value,name);
}
const patch = fileURLToPath(new URL('../runtime/patches/electron45-mac.patch',import.meta.url));
const diff = await readFile(patch,'utf8');
assert.equal(sha(diff),m.patches[0].sha256);
git(electron,'apply','--reverse','--check',patch);
for (const [,file,blob] of diff.matchAll(/^diff --git a\/\S+ b\/(\S+)\n(?:new file mode \d+\n)?index [a-f0-9]+\.\.([a-f0-9]{40})/gm)) {
  assert.equal(git(electron,'hash-object',file),blob,file);
}
const argsText = 'import("'+m.gn.import+'")\n'+Object.entries(m.gn.args).map(([k,v])=>k+' = '+JSON.stringify(v)+'\n').join('');
assert.equal(await readFile(path.join(root,m.target.output,'args.gn'),'utf8'),argsText);
const artifacts = {};
for (const [key,sha256] of Object.entries(m.artifacts)) {
  const file=path.join(root,m.target[key]);
  assert.equal(execFileSync('shasum',['-a','256',file],{encoding:'utf8'}).split(' ')[0],sha256);
  artifacts[key]={path:file,bytes:(await stat(file)).size,sha256};
}
const record={schemaVersion:1,kind:'vunemi-source-electron',root,manifestSha256:sha(bytes),
  electron:{...m.electron,actualCommit:m.electron.commit},chromium:{...m.chromium,baseIsAncestor:true},
  components:[],target:m.target,tooling:m.tooling,patches:m.patches,gn:{...m.gn,argsText},artifacts};
await writeFile(path.join(root,'provenance.json'),JSON.stringify(record,null,2)+'\n',{flag:'wx'});
