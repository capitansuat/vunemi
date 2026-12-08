import test from 'node:test';
import assert from 'node:assert/strict';
const base = '2c592105bbcd9490a9894df48d0fe59b2c512651';
const commit = 'a'.repeat(40);
const deleted = ['third_party/blink/web_tests/images/resources/missing-plte-before-trns.png', 'third_party/blink/web_tests/images/png-missing-plte-before-trns-crash.html', 'third_party/blink/web_tests/images/png-missing-plte-before-trns-crash-expected.txt'];
const fileList = { path: 'third_party/blink/renderer/platform/blink_platform_unittests_bundle_data.filelist', removedLine: '../../web_tests/images/resources/missing-plte-before-trns.png' };
const metadata = { authorName: 'Vunemi Runtime Build', authorEmail: 'runtime-build@vunemi.invalid', date: '2026-12-07T00:00:00Z', message: 'Vunemi: omit quarantined PNG regression fixture\n\nExclude this single test and its bundle-data entry from the local runtime source variant. AVG protection remains enabled. No decoder implementation changes.\n' };
const manifest = () => ({ chromium: { baseCommit: base, sourceVariant: { commit, commitMetadata: metadata, fileListBeforeBlob: '4dc3770b212cf1dfc93ddd9fcfdac854f3cd84f1', fileListAfterBlob: '223006de129e5f4374b1b09926013377d2b26005', parent: base, deleted, fileList, reason: 'Omit AVG-quarantined crash fixture; regression coverage excluded; runtime decoder unchanged' } }, patches: [{ id: 'omit-quarantined-png-regression', commit }] });
async function fixture(overrides = {}) {
  const api = await import('./browser-runtime-omission.mjs'); const calls = [];
  const git = async args => {
    calls.push(args);
    if (args[0] === 'rev-list') return overrides.parents ?? `${commit} ${base}`;
    if (args[0] === 'diff-tree') return overrides.delta ?? [...deleted.flatMap(p => ['D', p]), 'M', fileList.path, ''].join('\0');
    if (args[0] === 'show' && args.includes('--no-patch')) return overrides.commitText ?? ['Vunemi Runtime Build', 'runtime-build@vunemi.invalid', '2026-12-07T00:00:00+00:00', 'Vunemi Runtime Build', 'runtime-build@vunemi.invalid', '2026-12-07T00:00:00+00:00', metadata.message].join('\0');
    if (args[0] === 'show') return args[1].startsWith(base) ? `before\n${fileList.removedLine}\nafter\n` : overrides.text ?? 'before\nafter\n';
    if (args[0] === 'ls-tree') return args.at(-1) === fileList.path ? `${overrides.mode ?? '100644'} blob ${overrides.blob ?? (args.includes(base) ? '4dc3770b212cf1dfc93ddd9fcfdac854f3cd84f1' : '223006de129e5f4374b1b09926013377d2b26005')}\t${fileList.path}\0` : overrides.present ?? '';
    assert.equal(args[0], 'merge-base');
    if (overrides.unrelated) throw new Error('not ancestor');
    return '';
  }; return { api, calls, git };
}
test('pins source and validates bounded trees without payload access', async () => {
  const f = await fixture(); await f.api.validateSourceVariant(manifest(), f.git);
  assert.deepEqual(f.api.sourceRevisionArgs(manifest()), ['--revision', `src@${commit}`]);
  assert.deepEqual(f.api.sourceRevisionArgs({ chromium: { baseCommit: base }, patches: [] }), []);
  assert.deepEqual(f.calls.filter(c => c[0] === 'show' && !c.includes('--no-patch')).map(c => c[1]), [`${base}:${fileList.path}`, `${commit}:${fileList.path}`]);
  assert.equal(f.calls.filter(c => c[0] === 'ls-tree' && c.includes('--name-only')).length, 2);
});
for (const [name, change] of [
  ['forged deletion', m => { m.chromium.sourceVariant.deleted = deleted.slice(1); }],
  ['forged base', m => { m.chromium.baseCommit = 'b'.repeat(40); }],
  ['option commit', m => { m.chromium.sourceVariant.commit = '--help'; }],
  ['declared parent', m => { m.chromium.sourceVariant.parent = 'b'.repeat(40); }],
  ['removed line', m => { m.chromium.sourceVariant.fileList = { ...fileList, removedLine: 'other' }; }],
  ['missing patch', m => { m.patches = []; }],
  ['commit metadata', m => { m.chromium.sourceVariant.commitMetadata = {...metadata, authorName: 'forged'}; }],
  ['reason', m => { m.chromium.sourceVariant.reason = 'ignore'; }],
]) test(`rejects ${name} before Git or sync`, async () => {
  const f = await fixture(); const m = manifest(); change(m);
  assert.throws(() => f.api.sourceRevisionArgs(m));
  await assert.rejects(f.api.validateSourceVariant(m, f.git)); assert.equal(f.calls.length, 0);
});
for (const [name, overrides] of [
  ['forged actual commit metadata', { commitText: 'forged' }],
  ['actual parent', { parents: `${commit} ${'b'.repeat(40)}` }],
  ['merge', { parents: `${commit} ${base} ${'b'.repeat(40)}` }],
  ['extra edit', { delta: [...deleted.flatMap(p => ['D', p]), 'M', fileList.path, 'M', 'extra', ''].join('\0') }],
  ['filelist edit', { text: 'before\nchanged\n' }],
  ['forged filelist blob', { blob: 'b'.repeat(40) }],
  ['filelist mode change', { mode: '100755' }],
  ['filelist trailing newline loss', { text: 'before\nafter' }],
  ['reintroduced at variant', { present: '100644 blob harmless\tpath\0' }],
  ['unrelated HEAD', { unrelated: true }],
]) test(`rejects ${name}`, async () => { const f = await fixture(overrides); await assert.rejects(f.api.validateSourceVariant(manifest(), f.git)); });
test('rejects reintroduction only at HEAD', async () => {
  const f = await fixture(); await assert.rejects(f.api.validateSourceVariant(manifest(), args => args[0] === 'ls-tree' && args.includes('HEAD') ? 'present' : f.git(args)));
});

