import test from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, realpath, rm, cp, symlink, readlink, lstat, unlink, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRuntime } from './browser-runtime.mjs';

const commit = '61f55c4ce540416b3e43f75f6c0f125d22e5e908';
const depot = 'ffab89f3900277245e0ab25be4471d2d7b3401c6';
async function fixture() {
  const fixtureHome = await realpath(await mkdtemp(path.join(tmpdir(), 'runtime fixture ')));
  const root = path.join(fixtureHome,'build');await mkdir(root);
  const ancestorNodeModules=path.join(fixtureHome,'node_modules');await mkdir(ancestorNodeModules);
  const manifestFile = path.join(root, 'fixture-manifest.json');
  const manifest = JSON.parse(await readFile(new URL('../runtime/manifest.json', import.meta.url)));
  delete manifest.electron.sourceVariant;
  delete manifest.chromium.sourceVariant;
  delete manifest.componentVariants;
  manifest.patches = [];
  manifest.gn.args.mac_sdk_path='//out/LocalArm64/sdk/vunemi-selected/MacOSX26.5.sdk';
  manifest.tooling.macSdk={path:path.join(root,'fixture-sdk/MacOSX26.5.sdk'),version:'26.5',buildVersion:'25F70'};
  await mkdir(path.join(manifest.tooling.macSdk.path,'System/Library/CoreServices'),{recursive:true});
  await writeFile(path.join(manifest.tooling.macSdk.path,'SDKSettings.plist'),JSON.stringify({Version:'26.5',CanonicalName:'macosx26.5'}));
  await writeFile(path.join(manifest.tooling.macSdk.path,'System/Library/CoreServices/SystemVersion.plist'),JSON.stringify({ProductVersion:'26.5',ProductBuildVersion:'25F70'}));
  await writeFile(manifestFile, JSON.stringify(manifest));
  const calls = [];
  const run = async (file, args, options) => {
    calls.push({ file, args, ...options });
    if(file==='/usr/bin/sandbox-exec')return run(args[2],args.slice(3),options);
    if(file==='/usr/bin/plutil')return readFile(args.at(-1),'utf8');
    if(file==='xcrun'&&args.includes('--show-sdk-version'))return '27.2\n';
    if(file==='xcrun'&&args.includes('--show-sdk-build-version'))return '26B118\n';
    if(file==='xcrun'&&args.includes('--show-sdk-path'))return '/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX27.2.sdk\n';
    if (path.basename(file).startsWith('python3') && args[0] === '--version') return 'Python 3.14.0\n';
    if (args.includes('remote')) return options.cwd.endsWith('depot_tools') ? 'https://chromium.googlesource.com/chromium/tools/depot_tools.git\n' : 'https://github.com/electron/electron\n';
    if (args.includes('rev-parse')) return (options.cwd.endsWith('depot_tools') ? depot : commit) + '\n';
    if (args.includes('--porcelain')) return '';
    return '';
  };
  return { root, calls, run, manifestFile, ancestorNodeModules };
}
test('status does not create state on absent root', async () => {
  const f = await fixture();
  const runtime = await createRuntime({ root: path.join(f.root, 'absent'), run: f.run, manifestFile: f.manifestFile });
  assert.equal((await runtime.command('status')).stage, 'absent');
  await assert.rejects(readFile(path.join(f.root, 'absent', 'state.json')));
  assert.equal(f.calls.length, 0);
});
test('prepare preserves path spaces as individual subprocess arguments and resumes exact clones', async () => {
  const f = await fixture();
  await mkdir(path.join(f.root, 'depot_tools', '.git'), { recursive: true });
  await mkdir(path.join(f.root, 'src/electron', '.git'), { recursive: true });
  const runtime = await createRuntime(f);
  await runtime.command('prepare');
  assert.ok(f.calls.every(c => Array.isArray(c.args) && c.shell === false));
  assert.ok(!f.calls.some(c => c.args.includes('clone')));
  assert.match(await readFile(path.join(f.root, '.gclient'), 'utf8'), /src\/electron/);
});
for (const origin of [
  'https://github.com/electron/electron.git',
  'https://github.com/electron/wrong.git',
  'https://example.com/electron/electron.git',
  'https://github.com/other/electron.git',
  'https://github.com.evil.test/electron/electron.git',
  'https://github.com@evil.test/electron/electron.git',
  'https://user@github.com/electron/electron.git',
  'http://github.com/electron/electron.git',
  'https://github.com:443/electron/electron.git',
  'https://github.com/electron/extra/../electron.git',
  'https://github.com/electron/electron.git?ref=other',
  'https://github.com/electron/electron.git#other',
  'https://github.com/electron/electron.git/',
  'https://github.com/electron/electron.git.git',
]) {
  test(`prepare validates exact GitHub origin alias: ${origin}`, async () => {
    const f = await fixture();
    await mkdir(path.join(f.root, 'depot_tools/.git'), { recursive: true });
    await mkdir(path.join(f.root, 'src/electron/.git'), { recursive: true });
    const run = (file, args, options) => args.includes('remote') && options.cwd.endsWith('src/electron')
      ? origin + '\n' : f.run(file, args, options);
    const runtime = await createRuntime({ ...f, run });
    if (origin === 'https://github.com/electron/electron.git') {
      assert.equal((await runtime.command('prepare')).stage, 'prepared');
      assert.ok(f.calls.some(c => c.cwd.endsWith('src/electron') && c.args.includes('rev-parse')));
      assert.ok(f.calls.some(c => c.cwd.endsWith('src/electron') && c.args.includes('--porcelain')));
    } else {
      await assert.rejects(runtime.command('prepare'), /wrong origin/);
      await assert.rejects(readFile(path.join(f.root, 'state.json')));
    }
    assert.ok(!f.calls.some(c => c.args.some(arg => ['clone', 'checkout', 'reset', 'set-url'].includes(arg))));
  });
}
test('prepare rejects nonempty wrong source tree without deleting contents', async () => {
  const f = await fixture();
  await mkdir(path.join(f.root, 'src/electron'), { recursive: true });
  await writeFile(path.join(f.root, 'src/electron/keep'), 'keep');
  const runtime = await createRuntime(f);
  await assert.rejects(runtime.command('prepare'), /not a Git checkout/);
  assert.equal(await readFile(path.join(f.root, 'src/electron/keep'), 'utf8'), 'keep');
});
test('prepare rejects wrong revision without resetting existing checkout', async () => {
  const f = await fixture();
  await mkdir(path.join(f.root, 'depot_tools/.git'), { recursive: true });
  const runtime = await createRuntime({ ...f, run: async (file, args, options) => args.includes('rev-parse') ? 'bad\n' : f.run(file, args, options) });
  await assert.rejects(runtime.command('prepare'), /revision/);
  assert.ok(!f.calls.some(c => c.args.includes('checkout') || c.args.includes('reset')));
});
test('configure and build require prior completed stages; record never falls back to installed binary', async () => {
  const f = await fixture();
  const runtime = await createRuntime(f);
  for (const command of ['sync', 'configure', 'build', 'record']) await assert.rejects(runtime.command(command));
  assert.ok(!f.calls.some(c => c.file.includes('Applications')));
});
test('remote execution environment is rejected before subprocesses', async () => {
  const f = await fixture();
  const runtime = await createRuntime({ ...f, env: { RBE_instance: 'paid' } });
  await assert.rejects(runtime.command('prepare'), /remote execution/);
  assert.equal(f.calls.length, 0);
});

