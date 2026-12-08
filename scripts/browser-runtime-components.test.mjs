import test from 'node:test';
import assert from 'node:assert/strict';
const api = await import('./browser-runtime-components.mjs').catch(() => ({}));
export function componentFixture(current = false) {
 const variants=[
  {
    "id": "omit-quarantined-ots-font-fixtures",
    "repoPath": "src/third_party/ots/src",
    "upstreamCommit": "46bea9879127d0ff1c6601b078e2ce98e83fcd33",
    "commit": "67e8e0445d6f85fdf12a3b786fe3608cbc3bee0f",
    "deleted": [
      "tests/fonts/bad/7c8eefff708b374fffbce135ba28a4565766e560.otf",
      "tests/fonts/bad/8edb1c6072ff63478456cc93601b77b0eb3432e7.otf",
      "tests/fonts/bad/bd5ee794425c2809f262b4bc6e3c0b33008fca73.otf"
    ],
    "textEdits": [
      {
        "path": "tests/meson.build",
        "beforeBlob": "30b53b318c09b92c59323f17a629c6aba8c71f06",
        "afterBlob": "51fe821acf09a3f77ccedd75bdde998fe6497ace",
        "removedText": "  'fonts/bad/7c8eefff708b374fffbce135ba28a4565766e560.otf',\n"
      },
      {
        "path": "tests/meson.build",
        "beforeBlob": "30b53b318c09b92c59323f17a629c6aba8c71f06",
        "afterBlob": "51fe821acf09a3f77ccedd75bdde998fe6497ace",
        "removedText": "  'fonts/bad/8edb1c6072ff63478456cc93601b77b0eb3432e7.otf',\n"
      },
      {
        "path": "tests/meson.build",
        "beforeBlob": "30b53b318c09b92c59323f17a629c6aba8c71f06",
        "afterBlob": "51fe821acf09a3f77ccedd75bdde998fe6497ace",
        "removedText": "  'fonts/bad/bd5ee794425c2809f262b4bc6e3c0b33008fca73.otf',\n"
      }
    ],
    "commitMetadata": {
      "authorName": "Vunemi Runtime Build",
      "authorEmail": "runtime-build@vunemi.invalid",
      "date": "2026-12-07T00:00:00Z",
      "message": "Vunemi: omit-quarantined-ots-font-fixtures\n\nExclude AVG-quarantined font regression samples and their test-list entries; runtime sanitizer unchanged. AVG protection remains enabled.\n"
    },
    "reason": "Exclude AVG-quarantined font regression samples and their test-list entries; runtime sanitizer unchanged"
  },
  {
    "id": "omit-quarantined-pdfium-fixture",
    "repoPath": "src/third_party/pdfium",
    "upstreamCommit": "8f3e90282ef137adf7d380079c3178b24407104a",
    "commit": "f4854c8924dc34bc090ad46df1f8f16a7e39cb33",
    "deleted": [
      "testing/resources/get_page_aaction.pdf"
    ],
    "textEdits": [
      {
        "path": "fpdfsdk/fpdf_doc_embeddertest.cpp",
        "beforeBlob": "12799e3ea094c8c97202233e61a83d31a0d69888",
        "afterBlob": "5c34e7c1bb6a2cf20671defbaf6d5a2d7583f373",
        "removedText": "TEST_F(FPDFDocEmbedderTest, GetPageAAction) {\n  ASSERT_TRUE(OpenDocument(\"get_page_aaction.pdf\"));\n  ScopedPage page = LoadScopedPage(0);\n  EXPECT_TRUE(page);\n\n  EXPECT_FALSE(FPDF_GetPageAAction(nullptr, FPDFPAGE_AACTION_OPEN));\n  EXPECT_FALSE(FPDF_GetPageAAction(page.get(), FPDFPAGE_AACTION_CLOSE));\n  EXPECT_FALSE(FPDF_GetPageAAction(page.get(), -1));\n  EXPECT_FALSE(FPDF_GetPageAAction(page.get(), 999));\n\n  FPDF_ACTION action = FPDF_GetPageAAction(page.get(), FPDFPAGE_AACTION_OPEN);\n  EXPECT_EQ(static_cast<unsigned long>(PDFACTION_EMBEDDEDGOTO),\n            FPDFAction_GetType(action));\n\n  const char kExpectedResult[] = \"\\\\\\\\127.0.0.1\\\\c$\\\\Program Files\\\\test.exe\";\n  const unsigned long kExpectedLength = sizeof(kExpectedResult);\n  char buf[1024];\n\n  unsigned long bufsize = FPDFAction_GetFilePath(action, nullptr, 0);\n  EXPECT_EQ(kExpectedLength, bufsize);\n  EXPECT_EQ(kExpectedLength, FPDFAction_GetFilePath(action, buf, bufsize));\n  EXPECT_STREQ(kExpectedResult, buf);\n\n  ScopedPage page1 = LoadScopedPage(1);\n\n  EXPECT_TRUE(page1.get());\n  EXPECT_FALSE(FPDF_GetPageAAction(page1.get(), -1));\n}\n\n"
      }
    ],
    "commitMetadata": {
      "authorName": "Vunemi Runtime Build",
      "authorEmail": "runtime-build@vunemi.invalid",
      "date": "2026-12-07T00:00:00Z",
      "message": "Vunemi: omit-quarantined-pdfium-fixture\n\nExclude AVG-quarantined PDF fixture and its embedder regression; runtime PDF engine unchanged. AVG protection remains enabled.\n"
    },
    "reason": "Exclude AVG-quarantined PDF fixture and its embedder regression; runtime PDF engine unchanged"
  }
];
 if (current) variants.push({
  "id": "omit-quarantined-v8-regression-fixture",
  "repoPath": "src/v8",
  "upstreamCommit": "fedd021b538607860f9c56e5c193ad8dcd4f2bb1",
  "commit": "c82289f00d96c225fedf2a4ecdb26d362161d4c3",
  "deleted": [
    "test/mjsunit/regress/regress-crbug-808192.js"
  ],
  "textEdits": [
    {
      "path": "test/mjsunit/mjsunit.status",
      "beforeBlob": "b5e69bf4c97ab874ab03b8542955444bb529bb8f",
      "afterBlob": "eba74ca76bb6c801f2996492accedaabebecf9cf",
      "removedText": "  'regress/regress-crbug-808192': [PASS, SLOW, NO_VARIANTS, ['arch not in (ia32, x64)', SKIP], ['tsan', SKIP]],\n"
    },
    {
      "path": "test/mjsunit/mjsunit.status",
      "beforeBlob": "b5e69bf4c97ab874ab03b8542955444bb529bb8f",
      "afterBlob": "eba74ca76bb6c801f2996492accedaabebecf9cf",
      "removedText": "  'regress/regress-crbug-808192': [SKIP],\n",
      "occurrences": 2
    }
  ],
  "commitMetadata": {
    "authorName": "Vunemi Runtime Build",
    "authorEmail": "runtime-build@vunemi.invalid",
    "date": "2026-12-07T00:00:00Z",
    "message": "Vunemi: omit-quarantined-v8-regression-fixture\n\nExclude AVG-quarantined V8 regression fixture and status entries; runtime JavaScript engine unchanged. AVG protection remains enabled.\n"
  },
  "reason": "Exclude AVG-quarantined V8 regression fixture and status entries; runtime JavaScript engine unchanged"
});
 const calls=[];
 const run=async(repo,args)=>{
 calls.push({repo,args});const v=variants.find(v=>v.repoPath===repo);assert.ok(v);
 if(args[0]==='rev-list')return `${v.commit} ${v.upstreamCommit}\n`;
 if(args[0]==='status'||args[0]==='merge-base')return '';
 if(args[0]==='rev-parse')return '9'.repeat(40)+'\n';
 if(args[0]==='diff-tree')return [...v.deleted.flatMap(p=>['D',p]),'M',v.textEdits[0].path,''].join('\0');
 if(args[0]==='ls-tree'){if(args.includes('--name-only'))return '';const e=v.textEdits[0];return `100644 blob ${args[2]===v.upstreamCommit?e.beforeBlob:e.afterBlob}\t${e.path}\0`;}
 if(args[0]==='show'){if(args.includes('--no-patch')){const m=v.commitMetadata;return [m.authorName,m.authorEmail,m.date,m.authorName,m.authorEmail,m.date,m.message].join('\0');}assert.ok(args[1].endsWith(':'+v.textEdits[0].path),'text-only reads');return args[1].startsWith(v.upstreamCommit+':')?'prefix\n'+v.textEdits.map(e=>e.removedText.repeat(e.occurrences ?? 1)+'keep\n').join(''):'prefix\n'+'keep\n'.repeat(v.textEdits.length);}
 assert.fail(`unexpected ${args}`);
 };
 return {manifest:{componentVariants:variants},variants,calls,run};
}
test('component API exists',()=>{assert.equal(typeof api.componentRevisionArgs,'function');assert.equal(typeof api.validateComponentVariants,'function');});
test('absent registry leaves baseline unchanged',async()=>{assert.deepEqual(api.componentRevisionArgs({}),[]);assert.deepEqual(await api.validateComponentVariants({},()=>assert.fail('git')),[]);});
test('pins both components; grouped removals accept patched descendant',async()=>{const f=componentFixture();assert.deepEqual(api.componentRevisionArgs(f.manifest),['--revision','src/third_party/ots/src@'+'67e8e0445d6f85fdf12a3b786fe3608cbc3bee0f','--revision','src/third_party/pdfium@'+'f4854c8924dc34bc090ad46df1f8f16a7e39cb33']);assert.deepEqual(await api.validateComponentVariants(f.manifest,f.run),f.variants.map(v=>({...v,patchedHead:'9'.repeat(40)})));});
for(const [name,mutate] of [
 ['repo',f=>f.variants[0].repoPath='src/runtime'],['base',f=>f.variants[0].upstreamCommit='0'.repeat(40)],['deletion',f=>f.variants[0].deleted.push('runtime.cc')],['runtime edit',f=>f.variants[1].textEdits[0].path='runtime.cc'],['duplicate',f=>f.variants[1]=structuredClone(f.variants[0])],['partial',f=>f.variants.pop()],['extra field',f=>f.variants[0].unexpected=true],['date',f=>f.variants[0].commitMetadata.date='2026-12-07T01:00:00+01:00'],['inconsistent blobs',f=>f.variants[0].textEdits[1].afterBlob='0'.repeat(40)],['empty removal',f=>f.variants[0].textEdits[0].removedText='']
])test(`reject declaration ${name}`,()=>{const f=componentFixture();mutate(f);assert.throws(()=>api.componentRevisionArgs(f.manifest),/component/i);});
for(const [name,command,replacement] of [['parent','rev-list','bad'],['dirty','status',' M tests/meson.build\n'],['extra delta','diff-tree','M\0runtime.cc\0'],['mode','ls-tree','100755 blob '+'c'.repeat(40)+'\ttests/meson.build\0'],['metadata','show','bad'],['head','rev-parse','bad']])test(`reject observed ${name}`,async()=>{const f=componentFixture();await assert.rejects(api.validateComponentVariants(f.manifest,(repo,args)=>args[0]===command?replacement:f.run(repo,args)));});
test('reject reintroduced deleted paths',async()=>{const f=componentFixture();await assert.rejects(api.validateComponentVariants(f.manifest,(repo,args)=>args.includes('--name-only')?'reintroduced\0':f.run(repo,args)));});
test('reject unrelated HEAD',async()=>{const f=componentFixture();await assert.rejects(api.validateComponentVariants(f.manifest,(repo,args)=>{if(args[0]==='merge-base')throw Error('not ancestor');return f.run(repo,args);}));});
test('reject extra text change',async()=>{const f=componentFixture();await assert.rejects(api.validateComponentVariants(f.manifest,(repo,args)=>args[0]==='show'&&!args.includes('--no-patch')&&args[1].startsWith('67e8e0445d6f85fdf12a3b786fe3608cbc3bee0f'+':')?'wrong\n':f.run(repo,args)));});