const commitFields = (authorDate, committerDate = authorDate) => [metadata.authorName, metadata.authorEmail, authorDate, metadata.authorName, metadata.authorEmail, committerDate, metadata.message];
for (const authorDate of ['2026-12-07T00:00:00Z', '2026-12-07T00:00:00+00:00']) {
  for (const committerDate of ['2026-12-07T00:00:00Z', '2026-12-07T00:00:00+00:00']) {
    test(`accepts exact UTC spellings author=${authorDate} committer=${committerDate}`, async () => {
      const f = await fixture({ commitText: commitFields(authorDate, committerDate).join('\0') });
      await f.api.validateSourceVariant(manifest(), f.git);
    });
  }
}
for (const field of [2, 5]) {
  for (const date of ['2026-12-08T00:00:00Z', '2026-12-07T00:00:01Z', '2026-12-07T01:00:00+01:00', '2026-12-07T00:00:00-00:00', '2026-12-07T00:00:00.000Z', '2026-12-07T00:00:00z']) {
    test(`rejects nonexact date field ${field}: ${date}`, async () => {
      const fields = commitFields('2026-12-07T00:00:00Z'); fields[field] = date;
      const f = await fixture({ commitText: fields.join('\0') });
      await assert.rejects(f.api.validateSourceVariant(manifest(), f.git), /date\/message mismatch/);
    });
  }
}
for (const field of [0, 1, 3, 4, 6]) test(`retains exact nondate metadata field ${field}`, async () => {
  const fields = commitFields('2026-12-07T00:00:00Z'); fields[field] += ' ';
  const f = await fixture({ commitText: fields.join('\0') });
  await assert.rejects(f.api.validateSourceVariant(manifest(), f.git), /date\/message mismatch/);
});

test('installed Git commit-tree metadata passes validation using an empty harmless repository', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const directory = await mkdtemp(join(tmpdir(), 'vunemi-utc-git-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  // No inherited Git directory/index/config overrides; this repository has no files or PNG paths.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: metadata.authorName,
    GIT_AUTHOR_EMAIL: metadata.authorEmail, GIT_COMMITTER_NAME: metadata.authorName, GIT_COMMITTER_EMAIL: metadata.authorEmail,
    GIT_AUTHOR_DATE: metadata.date, GIT_COMMITTER_DATE: metadata.date });
  const git = (args, input) => {
    const result = spawnSync('git', args, { cwd: directory, env, input, encoding: 'utf8' });
    assert.ifError(result.error); assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  git(['init', '--bare', '--template=']);
  const tree = git(['mktree'], '').trim();
  const harmlessCommit = git(['commit-tree', tree], metadata.message).trim();
  const f = await fixture();
  await f.api.validateSourceVariant(manifest(), args => {
    if (args[0] !== 'show' || !args.includes('--no-patch')) return f.git(args);
    const observed = git([...args.slice(0, -1), harmlessCommit]);
    const fields = observed.split('\0');
    t.diagnostic(`${git(['--version']).trim()}: authorDate=${fields[2]}, committerDate=${fields[5]}`);
    return observed;
  });
});