async function configuredFixture() {
  const f = await fixture();
  await mkdir(path.join(f.root, 'depot_tools/.git'), { recursive: true });
  await mkdir(path.join(f.root, 'src/electron/.git'), { recursive: true });
  await writeFile(path.join(f.root, 'src/electron/DEPS'), "chromium_version = '152.0.7977.130'\nnode_version = '24.21.0'");
  await mkdir(path.join(f.root,'src/third_party/ninja'),{recursive:true});
  await writeFile(path.join(f.root,'src/third_party/ninja/ninja'),'harmless fixture ninja\n',{mode:0o755});
  await writeFile(path.join(f.root,'depot_tools/ninja.py'),'# harmless injected wrapper\n');
  await mkdir(path.join(f.root,'src/buildtools/mac'),{recursive:true});
  await writeFile(path.join(f.root,'src/buildtools/mac/gn'),'#!/bin/sh\necho "2554 (fixture)"\n',{mode:0o755});

  const baseRun = f.run;
  f.run = async (file, args, options) => {
    if(file===path.join(f.root,'src/buildtools/mac/gn')&&args[0]==='--version'){f.calls.push({file,args,...options});return '2554 (fixture)\n';}
    if (args[0] === 'args') {
      f.calls.push({file,args,...options});
      const values = { target_os: '"mac"', target_cpu: '"arm64"', use_remoteexec: 'false', use_reclient: 'false', use_siso: 'false', mac_sdk_path: JSON.stringify(JSON.parse(await readFile(f.manifestFile)).gn.args.mac_sdk_path) };
      const key = args[2].slice('--list='.length);
      return `${key} = ${values[key]}\n`;
    }
    if (args[0] === 'revinfo') return 'src/electron: https://github.com/electron/electron@61f55c4ce540416b3e43f75f6c0f125d22e5e908\n';
    return baseRun(file, args, options);
  };
  return f;
}
const executable = 'src/out/LocalArm64/Electron.app/Contents/MacOS/Electron';
const framework = 'src/out/LocalArm64/Electron.app/Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework';
async function artifacts(f, includeFramework = true) {
  await mkdir(path.join(f.root,'src/out/LocalArm64/Electron.app/Contents'),{recursive:true});
  await writeFile(path.join(f.root,'src/out/LocalArm64/Electron.app/Contents/Info.plist'),JSON.stringify({DTSDKName:'macosx27.2',DTSDKBuild:'26B118'}));
  for (const relative of includeFramework ? [executable, framework] : [executable]) {
    await mkdir(path.dirname(path.join(f.root, relative)), { recursive: true });
    await writeFile(path.join(f.root, relative), 'fixture binary\n', { mode: 0o755 });
  }
}
test('full fixture flow records both hashes, ancestry, revinfo and host observations', async () => {
  const f = await configuredFixture();
  const runtime = await createRuntime(f);
  for (const stage of ['prepare', 'sync', 'configure']) await runtime.command(stage);
  await artifacts(f);
  await runtime.command('build');
  const result = await runtime.command('record');
  assert.equal(result.kind, 'vunemi-source-electron');
  assert.deepEqual(result.patchDependencies, []);
  assert.deepEqual(JSON.parse(await readFile(path.join(f.root, 'state.json'))).build.identity.patchDependencies, []);
  assert.equal(result.chromium.baseIsAncestor, true);
  assert.match(result.artifacts.framework.sha256, /^[a-f0-9]{64}$/);
  assert.equal(result.artifacts.executable.bytes, 15);
  assert.match(result.gclientRevinfo, /src\/electron:/);
  assert.equal(result.host.node, process.version);
  assert.ok(Object.hasOwn(result.host, 'xcode'));
  assert.ok(f.calls.some(c => c.args.slice(1).join(' ') === '-C ' + path.join(f.root, 'src/out/LocalArm64') + ' -j8 electron'));
  const provenance = await readFile(path.join(f.root, 'provenance.json'), 'utf8');
  assert.match(provenance, /framework/);
  const checkpoint = JSON.parse(await readFile(path.join(f.root, 'state.json')));
  assert.equal(checkpoint.build.identity.manifestSha256, result.manifestSha256);
  assert.equal(checkpoint.build.identity.chromium.patchedHead, result.chromium.patchedHead);
  assert.equal(checkpoint.build.identity.gn.argsText, result.gn.argsText);
  assert.deepEqual(checkpoint.build.artifacts, result.artifacts);
  // A restarted controller must retain the build binding after successful recording.
  assert.deepEqual((await (await createRuntime(f)).command('record')).artifacts, result.artifacts);
});
test('effective remote execution override prevents configure completion', async () => {
  const f = await configuredFixture();
  const baseRun = f.run;
  f.run = (file, args, options) => args.includes('--list=use_remoteexec') ? 'use_remoteexec = true\n' : baseRun(file, args, options);
  const runtime = await createRuntime(f);
  await runtime.command('prepare');
  await runtime.command('sync');
  await assert.rejects(runtime.command('configure'), /Effective GN/);
  assert.equal(JSON.parse(await readFile(path.join(f.root, 'state.json'))).stage, 'synced');
});
test('small launcher alone cannot mark build or record success', async () => {
  const f = await configuredFixture();
  const runtime = await createRuntime(f);
  for (const stage of ['prepare', 'sync', 'configure']) await runtime.command(stage);
  await artifacts(f, false);
  await assert.rejects(runtime.command('build'));
  await assert.rejects(runtime.command('record'), /requires built/);
  await assert.rejects(readFile(path.join(f.root, 'provenance.json')));
});
test('concurrent mutating command is blocked by root lock', async () => {
  const f = await fixture();
  await writeFile(path.join(f.root, '.browser-runtime.lock'), 'other controller');
  const runtime = await createRuntime(f);
  await assert.rejects(runtime.command('prepare'), /locked/);
  assert.equal((await runtime.command('status')).stage, 'unprepared');
  assert.equal(await readFile(path.join(f.root, '.browser-runtime.lock'), 'utf8'), 'other controller');
});
test('prepare rejects unexpected executable gclient config without replacing it', async () => {
  const f = await configuredFixture();
  const text = `solutions = [{"name":"src/electron","url":"https://github.com/electron/electron","managed":False}]\nprint('unexpected')\n`;
  await writeFile(path.join(f.root, '.gclient'), text);
  const runtime = await createRuntime(f);
  await assert.rejects(runtime.command('prepare'), /gclient configuration/);
  assert.equal(await readFile(path.join(f.root, '.gclient'), 'utf8'), text);
});
test('tracked Chromium changes prevent provenance recording', async () => {
  const f = await configuredFixture();
  let dirty = false;
  const baseRun = f.run;
  f.run = (file, args, options) => dirty && options.cwd === path.join(f.root, 'src') && args.includes('--porcelain') ? ' M BUILD.gn\n' : baseRun(file, args, options);
  const runtime = await createRuntime(f);
  for (const stage of ['prepare', 'sync', 'configure']) await runtime.command(stage);
  await artifacts(f);
  await runtime.command('build');
  dirty = true;
  await assert.rejects(runtime.command('record'), /Chromium.*changes/);
});

test('generated files use LF bytes and effective GN accepts actual whitespace, not literal escapes', async () => {
  const f = await configuredFixture();
  const baseRun = f.run;
  f.run = async (file, args, options) => {
    if (args[0] === 'args') return (await baseRun(file, args, options)).replace(' = ', '\t=  ');
    return baseRun(file, args, options);
  };
  const runtime = await createRuntime(f);
  for (const stage of ['prepare', 'sync', 'configure']) await runtime.command(stage);
  await artifacts(f);
  await runtime.command('build');
  await runtime.command('record');
  for (const relative of ['.gclient', 'state.json', 'provenance.json', 'src/out/LocalArm64/args.gn']) {
    const bytes = await readFile(path.join(f.root, relative));
    assert.equal(bytes.at(-1), 10, `${relative} ends with actual LF`);
    assert.ok(bytes.includes(10));
    if (relative.endsWith('.json')) assert.doesNotThrow(() => JSON.parse(bytes.toString()));
    else assert.equal(bytes.includes(Buffer.from('\\n')), false, `${relative} has no literal backslash-n`);
  }
  const provenance = JSON.parse(await readFile(path.join(f.root, 'provenance.json')));
  assert.equal(provenance.gn.argsText.split('\n').length, 8);
  assert.equal(provenance.gn.argsText.includes('\\n'), false);
  const acceptingRun = f.run;
  f.run = async (file, args, options) => args[0] === 'args' ? (await acceptingRun(file, args, options)).replaceAll('\t', '\\s').replaceAll(' ', '\\s').replaceAll('\n', '\\n') : acceptingRun(file, args, options);
  const rejectingRuntime = await createRuntime(f);
  await assert.rejects(rejectingRuntime.command('record'), /Effective GN/);
});

test('record rejects clean Chromium descendant B after artifacts were built against A', async () => {
  const f = await configuredFixture();
  const baseRun = f.run;
  let head = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  f.run = (file, args, options) => options.cwd === path.join(f.root, 'src') && args[0] === 'rev-parse' ? head + '\n' : baseRun(file, args, options);
  const runtime = await createRuntime(f);
  for (const stage of ['prepare', 'sync', 'configure']) await runtime.command(stage);
  await artifacts(f);
  await runtime.command('build');
  head = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  // The fixture still returns clean status and accepts the pinned base as ancestor.
  await assert.rejects(runtime.command('record'), /Build identity.*rebuild/);
  await assert.rejects(readFile(path.join(f.root, 'provenance.json')));
});

for (const relative of [executable, framework]) {
  test(`record rejects changed artifact since build: ${relative}`, async () => {
    const f = await configuredFixture();
    const runtime = await createRuntime(f);
    for (const stage of ['prepare', 'sync', 'configure']) await runtime.command(stage);
    await artifacts(f);
    await runtime.command('build');
    await writeFile(path.join(f.root, relative), 'changed binary\n'); // Same size; hash must detect it.
    await assert.rejects(runtime.command('record'), /Build artifacts.*rebuild/);
    await assert.rejects(readFile(path.join(f.root, 'provenance.json')));
  });
}