for (const authorDate of ['2026-12-07T00:00:00Z','2026-12-07T00:00:00+00:00']) {
 for (const committerDate of ['2026-12-07T00:00:00Z','2026-12-07T00:00:00+00:00']) {
  test(`component UTC spellings ${authorDate} / ${committerDate}`,async()=>{
   const f=componentFixture();await api.validateComponentVariants(f.manifest,async(repo,args)=>{
    const value=await f.run(repo,args);if(args[0]!=='show'||!args.includes('--no-patch'))return value;
    const fields=value.split('\0');fields[2]=authorDate;fields[5]=committerDate;return fields.join('\0');
   });
  });
 }
}
for (const [name,change] of [
 ['merge parent',(value,args)=>args[0]==='rev-list'?value.trim()+' '+'0'.repeat(40):value],
 ['before blob',(value,args)=>args[0]==='ls-tree'&&!args.includes('--name-only')&&args[2]==='46bea9879127d0ff1c6601b078e2ce98e83fcd33'?value.replace(/[a-f0-9]{40}/,'0'.repeat(40)):value],
 ['after blob',(value,args)=>args[0]==='ls-tree'&&!args.includes('--name-only')&&args[2]==='67e8e0445d6f85fdf12a3b786fe3608cbc3bee0f'?value.replace(/[a-f0-9]{40}/,'0'.repeat(40)):value],
 ['duplicate removal',(value,args)=>args[0]==='show'&&args[1]==='46bea9879127d0ff1c6601b078e2ce98e83fcd33:tests/meson.build'?value+"  'fonts/bad/7c8eefff708b374fffbce135ba28a4565766e560.otf',\n":value],
 ['nonexact UTC',(value,args)=>args[0]==='show'&&args.includes('--no-patch')?value.replace('2026-12-07T00:00:00Z','2026-12-07T01:00:00+01:00'):value],
 ['missing removal',(value,args)=>args[0]==='show'&&args[1]==='46bea9879127d0ff1c6601b078e2ce98e83fcd33:tests/meson.build'?'prefix\n':value]
])test(`reject component ${name}`,async()=>{const f=componentFixture();await assert.rejects(api.validateComponentVariants(f.manifest,async(repo,args)=>change(await f.run(repo,args),args)));});