const components = [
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
function combinedManifest(current = false) {
 const m=structuredClone(manifest()); m.componentVariants=structuredClone(components);
 if (current) m.componentVariants.push({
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
 m.chromium.sourceVariant.dependencyGitlinks=m.componentVariants.map(v=>({path:v.repoPath.slice(4),beforeCommit:v.upstreamCommit,afterCommit:v.commit}));
 return m;
}
async function combinedFixture(current = false) {
 const f=await fixture(),m=combinedManifest(current);
 const git=args=>{
  const link=m.chromium.sourceVariant.dependencyGitlinks.find(v=>v.path===args.at(-1));
  if(args[0]==='ls-tree'&&link&&!args.includes('--name-only'))return `160000 commit ${args.includes(base)?link.beforeCommit:link.afterCommit}\t${link.path}\0`;
  if(args[0]==='diff-tree')return [...deleted.flatMap(p=>['D',p]),'M',fileList.path,...m.chromium.sourceVariant.dependencyGitlinks.flatMap(v=>['M',v.path]),''].join('\0');
  return f.git(args);
 };return {...f,m,git};
}
test('combined variant pins exactly two component gitlinks with original PNG changes',async()=>{const f=await combinedFixture();assert.deepEqual(f.api.sourceRevisionArgs(f.m),['--revision',`src@${commit}`]);await f.api.validateSourceVariant(f.m,f.git);});
for(const fault of ['missing links','missing registry','missing variant','extra link','wrong path','wrong before','wrong after','extra field'])test(`reject combined declaration ${fault}`,async()=>{
 const f=await combinedFixture();const v=f.m.chromium.sourceVariant;
 if(fault==='missing links')delete v.dependencyGitlinks;
 if(fault==='missing registry')delete f.m.componentVariants;
 if(fault==='missing variant')delete f.m.chromium.sourceVariant;
 if(fault==='extra link')v.dependencyGitlinks.push({...v.dependencyGitlinks[0]});
 if(fault==='wrong path')v.dependencyGitlinks[0].path='runtime';
 if(fault==='wrong before')v.dependencyGitlinks[0].beforeCommit='0'.repeat(40);
 if(fault==='wrong after')v.dependencyGitlinks[0].afterCommit='0'.repeat(40);
 if(fault==='extra field')v.dependencyGitlinks[0].unexpected=true;
 assert.throws(()=>f.api.sourceRevisionArgs(f.m));
});
for(const fault of ['mode','type','before','after','delta'])test(`reject combined observed ${fault}`,async()=>{
 const f=await combinedFixture();await assert.rejects(f.api.validateSourceVariant(f.m,async args=>{
  const value=await f.git(args);
  if(args[0]==='diff-tree'&&fault==='delta')return value.replace('M\0third_party/ots/src\0','');
  if(args[0]==='ls-tree'&&args.at(-1)==='third_party/ots/src'){
   if(fault==='mode')return value.replace('160000','100644');
   if(fault==='type')return value.replace('commit','blob');
   if((fault==='before'&&args.includes(base))||(fault==='after'&&args.includes(commit)))return value.replace(/[a-f0-9]{40}/,'0'.repeat(40));
  }return value;
 }));
});

test('current root validates all three exact component gitlinks',async()=>{
 const f=await combinedFixture(true);
 assert.equal(f.m.chromium.sourceVariant.dependencyGitlinks.length,3);
 await f.api.validateSourceVariant(f.m,f.git);
});
for(const fault of ['missing delta','wrong mode','wrong before','wrong after']) test(`reject V8 root gitlink ${fault}`,async()=>{
 const f=await combinedFixture(true);
 await assert.rejects(f.api.validateSourceVariant(f.m,async args=>{
  const value=await f.git(args);
  if(args[0]==='diff-tree' && fault==='missing delta')return value.replace('M\0v8\0','');
  if(args[0]==='ls-tree' && args.at(-1)==='v8'){
   if(fault==='wrong mode')return value.replace('160000','100644');
   if((fault==='wrong before' && args.includes(base)) || (fault==='wrong after' && args.includes(commit))) return value.replace(/[a-f0-9]{40}/,'0'.repeat(40));
  }
  return value;
 }));
});