test('sync pins Electron and source variant while preserving gclient and recording manifest identity', async () => {
  const f = await configuredFixture();
  const manifest = JSON.parse(await readFile(f.manifestFile));
  const omission = '32616d15773295eef6e18a6b83488dfba8de0980';
  const base = '2c592105bbcd9490a9894df48d0fe59b2c512651';
  const deleted = ['third_party/blink/web_tests/images/resources/missing-plte-before-trns.png', 'third_party/blink/web_tests/images/png-missing-plte-before-trns-crash.html', 'third_party/blink/web_tests/images/png-missing-plte-before-trns-crash-expected.txt'];
  const fileList = { path: 'third_party/blink/renderer/platform/blink_platform_unittests_bundle_data.filelist', removedLine: '../../web_tests/images/resources/missing-plte-before-trns.png' };
  manifest.chromium.sourceVariant = { ...JSON.parse(await readFile(new URL('../runtime/manifest.json', import.meta.url))).chromium.sourceVariant, commit: omission, parent: base, deleted, fileList, reason: 'Omit AVG-quarantined crash fixture; regression coverage excluded; runtime decoder unchanged' };
  delete manifest.chromium.sourceVariant.dependencyGitlinks;
  manifest.patches = [{ id: 'omit-quarantined-png-regression', commit: omission }];
  await writeFile(f.manifestFile, JSON.stringify(manifest));
  const original = f.run;
  let forgedParent = false;
  f.run = (file, args, options) => {
    if (options.cwd === path.join(f.root, 'src')) {
      if (args[0] === 'rev-list') return `${omission} ${forgedParent ? 'b'.repeat(40) : base}`;
      if (args[0] === 'diff-tree') return [...deleted.flatMap(p => ['D', p]), 'M', fileList.path, ''].join('\0');
      if (args[0] === 'show' && args.includes('--no-patch')) return ['Vunemi Runtime Build', 'runtime-build@vunemi.invalid', '2026-12-07T00:00:00+00:00', 'Vunemi Runtime Build', 'runtime-build@vunemi.invalid', '2026-12-07T00:00:00+00:00', manifest.chromium.sourceVariant.commitMetadata.message].join('\0');
      if (args[0] === 'show') return args[1].startsWith(base) ? `start\n${fileList.removedLine}\nend\n` : 'start\nend\n';
      if (args[0] === 'ls-tree') return args.at(-1) === fileList.path ? `100644 blob ${args.includes(base) ? '4dc3770b212cf1dfc93ddd9fcfdac854f3cd84f1' : '223006de129e5f4374b1b09926013377d2b26005'}\t${fileList.path}\0` : '';
      if (args[0] === 'rev-parse') return omission;
    }
    return original(file, args, options);
  };
  const runtime = await createRuntime(f);
  await runtime.command('prepare');
  const config = await readFile(path.join(f.root, '.gclient'), 'utf8');
  forgedParent = true;
  await assert.rejects(runtime.command('sync'), /sole direct parent/);
  assert.ok(!f.calls.some(c => c.args[0] === 'sync'));
  forgedParent = false;
  for (const stage of ['sync', 'configure']) await runtime.command(stage);
  const sync = f.calls.find(c => c.args[0] === 'sync');
  assert.deepEqual(sync.args, ['sync', '--revision', `src/electron@${commit}`, '--revision', `src@${omission}`, '--with_branch_heads', '--with_tags']);
  assert.equal(await readFile(path.join(f.root, '.gclient'), 'utf8'), config);
  assert.match(config, /"managed": False, "custom_deps": {}, "custom_vars": {}/);
  await artifacts(f); await runtime.command('build');
  const provenance = await runtime.command('record');
  assert.deepEqual(provenance.chromium.sourceVariant, manifest.chromium.sourceVariant);
  assert.deepEqual(provenance.patches, manifest.patches);
  const { createHash } = await import('node:crypto');
  assert.equal(provenance.manifestSha256, createHash('sha256').update(await readFile(f.manifestFile)).digest('hex'));
});

test('sync rejects tracked Chromium dirt before running gclient', async () => {
  const f = await configuredFixture();
  await mkdir(path.join(f.root, 'src/.git'));
  const original = f.run;
  f.run = (file, args, options) => options.cwd === path.join(f.root, 'src') && args.includes('--porcelain') ? ' D forbidden-fixture\n' : original(file, args, options);
  const runtime = await createRuntime(f);
  await runtime.command('prepare');
  await assert.rejects(runtime.command('sync'), /tracked changes/);
  assert.ok(!f.calls.some(c => c.args[0] === 'sync'));
});