test('component metadata accepts installed Git output from an empty harmless repository',async t=>{
 const {mkdtemp,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');const {spawnSync}=await import('node:child_process');
 const directory=await mkdtemp(join(tmpdir(),'component-metadata-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const f=componentFixture(),meta=f.variants[0].commitMetadata;
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith('GIT_')));
 Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_AUTHOR_NAME:meta.authorName,GIT_AUTHOR_EMAIL:meta.authorEmail,GIT_COMMITTER_NAME:meta.authorName,GIT_COMMITTER_EMAIL:meta.authorEmail,GIT_AUTHOR_DATE:meta.date,GIT_COMMITTER_DATE:meta.date});
 const git=(args,input)=>{const result=spawnSync('git',args,{cwd:directory,env,input,encoding:'utf8'});assert.ifError(result.error);assert.equal(result.status,0,result.stderr);return result.stdout;};
 git(['init','--bare','--template=']);const tree=git(['mktree'],'').trim();
 const commits=new Map(f.variants.map(v=>[v.repoPath,git(['commit-tree',tree],v.commitMetadata.message).trim()]));
 await api.validateComponentVariants(f.manifest,(repo,args)=>args[0]==='show'&&args.includes('--no-patch')?git([...args.slice(0,-1),commits.get(repo)]):f.run(repo,args));
});