async function componentIntegrationFixture(current = false) {
 const f = await configuredFixture();
 const m = JSON.parse(await readFile(f.manifestFile));
 m.componentVariants = [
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
 m.chromium.sourceVariant=structuredClone(JSON.parse(await readFile(new URL('../runtime/manifest.json',import.meta.url))).chromium.sourceVariant);
 m.chromium.sourceVariant.commit='6'.repeat(40);
 m.chromium.sourceVariant.dependencyGitlinks=m.componentVariants.map(v=>({path:v.repoPath.slice(4),beforeCommit:v.upstreamCommit,afterCommit:v.commit}));
 m.patches=[{id:'omit-quarantined-png-regression',commit:m.chromium.sourceVariant.commit}];
 await writeFile(f.manifestFile, JSON.stringify(m));
 for (const v of m.componentVariants) await mkdir(path.join(f.root, v.repoPath, '.git'), {recursive:true});
 const original = f.run;
 f.run = (file, args, options) => {
  const v = m.componentVariants.find(v => options.cwd === path.join(f.root, v.repoPath));
  if (!v && options.cwd === path.join(f.root,'src')) {
   const o=m.chromium.sourceVariant;
   if(args[0]==='rev-list')return `${o.commit} ${o.parent}`;
   if(args[0]==='diff-tree')return [...o.deleted.flatMap(p=>['D',p]),'M',o.fileList.path,...o.dependencyGitlinks.flatMap(l=>['M',l.path]),''].join('\0');
   if(args[0]==='show'){
    const a=o.commitMetadata;
    if(args.includes('--no-patch'))return [a.authorName,a.authorEmail,a.date,a.authorName,a.authorEmail,a.date,a.message].join('\0');
    assert.ok(args[1].endsWith(':'+o.fileList.path));
    return args[1].startsWith(o.parent+':')?`before\n${o.fileList.removedLine}\nafter\n`:'before\nafter\n';
   }
   if(args[0]==='ls-tree'){
    if(args.includes('--name-only'))return '';
    const link=o.dependencyGitlinks.find(l=>l.path===args.at(-1));
    if(link)return `160000 commit ${args.includes(o.parent)?link.beforeCommit:link.afterCommit}\t${link.path}\0`;
    return `100644 blob ${args.includes(o.parent)?o.fileListBeforeBlob:o.fileListAfterBlob}\t${o.fileList.path}\0`;
   }
  }
  if (!v) return original(file,args,options);
  f.calls.push({file,args,...options});
  if (args[0] === 'status' || args[0] === 'merge-base') return '';
  if (args[0] === 'rev-list') return `${v.commit} ${v.upstreamCommit}\n`;
  if (args[0] === 'rev-parse') return '9'.repeat(40)+'\n';
  if (args[0] === 'diff-tree') return [...v.deleted.flatMap(p=>['D',p]),'M',v.textEdits[0].path,''].join('\0');
  if (args[0] === 'ls-tree') { if (args.includes('--name-only')) return ''; const e=v.textEdits[0]; return `100644 blob ${args[2]===v.upstreamCommit?e.beforeBlob:e.afterBlob}\t${e.path}\0`; }
  if (args[0] === 'show') {
   if (args.includes('--no-patch')) { const a=v.commitMetadata; return [a.authorName,a.authorEmail,a.date,a.authorName,a.authorEmail,a.date,a.message].join('\0'); }
   assert.ok(args[1].endsWith(':'+v.textEdits[0].path));
   return args[1].startsWith(v.upstreamCommit+':')?'prefix\n'+v.textEdits.map(e=>e.removedText.repeat(e.occurrences ?? 1)+'keep\n').join(''):'prefix\n'+'keep\n'.repeat(v.textEdits.length);
  }
  assert.fail(`unexpected component query ${args}`);
 };
 return {...f, manifest:m};
}
test('component integration pins sync and propagates observations into build identity and record', async () => {
 const f=await componentIntegrationFixture(); const runtime=await createRuntime(f);
 for (const stage of ['prepare','sync','configure']) await runtime.command(stage);
 const args=f.calls.find(c=>c.args[0]==='sync').args;
 assert.deepEqual(args,['sync','--revision',`src/electron@${commit}`,'--revision','src@'+'6'.repeat(40),'--revision','src/third_party/ots/src@67e8e0445d6f85fdf12a3b786fe3608cbc3bee0f','--revision','src/third_party/pdfium@f4854c8924dc34bc090ad46df1f8f16a7e39cb33','--with_branch_heads','--with_tags']);
 const config=await readFile(path.join(f.root,'.gclient'),'utf8');
 assert.match(config,/"managed": False, "custom_deps": {}, "custom_vars": {}/);
 await artifacts(f); await runtime.command('build'); const p=await runtime.command('record');
 const expected=f.manifest.componentVariants.map(v=>({...v,patchedHead:'9'.repeat(40)}));
 assert.deepEqual(p.components,expected);
 const checkpoint=JSON.parse(await readFile(path.join(f.root,'state.json')));
 assert.deepEqual(checkpoint.build.identity.components,expected);
 assert.deepEqual((await (await createRuntime(f)).command('record')).components,expected);
});
for (const fault of ['parent','dirty','escape']) test(`component ${fault} rejected before sync`,async()=>{
 const f=await componentIntegrationFixture();const original=f.run;
 if(fault==='escape') { const {rm,symlink}=await import('node:fs/promises');const directory=path.join(f.root,f.manifest.componentVariants[0].repoPath);await rm(directory,{recursive:true});await symlink(await realpath(await mkdtemp(path.join(tmpdir(),'component-outside-'))),directory); }
 f.run=(file,args,options)=>options.cwd===path.join(f.root,f.manifest.componentVariants[0].repoPath)&&((fault==='parent'&&args[0]==='rev-list')||(fault==='dirty'&&args[0]==='status'))?'bad':original(file,args,options);
 const runtime=await createRuntime(f);await runtime.command('prepare');
 await assert.rejects(runtime.command('sync'));
 assert.ok(!f.calls.some(c=>c.args[0]==='sync'));
});

test('record rejects changed clean component HEAD after successful build',async()=>{
 const f=await componentIntegrationFixture();const original=f.run;let changed=false;
 f.run=(file,args,options)=>changed&&options.cwd===path.join(f.root,'src/third_party/ots/src')&&args[0]==='rev-parse'?'8'.repeat(40):original(file,args,options);
 const runtime=await createRuntime(f);for(const stage of ['prepare','sync','configure'])await runtime.command(stage);
 await artifacts(f);await runtime.command('build');changed=true;
 await assert.rejects(runtime.command('record'),/Build identity.*rebuild/);
 await assert.rejects(readFile(path.join(f.root,'provenance.json')));
});

// Both dirty boundaries must delegate to the strict NUL gitlink validator.
for (const command of ['sync', 'configure']) test(`patched gitlink boundary rejects ordinary root dirt before ${command}`, async () => {
  const f = await configuredFixture();
  await mkdir(path.join(f.root, 'src/.git'), { recursive: true });
  const original = f.run;
  let dirty = false;
  f.run = (file, args, options) => dirty && options.cwd === path.join(f.root, 'src') && args[0] === 'status'
    ? ' M ordinary.txt\0' : original(file, args, options);
  const runtime = await createRuntime(f);
  await runtime.command('prepare');
  if (command === 'configure') await runtime.command('sync');
  dirty = true;
  const before = f.calls.length;
  await assert.rejects(runtime.command(command), /ordinary, staged or conflicting change|unrecognized child|ENOENT/);
  assert.ok(!f.calls.slice(before).some(c => c.args[0] === 'sync' || c.args[0] === 'gen'));
});

test('authorized patch observations survive pre/post-sync, identity and record; changed queue invalidates record', async () => {
  const f = await configuredFixture();
  const child = path.join(f.root, 'src/v8');
  const electron = path.join(f.root, 'src/electron');
  const queue = path.join(electron, 'patches/v8');
  await mkdir(path.join(f.root, 'src/.git'), {recursive:true});
  await mkdir(path.join(child, '.git'), {recursive:true});
  await mkdir(queue, {recursive:true});
  await mkdir(path.join(electron, 'script/lib'), {recursive:true});
  await writeFile(path.join(electron, 'patches/config.json'), JSON.stringify([{repo:'src/v8',patch_dir:'src/electron/patches/v8'}]));
  await writeFile(path.join(electron, 'script/lib/git.py'), "_LEGACY_UPSTREAM_HEAD = 'refs/patches/upstream-head'\nUPSTREAM_HEAD = (_LEGACY_UPSTREAM_HEAD + '-' + hashlib.md5(SCRIPT_DIR.encode()).hexdigest()[:8])\n");
  await writeFile(path.join(queue, '.patches'), 'one.patch\n');
  await writeFile(path.join(queue, 'one.patch'), 'harmless injected patch\n');
  const base='a'.repeat(40), head='b'.repeat(40), tree='c'.repeat(40);
  const original=f.run;
  f.run=async (file,args,options)=>{
    if(options.cwd===path.join(f.root,'src')) {
      if(args[0]==='status')return ' M v8\0';
      if(args[0]==='ls-tree')return `160000 commit ${base}\tv8\0`;
      if(args[0]==='ls-files')return `160000 ${base} 0\tv8\0`;
    }
    if(options.cwd===child) {
      f.calls.push({file,args,...options});
      if(args[0]==='status'||args[0]==='merge-base'||args[0]==='read-tree'||args[0]==='apply')return '';
      if(args[0]==='for-each-ref')return base+'\n';
      if(args[0]==='rev-parse')return args.includes('--show-toplevel')?child+'\n':args.at(-1).endsWith('^{tree}')?tree+'\n':head+'\n';
      if(args[0]==='rev-list')return args.includes('--parents')?`${head} ${base}\n`:head+'\n';
      if(args[0]==='write-tree')return tree+'\n';
      assert.fail('unexpected child invocation');
    }
    return original(file,args,options);
  };
  const runtime=await createRuntime(f);
  for(const stage of ['prepare','sync','configure'])await runtime.command(stage);
  await artifacts(f);await runtime.command('build');
  const provenance=await runtime.command('record');
  assert.equal(provenance.patchDependencies.length,1);
  assert.equal(provenance.patchDependencies[0].base,base);
  assert.equal(provenance.patchDependencies[0].head,head);
  assert.match(provenance.patchDependencies[0].patches[0].sha256,/^[a-f0-9]{64}$/);
  assert.deepEqual(JSON.parse(await readFile(path.join(f.root,'state.json'))).build.identity.patchDependencies,provenance.patchDependencies);
  const count=f.calls.length;await runtime.command('status');assert.equal(f.calls.length,count);
  await writeFile(path.join(queue,'one.patch'),'changed injected queue\n');
  await assert.rejects(runtime.command('record'),/Build identity differs/);
});

test('V8 integration pins sync and propagates all three components to build and record', async () => {
 const f=await componentIntegrationFixture(true),runtime=await createRuntime(f);
 for(const stage of ['prepare','sync','configure']) await runtime.command(stage);
 const args=f.calls.find(c=>c.args[0]==='sync').args;
 for(const v of f.manifest.componentVariants) assert.ok(args.includes(`${v.repoPath}@${v.commit}`));
 await artifacts(f);await runtime.command('build');const p=await runtime.command('record');
 const expected=f.manifest.componentVariants.map(v=>({...v,patchedHead:'9'.repeat(40)}));
 assert.deepEqual(p.components,expected);
 const checkpoint=JSON.parse(await readFile(path.join(f.root,'state.json')));
 assert.deepEqual(checkpoint.build.identity.components,expected);
 assert.deepEqual((await (await createRuntime(f)).command('record')).components,expected);
});

async function recoveryFixture() {
 const f=await componentIntegrationFixture(true),original=f.run;
 await writeFile(path.join(f.root,'.gclient_entries'),'entries = {}\n');
 const head='cf028101182c506ba94048d0333bcf5fec2d2378',base='a'.repeat(40),tree='b'.repeat(40);
 const font='third_party/fontconfig/src',fontBase='b707078e6e8bb6fd115e2080e69b3194c05e4f1c';
 const counts=[27,2,6,2,1,1,2,4,1,3,1,4,23];
 const names=['third_party/angle','third_party/boringssl/src','third_party/dawn','third_party/devtools-frontend/src','third_party/ffmpeg','third_party/icu','third_party/libyuv','third_party/pdfium','third_party/perfetto','third_party/skia','third_party/sqlite','third_party/webrtc','v8'];
 const entries=[{repo:'src',patch_dir:'src/electron/patches/chromium'},{repo:`src/${font}`,patch_dir:'src/electron/patches/fontconfig'},...names.map((name,i)=>({repo:`src/${name}`,patch_dir:`src/electron/patches/test-${i}`}))];
 await mkdir(path.join(f.root,'src/.git'),{recursive:true});await mkdir(path.join(f.root,'src',font),{recursive:true});
 const electron=path.join(f.root,'src/electron');await mkdir(path.join(electron,'script/lib'),{recursive:true});
 await writeFile(path.join(electron,'script/lib/git.py'),"_LEGACY_UPSTREAM_HEAD = 'refs/patches/upstream-head'\nUPSTREAM_HEAD = (_LEGACY_UPSTREAM_HEAD + '-' + hashlib.md5(SCRIPT_DIR.encode()).hexdigest()[:8])\n");
 await mkdir(path.join(electron,'patches'),{recursive:true});
 await writeFile(path.join(electron,'patches/config.json'),JSON.stringify(entries));
 await writeFile(path.join(f.root,'src/DEPS'),`deps = {'src/${font}': {'url': 'https://example.invalid/@${fontBase}', 'condition': 'checkout_linux'}}`);
 for(let i=0;i<names.length;i++)await mkdir(path.join(f.root,'src',names[i],'.git'),{recursive:true});
 for(const entry of entries.filter(e=>e.repo!==`src/${font}`)) {
  const count=entry.repo==='src'?272:counts[names.indexOf(entry.repo.slice(4))];
  const directory=path.join(f.root,entry.patch_dir);await mkdir(directory,{recursive:true});
  const patches=Array.from({length:count},(_,i)=>`p${i}.patch`);
  await writeFile(path.join(directory,'.patches'),patches.join('\n')+'\n');
  for(const p of patches)await writeFile(path.join(directory,p),'harmless synthetic queue\n');
 }
 const commits=(count,isRoot)=>Array.from({length:count},(_,i)=>isRoot&&i===count-1?head:(i+1).toString(16).padStart(40,'0'));
 f.fault='none';f.hooks=0;
 f.run=async(file,args,options)=>{
  const src=path.join(f.root,'src'),isRoot=options.cwd===src,index=names.findIndex(n=>options.cwd===path.join(src,n));
  // Preserve all real source-variant/component guard queries in the fixture.
  const variant=f.manifest.componentVariants.find(v=>options.cwd===path.join(f.root,v.repoPath));
  const componentQuery=variant&&((args[0]==='rev-list'&&args.at(-1)===variant.commit)||['diff-tree','show','ls-tree','merge-base'].includes(args[0]));
  const sourceQuery=isRoot&&((args[0]==='rev-list'&&args.at(-1)===f.manifest.chromium.sourceVariant.commit)||['diff-tree','show','merge-base'].includes(args[0])||(args[0]==='ls-tree'&&(!args.includes('HEAD')||(!names.includes(args.at(-1))&&args.at(-1)!==font))));
  if(componentQuery||sourceQuery)return original(file,args,options);
  if(args[0]==='runhooks') {
   assert.equal(options.cwd,f.root);assert.equal(args.length,3);assert.equal(args[1],'--gclientfile');assert.equal(path.basename(args[2]),args[2]);
   assert.match(await readFile(path.join(f.root,'.browser-runtime.lock'),'utf8'),/recover-hooks/);
   assert.equal(JSON.parse(await readFile(path.join(f.root,'state.json'))).stage,'prepared');
   assert.ok(!(await readFile(path.join(f.root,'.gclient'),'utf8')).includes('custom_hooks'));
   assert.equal(await readFile(path.join(f.root,args[2]+'_entries'),'utf8'),'entries = {}\n');
   const alternate=await readFile(path.join(f.root,args[2]),'utf8');
   assert.match(alternate,/^solutions = \[/);
   const solutions=JSON.parse(alternate.slice('solutions = '.length).replace(/\bFalse\b/g,'false'));
   assert.deepEqual(solutions[0].custom_hooks,[{name:'patch_chromium'}]);
   assert.equal((alternate.match(/solutions\s*=/g)||[]).length,1);
   f.hooks++;if(f.fault==='hooks')throw new Error('remaining hooks failed');if(f.fault==='post')f.fault='dirt';return '';}
  if(options.cwd===path.join(src,font)&&args[0]==='rev-parse')return src+'\n';
  if(args[0]==='rev-parse'&&args.includes('--git-path'))return '.git/'+args.at(-1)+'\n';
  if(isRoot||index!==-1) {
   f.calls.push({file,args,...options});
   if(args[0]==='status')return isRoot?(f.fault==='dirt'?' M ordinary.txt\0':names.map(n=>` M ${n}\0`).join('')):'';
   if(args[0]==='ls-tree'||args[0]==='ls-files') {const name=args.at(-1),b=name===font?fontBase:base;return args[0]==='ls-tree'?`160000 commit ${b}\t${name}\0`:`160000 ${b} 0\t${name}\0`;}
   if(args[0]==='for-each-ref')return base+'\n';
   if(args[0]==='rev-parse')return args.includes('--show-toplevel')?options.cwd+'\n':args.at(-1).endsWith('^{tree}')?(f.fault==='tree'&&isRoot?'c'.repeat(40):tree)+'\n':(isRoot?head:'f'.repeat(40))+'\n';
   if(args[0]==='rev-list') {
    const list=commits(isRoot?272:counts[index],isRoot);if(!isRoot)list[list.length-1]='f'.repeat(40);
    if(args.includes('--parents')) {const c=args.at(-1),i=list.indexOf(c);return `${c} ${i===0?(isRoot?f.manifest.chromium.sourceVariant.commit:base):list[i-1]}\n`;}
    return (f.fault==='incomplete'&&isRoot?list.slice(1):list).join('\n')+'\n';
   }
   if(args[0]==='write-tree')return tree+'\n';
   if(['read-tree','apply','merge-base'].includes(args[0]))return '';
   assert.fail(`unexpected recovery Git ${args}`);
  }
  return original(file,args,options);
 };
 return f;
}
for(const fault of ['none','incomplete','tree','dirt','hooks','post','inprogress'])test(`recover-hooks ${fault} validates before checkpoint and preserves original config`,async()=>{
 const f=await recoveryFixture(),runtime=await createRuntime(f);
 await runtime.command('prepare');const config=await readFile(path.join(f.root,'.gclient'));
 if(fault==='inprogress')await mkdir(path.join(f.root,'src/.git/rebase-apply'),{recursive:true});
 f.fault=fault;
 if(fault==='none') {
  const result=await runtime.command('recover-hooks');assert.equal(result.stage,'synced');assert.equal(result.recovery.root.patches.length,272);assert.equal(result.recovery.children.length,13);
  assert.equal(result.recovery.controllerReceipt.independentlyVerified,false);
  await assert.rejects(runtime.command('recover-hooks'),/exactly prepared/);
 } else {
  const expected={incomplete:/commit count differs/,tree:/patch tree mismatch/,dirt:/unrecognized child/,hooks:/remaining hooks failed/,post:/unrecognized child/,inprogress:/in-progress Git operation/}[fault];
  await assert.rejects(runtime.command('recover-hooks'),expected);
  assert.equal(JSON.parse(await readFile(path.join(f.root,'state.json'))).stage,'prepared');
 }
 assert.deepEqual(await readFile(path.join(f.root,'.gclient')),config);
 await assert.rejects(readFile(path.join(f.root,'.browser-runtime.lock')),/ENOENT/);
 assert.equal(f.hooks,['none','hooks','post'].includes(fault)?1:0);
});


test('build and record invoke the pinned Ninja Python wrapper through one checked absolute interpreter',async()=>{
 const f=await configuredFixture(),runtime=await createRuntime(f);
 for(const stage of ['prepare','sync','configure'])await runtime.command(stage);
 await artifacts(f);await runtime.command('build');await runtime.command('record');
 const wrapper=path.join(f.root,'depot_tools/ninja.py'),calls=f.calls.filter(c=>c.args[0]===wrapper);
 assert.equal(calls.length,2);
 const probe=f.calls.find(c=>path.basename(c.file).startsWith('python3')&&c.args[0]==='--version');
 assert.ok(probe);assert.ok(path.isAbsolute(probe.file));assert.ok(!probe.file.startsWith(f.root+'/depot_tools/'));
 assert.ok(calls.every(c=>c.file===probe.file&&c.cwd===path.join(f.root,'src')&&c.shell===false&&c.env.PYTHONDONTWRITEBYTECODE==='1'));
 assert.deepEqual(calls[0].args,[wrapper,'-C',path.join(f.root,'src/out/LocalArm64'),'-j8','electron']);
 assert.deepEqual(calls[1].args,[wrapper,'-C',path.join(f.root,'src/out/LocalArm64'),'--version']);
 assert.ok(!f.calls.some(c=>c.file===path.join(f.root,'depot_tools/ninja')||c.file==='ninja'||c.args.includes('ensure_bootstrap')));
});
for(const fault of ['missing-binary','other-binary','missing-python','old-python','wrapper-failed'])test(`Ninja ${fault} fails closed and preserves configured checkpoint`,async()=>{
 const f=await configuredFixture();
 const original=f.run;
 if(fault==='missing-python')f.env={...process.env,PATH:path.join(f.root,'depot_tools')};
 if(fault==='old-python')f.run=(file,args,options)=>path.basename(file).startsWith('python3')&&args[0]==='--version'?'Python 2.7.18\n':original(file,args,options);
 if(fault==='wrapper-failed')f.run=(file,args,options)=>file==='/usr/bin/sandbox-exec'||args[0]===path.join(f.root,'depot_tools/ninja.py')?Promise.reject(new Error('wrapper failed')):original(file,args,options);
 const runtime=await createRuntime(f);for(const stage of ['prepare','sync','configure'])await runtime.command(stage);
 if(fault==='missing-binary')await rm(path.join(f.root,'src/third_party/ninja/ninja'));
 if(fault==='other-binary'){await mkdir(path.join(f.root,'src/electron/third_party/ninja'),{recursive:true});await writeFile(path.join(f.root,'src/electron/third_party/ninja/ninja'),'unexpected');}
 await assert.rejects(runtime.command('build'));
 assert.equal(JSON.parse(await readFile(path.join(f.root,'state.json'))).stage,'configured');
 assert.equal(f.calls.filter(c=>c.args[0]==='sync').length,1);
});

const pinnedTools=process.env.BROWSER_RUNTIME_PINNED_GCLIENT_EVAL_DIR;
for(const boundary of ['success','siso','remoteexec'])test(`real pinned Ninja wrapper ${boundary}`,{skip:!pinnedTools},async()=>{
 const {execFile}=await import('node:child_process');const {promisify}=await import('node:util');const exec=promisify(execFile);
 const f=await configuredFixture();await cp(pinnedTools,path.join(f.root,'depot_tools'),{recursive:true});
 await writeFile(path.join(f.root,'src/.gn'),'# harmless GN root marker\n');
 await mkdir(path.join(f.root,'src/electron/build/args'),{recursive:true});
 await writeFile(path.join(f.root,'src/electron/build/args/testing.gn'),'# harmless empty imported args\n');
 await writeFile(path.join(f.root,'src/third_party/ninja/ninja'),"#!/bin/sh\nprintf '1.12.1.fixture\\n'\n",{mode:0o755});
 await writeFile(path.join(f.root,'.gclient_entries'),"entries = {'src': '', 'src/electron': ''}\n");
 const original=f.run;let invoked=false;
 f.run=async(file,args,options)=>{
  if(file==='/usr/bin/sandbox-exec'||args[0]===path.join(f.root,'depot_tools/ninja.py')){
   invoked=true;
   if(boundary==='remoteexec')await writeFile(path.join(f.root,'src/out/LocalArm64/args.gn'),'use_remoteexec = true\n');
   const result=await exec(file,args,{...options,maxBuffer:1024*1024});
   assert.equal(result.stdout.trim(),'1.12.1.fixture');return result.stdout;
  }
  return original(file,args,options);
 };
 const runtime=await createRuntime(f);for(const stage of ['prepare','sync','configure'])await runtime.command(stage);
 await artifacts(f);
 if(boundary==='siso')await writeFile(path.join(f.root,'src/out/LocalArm64/.siso_deps'),'state');
 if(boundary==='success'){await runtime.command('build');const p=await runtime.command('record');assert.equal(p.host.ninja,'1.12.1.fixture');}
 else {await assert.rejects(runtime.command('build'),boundary==='siso'?/Siso state file/:/use_remoteexec=true/);assert.equal(JSON.parse(await readFile(path.join(f.root,'state.json'))).stage,'configured');}
 assert.equal(invoked,true);
});


test('selected SDK 26.5/25F70 is build-bound and distinct from default and bundle SDK 27.2',async()=>{
 const f=await configuredFixture(),runtime=await createRuntime(f);
 for(const stage of ['prepare','sync','configure'])await runtime.command(stage);
 await artifacts(f);await runtime.command('build');const p=await runtime.command('record');
 const expectedPath=path.join(f.root,'fixture-sdk/MacOSX26.5.sdk');
 assert.equal(p.gn.args.mac_sdk_path,'//out/LocalArm64/sdk/vunemi-selected/MacOSX26.5.sdk');
 assert.ok(f.calls.some(c=>c.args.includes('--list=mac_sdk_path')));
 assert.deepEqual(p.host.selectedSdk,{path:expectedPath,version:'26.5',buildVersion:'25F70',selection:'gn.args.mac_sdk_path',role:'compile sysroot',projection:{path:path.join(f.root,'src/out/LocalArm64/sdk/vunemi-selected/MacOSX26.5.sdk'),gnPath:'//out/LocalArm64/sdk/vunemi-selected/MacOSX26.5.sdk'}});
 assert.equal(p.host.defaultSdk.version,'27.2');assert.equal(p.host.defaultSdk.buildVersion,'26B118');
 assert.equal(p.host.bundleSdkMetadata.name,'macosx27.2');assert.equal(p.host.bundleSdkMetadata.buildVersion,'26B118');
 assert.equal(Object.hasOwn(p.host,'sdkVersion'),false);assert.equal(Object.hasOwn(p.host,'sdkPath'),false);
 const checkpoint=JSON.parse(await readFile(path.join(f.root,'state.json')));
 assert.deepEqual(checkpoint.build.identity.selectedSdk,p.host.selectedSdk);
});
for(const fault of ['effective-path','version','build'])test(`selected SDK ${fault} fails before build`,async()=>{
 const f=await configuredFixture(),original=f.run;
 if(fault==='effective-path')f.run=(file,args,options)=>args.includes('--list=mac_sdk_path')?'mac_sdk_path = "/wrong/SDK27.2.sdk"\n':original(file,args,options);
 else {
  const sdk=JSON.parse(await readFile(f.manifestFile)).tooling.macSdk.path;
  const file=fault==='version'?path.join(sdk,'SDKSettings.plist'):path.join(sdk,'System/Library/CoreServices/SystemVersion.plist');
  await writeFile(file,JSON.stringify(fault==='version'?{Version:'27.2',CanonicalName:'macosx27.2'}:{ProductVersion:'26.5',ProductBuildVersion:'wrong'}));
 }
 const runtime=await createRuntime(f);await runtime.command('prepare');await runtime.command('sync');
 await assert.rejects(runtime.command('configure'),fault==='effective-path'?/Effective GN argument mismatch: mac_sdk_path/:/Selected SDK/);
 assert.equal(JSON.parse(await readFile(path.join(f.root,'state.json'))).stage,'synced');
 assert.ok(!f.calls.some(c=>c.args[0]===path.join(f.root,'depot_tools/ninja.py')));
});
test('selected SDK metadata drift after build prevents provenance recording',async()=>{
 const f=await configuredFixture(),runtime=await createRuntime(f);
 for(const stage of ['prepare','sync','configure'])await runtime.command(stage);
 await artifacts(f);await runtime.command('build');
 const sdk=JSON.parse(await readFile(f.manifestFile)).tooling.macSdk.path;
 await writeFile(path.join(sdk,'System/Library/CoreServices/SystemVersion.plist'),JSON.stringify({ProductVersion:'26.5',ProductBuildVersion:'changed'}));
 await assert.rejects(runtime.command('record'),/Selected SDK/);
 await assert.rejects(readFile(path.join(f.root,'provenance.json')),/ENOENT/);
});


test('SDK projection is a narrow output symlink and preserves the upstream alias',async()=>{
 const f=await configuredFixture(),runtime=await createRuntime(f),m=JSON.parse(await readFile(f.manifestFile));
 const base=path.join(f.root,'src/out/LocalArm64/sdk'),alias=path.join(base,'vunemi-selected/MacOSX26.5.sdk');
 const upstream=path.join(base,'xcode_links/MacOSX27.2.sdk'),other=path.join(f.root,'fixture-sdk/MacOSX27.2.sdk');
 await mkdir(path.dirname(upstream),{recursive:true});await mkdir(other,{recursive:true});await symlink(other,upstream,'dir');
 const before=await readFile(path.join(m.tooling.macSdk.path,'SDKSettings.plist'));
 for(const stage of ['prepare','sync','configure'])await runtime.command(stage);
 assert.equal((await lstat(alias)).isSymbolicLink(),true);assert.equal(await readlink(alias),m.tooling.macSdk.path);assert.equal(await realpath(alias),m.tooling.macSdk.path);
 assert.equal(await readlink(upstream),other);assert.deepEqual(await readFile(path.join(m.tooling.macSdk.path,'SDKSettings.plist')),before);
 const inode=(await lstat(alias)).ino;await runtime.command('configure');assert.equal((await lstat(alias)).ino,inode);
});
for(const fault of ['file','directory','wrong-target','dangling','parent-symlink'])test(`SDK projection refuses existing ${fault} without replacement`,async()=>{
 const f=await configuredFixture(),runtime=await createRuntime(f),base=path.join(f.root,'src/out/LocalArm64/sdk'),alias=path.join(base,'vunemi-selected/MacOSX26.5.sdk');
 await mkdir(path.dirname(alias),{recursive:true});
 if(fault==='file')await writeFile(alias,'keep');
 if(fault==='directory')await mkdir(alias);
 if(fault==='wrong-target'||fault==='dangling')await symlink(fault==='dangling'?path.join(f.root,'missing'):f.root,alias,'dir');
 if(fault==='parent-symlink'){await rm(path.dirname(alias),{recursive:true});await symlink(path.join(f.root,'fixture-sdk'),path.dirname(alias),'dir');}
 const observed=await lstat(fault==='parent-symlink'?path.dirname(alias):alias);
 await runtime.command('prepare');await runtime.command('sync');
 await assert.rejects(runtime.command('configure'),/SDK projection/);
 assert.equal((await lstat(fault==='parent-symlink'?path.dirname(alias):alias)).ino,observed.ino);
 assert.equal(JSON.parse(await readFile(path.join(f.root,'state.json'))).stage,'synced');
});
test('SDK projection retarget after configure prevents Ninja execution',async()=>{
 const f=await configuredFixture(),runtime=await createRuntime(f),alias=path.join(f.root,'src/out/LocalArm64/sdk/vunemi-selected/MacOSX26.5.sdk');
 for(const stage of ['prepare','sync','configure'])await runtime.command(stage);
 await unlink(alias);await symlink(f.root,alias,'dir');
 await assert.rejects(runtime.command('build'),/SDK projection/);
 assert.ok(!f.calls.some(c=>c.args[0]===path.join(f.root,'depot_tools/ninja.py')));
});

const pinnedGN=process.env.BROWSER_RUNTIME_PINNED_GN;
test('actual pinned GN accepts controller SDK projection as sdk_inputs outputs', {skip:!pinnedGN},async()=>{
 const {execFile}=await import('node:child_process');const {promisify}=await import('node:util');const exec=promisify(execFile);
 const f=await configuredFixture(),src=path.join(f.root,'src');
 await writeFile(path.join(src,'.gn'),'buildconfig = "//BUILDCONFIG.gn"\n');
 await writeFile(path.join(src,'BUILDCONFIG.gn'),'set_default_toolchain("//:default")\n');
 await writeFile(path.join(src,'noop.py'),'# not executed\n');
 await mkdir(path.join(src,'electron/build/args'),{recursive:true});await writeFile(path.join(src,'electron/build/args/testing.gn'),'# fixture import\n');
 await writeFile(path.join(src,'BUILD.gn'),`declare_args() {
 use_remoteexec = false
 use_reclient = false
 use_siso = false
 mac_sdk_path = ""
}
toolchain("default") {
 tool("stamp") { command = "touch {{output}}" }
}
action("sdk_inputs") {
 script = "//noop.py"
 outputs = [ "$mac_sdk_path/usr/include/mach/exc.defs", "$mac_sdk_path/usr/include/mach/mach_exc.defs", "$mac_sdk_path/usr/include/mach/notify.defs" ]
}
`);
 const original=f.run;let generated=false,queried=false;
 f.run=async(file,args,options)=>{
  if(file===path.join(src,'buildtools/mac/gn')){
   if(args[0]==='gen')generated=true;
   if(args.includes('--list=mac_sdk_path'))queried=true;
   return (await exec(pinnedGN,args,{...options,maxBuffer:1024*1024})).stdout;
  }
  return original(file,args,options);
 };
 const runtime=await createRuntime(f);for(const stage of ['prepare','sync','configure'])await runtime.command(stage);
 assert.equal(generated,true);assert.equal(queried,true);
 assert.equal(JSON.parse(await readFile(path.join(f.root,'state.json'))).stage,'configured');
 const ninja=await readFile(path.join(src,'out/LocalArm64/toolchain.ninja'),'utf8');
 assert.ok(ninja.includes('sdk/vunemi-selected/MacOSX26.5.sdk/usr/include/mach/exc.defs'));
});


test('build uses one owned read-isolation profile and binds policy into identity and provenance',async()=>{
 const f=await configuredFixture(),original=f.run;let profile,profileHash;
 f.run=async(file,args,options)=>{
  if(file==='/usr/bin/sandbox-exec'){
   assert.equal(args[0],'-f');profile=args[1];assert.ok(profile.startsWith(f.root+'/'));
   assert.match(await readFile(path.join(f.root,'.browser-runtime.lock'),'utf8'),/build/);
   const text=await readFile(profile,'utf8');
   profileHash=createHash('sha256').update(text).digest('hex');
   assert.equal(text,`(version 1)\n(allow default)\n(deny file-read* (subpath ${JSON.stringify(f.ancestorNodeModules)}))\n`);
   assert.equal((await lstat(profile)).mode&0o777,0o600);
   assert.ok(path.isAbsolute(args[2]));assert.equal(args[3],path.join(f.root,'depot_tools/ninja.py'));
  }
  return original(file,args,options);
 };
 const runtime=await createRuntime(f);for(const stage of ['prepare','sync','configure'])await runtime.command(stage);
 await artifacts(f);await runtime.command('build');
 assert.ok(profile);await assert.rejects(readFile(profile),/ENOENT/);
 const checkpoint=JSON.parse(await readFile(path.join(f.root,'state.json'))),p=await runtime.command('record');
 assert.deepEqual(p.buildIsolation,checkpoint.build.identity.buildIsolation);
 assert.deepEqual(p.buildIsolation.deniedReadPaths,[f.ancestorNodeModules]);assert.equal(p.buildIsolation.scope,'build-subprocess-tree');
 assert.equal(p.buildIsolation.profileSha256,profileHash);
 assert.equal(f.calls.filter(c=>c.file==='/usr/bin/sandbox-exec').length,1);
});
for(const fault of ['sandbox-failed','symlink','not-ancestor'])test(`read isolation ${fault} fails closed and preserves configured`,async()=>{
 const f=await configuredFixture(),original=f.run;let profile;
 const unrelated=path.join(f.root,'.browser-runtime-isolation-existing.sb');await writeFile(unrelated,'keep');
 if(fault==='symlink'){await rm(f.ancestorNodeModules,{recursive:true});await symlink(f.root,f.ancestorNodeModules,'dir');}
 if(fault==='not-ancestor'){f.ancestorNodeModules=path.join(f.root,'nested/node_modules');await mkdir(f.ancestorNodeModules,{recursive:true});}
 f.run=async(file,args,options)=>{
  if(file==='/usr/bin/sandbox-exec'){profile=args[1];throw new Error('sandbox refused');}
  return original(file,args,options);
 };
 const runtime=await createRuntime(f);for(const stage of ['prepare','sync','configure'])await runtime.command(stage);
 await assert.rejects(runtime.command('build'),fault==='sandbox-failed'?/sandbox refused/:/Build isolation/);
 assert.equal(JSON.parse(await readFile(path.join(f.root,'state.json'))).stage,'configured');
 if(profile)await assert.rejects(readFile(profile),/ENOENT/);
 assert.equal(await readFile(unrelated,'utf8'),'keep');
 assert.ok(!f.calls.some(c=>c.args[0]===path.join(f.root,'depot_tools/ninja.py')));
});
test('real build sandbox denies ancestor reads in child processes while source and sibling remain readable',async()=>{
 const {execFile}=await import('node:child_process');const {promisify}=await import('node:util');const exec=promisify(execFile);
 const f=await configuredFixture(),original=f.run,blocked=path.join(f.ancestorNodeModules,'private-fixture.txt'),allowed=path.join(f.root,'allowed.txt'),sibling=f.ancestorNodeModules+'-sibling';
 await writeFile(blocked,'unchanged');await writeFile(allowed,'source');await mkdir(sibling);await writeFile(path.join(sibling,'allowed.txt'),'sibling');
 let executed=false;
 f.run=async(file,args,options)=>{
  if(file==='/usr/bin/sandbox-exec'){
   const script=`const fs=require('fs'),cp=require('child_process');
    const blocked=process.argv[1],allowed=process.argv[2],sibling=process.argv[3];
    function denied(p){try{fs.readFileSync(p);throw Error('read unexpectedly allowed')}catch(e){if(!['EACCES','EPERM'].includes(e.code))throw e;}}
    denied(blocked);if(fs.readFileSync(allowed,'utf8')!=='source'||fs.readFileSync(sibling,'utf8')!=='sibling')process.exit(2);
    const child=cp.spawnSync(process.execPath,['-e',"try{require('fs').readFileSync(process.argv[1]);process.exit(3)}catch(e){if(!['EACCES','EPERM'].includes(e.code))throw e}",blocked]);if(child.status!==0)throw Error('child read policy failed: '+child.stderr);`;
   await exec(file,args.slice(0,2).concat([process.execPath,'-e',script,blocked,allowed,path.join(sibling,'allowed.txt')]),options);executed=true;return '';
  }
  return original(file,args,options);
 };
 const runtime=await createRuntime(f);for(const stage of ['prepare','sync','configure'])await runtime.command(stage);
 await artifacts(f);await runtime.command('build');assert.equal(executed,true);assert.equal(await readFile(blocked,'utf8'),'unchanged');
 assert.deepEqual((await readdir(f.root)).filter(n=>n.startsWith('.browser-runtime-isolation-')),[]);
});


test('build PATH selects pinned GN before depot_tools and binds exact tool identity',async()=>{
 const f=await configuredFixture(),runtime=await createRuntime(f);
 for(const stage of ['prepare','sync','configure'])await runtime.command(stage);
 await artifacts(f);await runtime.command('build');const p=await runtime.command('record');
 const gn=path.join(f.root,'src/buildtools/mac/gn'),build=f.calls.find(c=>c.file==='/usr/bin/sandbox-exec');
 assert.deepEqual(build.env.PATH.split(path.delimiter).slice(0,2),[path.dirname(gn),path.join(f.root,'depot_tools')]);
 assert.equal(f.calls.find(c=>c.args[0]==='gen').env.PATH.split(path.delimiter)[0],path.join(f.root,'depot_tools'));
 assert.deepEqual(p.buildTools.gn,{path:gn,version:'2554 (fixture)',selection:'build PATH before depot_tools'});
 assert.equal(p.host.gn,p.buildTools.gn.version);assert.equal(p.host.gnPath,gn);
 assert.deepEqual(JSON.parse(await readFile(path.join(f.root,'state.json'))).build.identity.buildTools,p.buildTools);
});
for(const fault of ['missing','symlink','non-executable'])test(`build GN ${fault} refuses PATH fallback`,async()=>{
 const f=await configuredFixture(),runtime=await createRuntime(f);
 for(const stage of ['prepare','sync','configure'])await runtime.command(stage);
 const gn=path.join(f.root,'src/buildtools/mac/gn');await unlink(gn);
 if(fault==='symlink')await symlink(process.execPath,gn);
 if(fault==='non-executable')await writeFile(gn,'not executable',{mode:0o644});
 await assert.rejects(runtime.command('build'));
 assert.ok(!f.calls.some(c=>c.file==='/usr/bin/sandbox-exec'));
 assert.equal(JSON.parse(await readFile(path.join(f.root,'state.json'))).stage,'configured');
});
test('nested bare gn resolves the pinned binary despite a failing depot_tools wrapper',async()=>{
 const {execFile}=await import('node:child_process');const {promisify}=await import('node:util');const exec=promisify(execFile);
 const f=await configuredFixture(),original=f.run;let probed=false;
 await writeFile(path.join(f.root,'depot_tools/gn'),'#!/bin/sh\necho missing-python-shim >&2\nexit 17\n',{mode:0o755});
 f.run=async(file,args,options)=>{
  if(file==='/usr/bin/sandbox-exec'){
   const script="const r=require('child_process').spawnSync('gn',['args','--list','--short','-C','.'],{encoding:'utf8'});if(r.status!==0)throw Error(r.stderr);process.stdout.write(r.stdout);";
   const result=await exec(file,args.slice(0,2).concat([process.execPath,'-e',script]),options);
   assert.equal(result.stdout.trim(),'2554 (fixture)');probed=true;return '';
  }
  return original(file,args,options);
 };
 const runtime=await createRuntime(f);for(const stage of ['prepare','sync','configure'])await runtime.command(stage);
 await artifacts(f);await runtime.command('build');assert.equal(probed,true);
});

test('changed pinned GN version after build invalidates provenance recording',async()=>{
 const f=await configuredFixture(),original=f.run;let changed=false;
 f.run=(file,args,options)=>changed&&file===path.join(f.root,'src/buildtools/mac/gn')&&args[0]==='--version'?'changed GN version\n':original(file,args,options);
 const runtime=await createRuntime(f);for(const stage of ['prepare','sync','configure'])await runtime.command(stage);
 await artifacts(f);await runtime.command('build');changed=true;
 await assert.rejects(runtime.command('record'),/Build identity differs/);
 await assert.rejects(readFile(path.join(f.root,'provenance.json')),/ENOENT/);
});

async function nativeRuntimeFixture(t){
 const f=await configuredFixture();t.after(()=>rm(path.dirname(f.root),{recursive:true,force:true}));
 const tooling=path.join(f.root,'tooling'),scripts=path.join(tooling,'scripts'),queue=path.join(tooling,'runtime/patches/electron');
 await mkdir(scripts,{recursive:true});await mkdir(queue,{recursive:true});
 for(const name of ['browser-runtime.mjs','browser-runtime-electron-variant.mjs','browser-runtime-patched-links.mjs','browser-runtime-recover-hooks.mjs','browser-runtime-components.mjs','browser-runtime-omission.mjs'])await cp(new URL(name,import.meta.url),path.join(scripts,name));
 const patch='diff --git a/harmless.txt b/harmless.txt\n--- a/harmless.txt\n+++ b/harmless.txt\n@@ -1 +1 @@\n-base\n+native fixture\n';
 await writeFile(path.join(queue,'native-auth.patch'),patch);await writeFile(path.join(queue,'.patches'),'native-auth.patch\n');
 const patches=[{name:'native-auth.patch',sha256:createHash('sha256').update(patch).digest('hex')}];
 const manifest=JSON.parse(await readFile(f.manifestFile));
 manifest.electron.sourceVariant={commit:'a'.repeat(40),upstreamCommit:commit,patches};
 await writeFile(f.manifestFile,JSON.stringify(manifest));
 const original=f.run;
 f.run=async(file,args,options)=>{
  if(file==='git'&&options.cwd===path.join(f.root,'src/electron')){
   f.calls.push({file,args,...options});
   if(args[0]==='rev-parse'&&args[1]==='--show-toplevel')return options.cwd+'\n';
   if(args[0]==='rev-parse'&&args[1]==='HEAD')return manifest.electron.sourceVariant.commit+'\n';
   if(args[0]==='rev-list'&&args.includes('--reverse'))return manifest.electron.sourceVariant.commit+'\n';
   if(args[0]==='rev-list'&&args.includes('--parents'))return `${manifest.electron.sourceVariant.commit} ${commit}\n`;
   if(args[0]==='write-tree'||(args[0]==='rev-parse'&&args[1].endsWith('^{tree}')))return 'b'.repeat(40)+'\n';
   if(args[0]==='read-tree'||args[0]==='apply')return '';
  }
  if(args[0]==='revinfo')return `src/electron: https://github.com/electron/electron@${manifest.electron.sourceVariant.commit}\n`;
  return original(file,args,options);
 };
 const {pathToFileURL}=await import('node:url');
 const mod=await import(pathToFileURL(path.join(scripts,'browser-runtime.mjs')));
 return {...f,mod,manifest,queue,patches};
}
test('Electron native variant prepares and syncs its exact revision and records proof through build identity',async t=>{
 const f=await nativeRuntimeFixture(t),runtime=await f.mod.createRuntime(f);
 for(const stage of ['prepare','sync','configure'])await runtime.command(stage);
 assert.ok(f.calls.find(c=>c.args[0]==='sync').args.includes('src/electron@'+'a'.repeat(40)));
 await artifacts(f);await runtime.command('build');const p=await runtime.command('record');
 assert.equal(p.electron.commit,commit);assert.equal(p.electron.actualCommit,'a'.repeat(40));
 const expected={base:commit,head:'a'.repeat(40),patches:f.patches,queueDigest:createHash('sha256').update(JSON.stringify(f.patches)).digest('hex')};
 assert.deepEqual(p.electron.patchProof,expected);
 assert.deepEqual(JSON.parse(await readFile(path.join(f.root,'state.json'))).build.identity.electron.patchProof,expected);
});
for(const fault of ['wrong HEAD','dirty source','patch tamper','depot revision'])test(`native Electron ${fault} prevents sync`,async t=>{
 const f=await nativeRuntimeFixture(t),runtime=await f.mod.createRuntime(f);await runtime.command('prepare');
 if(fault==='patch tamper')await writeFile(path.join(f.queue,'native-auth.patch'),'tampered');
 const original=f.run;
 const run=(file,args,options)=>{
  if(options.cwd===path.join(f.root,'src/electron')){
   if(fault==='wrong HEAD'&&args[0]==='rev-parse'&&args[1]==='HEAD')return '0'.repeat(40);
   if(fault==='dirty source'&&args[0]==='status')return ' M harmless.txt\0';
  }
  if(fault==='depot revision'&&options.cwd.endsWith('depot_tools')&&args[0]==='rev-parse')return '0'.repeat(40);
  return original(file,args,options);
 };
 const changed=await f.mod.createRuntime({...f,run});await assert.rejects(changed.command('sync'));
 assert.ok(!f.calls.some(c=>c.args[0]==='sync'));
});
test('native Electron changed queue cannot reuse a completed build checkpoint',async t=>{
 const f=await nativeRuntimeFixture(t),runtime=await f.mod.createRuntime(f);
 for(const stage of ['prepare','sync','configure'])await runtime.command(stage);
 await artifacts(f);await runtime.command('build');
 await writeFile(path.join(f.queue,'native-auth.patch'),'changed');
 await assert.rejects(runtime.command('record'),/patch hash/);
 await assert.rejects(readFile(path.join(f.root,'provenance.json')));
});
test('native Electron new exact commit cannot record stale baseline artifacts',async t=>{
 const f=await nativeRuntimeFixture(t),runtime=await f.mod.createRuntime(f);
 for(const stage of ['prepare','sync','configure'])await runtime.command(stage);
 await artifacts(f);await runtime.command('build');
 f.manifest.electron.sourceVariant.commit='d'.repeat(40);await writeFile(f.manifestFile,JSON.stringify(f.manifest));
 await assert.rejects((await f.mod.createRuntime(f)).command('record'),/identity differs/i);
});

test('new Electron checkout acquisition selects the variant and proves it before prepared',async t=>{
 const f=await nativeRuntimeFixture(t);await rm(path.join(f.root,'src/electron'),{recursive:true,force:true});
 const original=f.run;f.run=async(file,args,options)=>{
  if(file==='git'&&args[0]==='clone'&&args.at(-1)===path.join(f.root,'src/electron')){
   f.calls.push({file,args,...options});await mkdir(path.join(f.root,'src/electron/.git'),{recursive:true});return '';
  }
  return original(file,args,options);
 };
 const runtime=await f.mod.createRuntime(f);await runtime.command('prepare');
 assert.ok(f.calls.some(c=>c.args[0]==='checkout'&&c.args[1]==='--detach'&&c.args[2]==='a'.repeat(40)));
 assert.equal(JSON.parse(await readFile(path.join(f.root,'state.json'))).stage,'prepared');
});
test('post-sync native Electron tampering cannot mark the source synced',async t=>{
 const f=await nativeRuntimeFixture(t),runtime=await f.mod.createRuntime(f);await runtime.command('prepare');
 const original=f.run;f.run=async(file,args,options)=>{
  const value=await original(file,args,options);
  if(args[0]==='sync')await writeFile(path.join(f.queue,'native-auth.patch'),'modified by hooks');
  return value;
 };
 await assert.rejects((await f.mod.createRuntime(f)).command('sync'),/patch hash/);
 assert.equal(JSON.parse(await readFile(path.join(f.root,'state.json'))).stage,'prepared');
});

test('explicit reconfigure from recorded preserves baseline backup and invalidates its build identity',async t=>{
 const f=await nativeRuntimeFixture(t),runtime=await f.mod.createRuntime(f);
 for(const stage of ['prepare','sync','configure'])await runtime.command(stage);
 await artifacts(f);await runtime.command('build');await runtime.command('record');
 const backup=path.join(f.root,'baseline-20261208');await mkdir(backup);
 await cp(path.join(f.root,'src/out/LocalArm64/Electron.app'),path.join(backup,'Electron.app'),{recursive:true});
 await cp(path.join(f.root,'provenance.json'),path.join(backup,'provenance.json'));
 const oldProvenance=await readFile(path.join(backup,'provenance.json'));
 const oldBinary=await readFile(path.join(backup,'Electron.app/Contents/MacOS/Electron'));
 f.manifest.electron.sourceVariant.commit='d'.repeat(40);await writeFile(f.manifestFile,JSON.stringify(f.manifest));
 const changed=await f.mod.createRuntime(f);await changed.command('configure');
 const state=JSON.parse(await readFile(path.join(f.root,'state.json')));
 assert.equal(state.stage,'configured');assert.equal(state.build,undefined);
 assert.deepEqual(await readFile(path.join(backup,'provenance.json')),oldProvenance);
 assert.deepEqual(await readFile(path.join(backup,'Electron.app/Contents/MacOS/Electron')),oldBinary);
 await assert.rejects(changed.command('record'),/requires built/);
});