for (const occurrences of [0, -1, 1, 2, 3, 1.5, "2", null]) {
 test(`reject forged occurrence declaration ${JSON.stringify(occurrences)}`, () => {
  const f = componentFixture();
  f.variants[0].textEdits[0].occurrences = occurrences;
  assert.throws(() => api.componentRevisionArgs(f.manifest), /component/i);
 });
}

test('current three-component profile pins V8 and removes exactly three status entries', async () => {
 const f = componentFixture(true);
 assert.deepEqual(api.componentRevisionArgs(f.manifest).slice(-2), ['--revision', `src/v8@${f.variants[2].commit}`]);
 assert.deepEqual(await api.validateComponentVariants(f.manifest, f.run), f.variants.map(v=>({...v,patchedHead:'9'.repeat(40)})));
 assert.ok(f.calls.filter(c=>c.repo==='src/v8' && c.args[0]==='show' && !c.args.includes('--no-patch')).every(c=>c.args[1].endsWith(':test/mjsunit/mjsunit.status')));
});
for (const fault of ['missing count','forged count','partial','duplicate','arbitrary']) test(`reject V8 declaration ${fault}`, () => {
 const f=componentFixture(true);
 if(fault==='missing count') delete f.variants[2].textEdits[1].occurrences;
 if(fault==='forged count') f.variants[2].textEdits[1].occurrences=3;
 if(fault==='partial') f.variants.splice(1,1);
 if(fault==='duplicate') f.variants[2]=structuredClone(f.variants[0]);
 if(fault==='arbitrary') f.variants[2].commit='0'.repeat(40);
 assert.throws(()=>api.componentRevisionArgs(f.manifest), /component/);
});
for (const fault of ['delta','extra delta','reintroduced','extra text','missing occurrence','extra occurrence']) test(`reject V8 observed ${fault}`, async () => {
 const f=componentFixture(true),v=f.variants[2];
 await assert.rejects(api.validateComponentVariants(f.manifest,async(repo,args)=>{
  const value=await f.run(repo,args);if(repo!=='src/v8')return value;
  if(args[0]==='diff-tree' && fault==='delta') return value.replace('D\0','M\0');
  if(args[0]==='diff-tree' && fault==='extra delta') return value+'M\0runtime.cc\0';
  if(args.includes('--name-only') && fault==='reintroduced')return v.deleted[0]+'\0';
  if(args[0]==='show' && args[1]===`${v.commit}:${v.textEdits[0].path}` && fault==='extra text')return value+'extra\n';
  if(args[0]==='show' && args[1]===`${v.upstreamCommit}:${v.textEdits[0].path}`){
   if(fault==='missing occurrence') return value.replace(v.textEdits[1].removedText,'');
   if(fault==='extra occurrence') return value+v.textEdits[1].removedText;
  }
  return value;
 }));
});
