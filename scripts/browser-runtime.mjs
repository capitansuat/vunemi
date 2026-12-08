import { electronRevision, electronPatchProof, validateElectronVariant } from './browser-runtime-electron-variant.mjs';
import { validateHookRecovery, runRemainingHooks } from './browser-runtime-recover-hooks.mjs';
import { validatePatchedGitlinks } from './browser-runtime-patched-links.mjs';
import { componentRevisionArgs, validateComponentVariants } from './browser-runtime-components.mjs';
import { sourceRevisionArgs, validateSourceVariant } from './browser-runtime-omission.mjs';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, mkdir, readFile, writeFile, rename, readdir, lstat, realpath, open, unlink, symlink, readlink } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const manifestPath = fileURLToPath(new URL('../runtime/manifest.json', import.meta.url));
const commands = ['status', 'prepare', 'sync', 'recover-hooks', 'configure', 'build', 'record'];
const exists = async p => access(p).then(() => true, () => false);
const sha256 = async p => {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(p)) hash.update(chunk);
  return hash.digest('hex');
};
const execute = (file, args, options) => new Promise((resolve, reject) => {
  const { stream = false, ...spawnOptions } = options;
  const child = spawn(file, args, { ...spawnOptions, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  let overflow = false;
  child.stdout.on('data', data => {
    if (stream) process.stdout.write(data);
    else if (Buffer.byteLength(output) + data.length <= 16 * 1024 * 1024) output += data;
    else { overflow = true; child.kill(); }
  });
  child.stderr.on('data', data => process.stderr.write(data));
  child.on('error', reject);
  child.on('close', code => code === 0 && !overflow ? resolve(output) : reject(new Error(`${file} exited ${code}`)));
});

export async function createRuntime({ root, run = execute, env = process.env, manifestFile = manifestPath, ancestorNodeModules = path.join(os.homedir(), 'node_modules') } = {}) {
  if (!root || !path.isAbsolute(root) || path.resolve(root) === path.parse(root).root) throw new Error('--root must be an absolute non-filesystem-root path');
  root = path.resolve(root);
  if (/(^|\/)(Mobile Documents|CloudStorage)(\/|$)/.test(root)) throw new Error('source root must be outside cloud storage');
  const manifestBytes = await readFile(manifestFile);
  const manifest = JSON.parse(manifestBytes);
  const chromiumRevisionArgs = sourceRevisionArgs(manifest);
  const componentArgs = componentRevisionArgs(manifest);
  const electronCommit = electronRevision(manifest);
  const loadedManifestSha256 = createHash('sha256').update(manifestBytes).digest('hex');
  const at = relative => path.join(root, relative);
  const depot = at('depot_tools');
  const source = at('src/electron');
  const output = at(manifest.target.output);
  const argsText = `import("${manifest.gn.import}")\n` + Object.entries(manifest.gn.args).map(([key, value]) => `${key} = ${JSON.stringify(value)}\n`).join('');
  const gclientText = `solutions = [{ "name": "src/electron", "url": "${manifest.electron.url}", "deps_file": "DEPS", "managed": False, "custom_deps": {}, "custom_vars": {} }]\n`;
  const cleanEnv = { ...env, PATH: `${depot}${path.delimiter}${env.PATH ?? ''}`, DEPOT_TOOLS_UPDATE: '0', DEPOT_TOOLS_WIN_TOOLCHAIN: '0' };
  const call = (file, args, cwd = root, stream = false) => run(file, args, { cwd, env: cleanEnv, shell: false, stream });
  const git = async (cwd, args) => (await call('git', args, cwd)).trim();
  let checkedPython;
  async function pythonInterpreter() {
    if (checkedPython) return checkedPython;
    // Resolve from the inherited PATH, before adding depot_tools' bootstrap shim.
    // Once selected, use this absolute interpreter; never fall back after failure.
    for (const directory of (env.PATH ?? '').split(path.delimiter)) {
      if (!path.isAbsolute(directory)) continue;
      const candidate = path.join(directory, 'python3');
      let resolved;
      try { resolved = await realpath(candidate); }
      catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') continue; throw error; }
      if (resolved === root || resolved.startsWith(root + path.sep)) continue;
      if (!(await lstat(resolved)).isFile()) throw new Error('Python interpreter must be a regular executable');
      await access(resolved, 1);
      const version = (await call(resolved, ['--version'])).trim();
      const match = /^Python 3\.(\d+)\.\d+(?:\S*)?$/.exec(version);
      if (!match || Number(match[1]) < 9) throw new Error('Ninja wrapper requires an existing Python 3.9 or newer');
      checkedPython = resolved;
      return resolved;
    }
    throw new Error('No existing Python 3 outside the source/depot_tools root on inherited PATH');
  }
  const isolationProfile = denied => `(version 1)\n(allow default)\n(deny file-read* (subpath ${JSON.stringify(denied)}))\n`;
  async function buildIsolationPolicy() {
    const denied = ancestorNodeModules;
    const fail = () => { throw new Error('Build isolation requires a canonical ancestor node_modules outside source and tooling'); };
    if (typeof denied !== 'string' || !path.isAbsolute(denied) || path.resolve(denied) !== denied
      || path.basename(denied) !== 'node_modules' || /[\x00-\x1f\x7f]/.test(denied)) fail();
    const parent = path.dirname(denied);
    if (!root.startsWith(parent + path.sep) || root === denied || root.startsWith(denied + path.sep)) fail();
    if (await realpath(parent) !== parent || await realpath(denied) !== denied) fail();
    const stat = await lstat(denied);
    if (!stat.isDirectory() || stat.isSymbolicLink()) fail();
    const python = await pythonInterpreter();
    if (python === denied || python.startsWith(denied + path.sep)) fail();
    const launcher = '/usr/bin/sandbox-exec';
    if (await realpath(launcher) !== launcher || !(await lstat(launcher)).isFile()) throw new Error('Build isolation launcher is unavailable');
    await access(launcher, 1);
    return { kind: 'macos-seatbelt-read-denial', version: 1, scope: 'build-subprocess-tree',
      deniedReadPaths: [denied], profileSha256: createHash('sha256').update(isolationProfile(denied)).digest('hex') };
  }
  async function isolatedBuild(policy, python, args, options) {
    if (JSON.stringify(await buildIsolationPolicy()) !== JSON.stringify(policy)) throw new Error('Build isolation policy changed before launch');
    const profile = at(`.browser-runtime-isolation-${randomUUID()}.sb`);
    const bytes = isolationProfile(policy.deniedReadPaths[0]);
    let owned;
    try {
      const handle = await open(profile, 'wx', 0o600);
      try { owned = await handle.stat(); await handle.writeFile(bytes); } finally { await handle.close(); }
      return await run('/usr/bin/sandbox-exec', ['-f', profile, python, ...args], options);
    } finally {
      if (owned) {
        const current = await lstat(profile);
        if (!current.isFile() || current.ino !== owned.ino || current.dev !== owned.dev) throw new Error('Build isolation profile replaced; refusing unrelated cleanup');
        await unlink(profile);
      }
    }
  }
  async function pinnedGN() {
    const file = at('src/buildtools/mac/gn');
    if (await realpath(file) !== file || !(await lstat(file)).isFile()) throw new Error('Build GN must be the canonical pinned source binary');
    await access(file, 1);
    const version = (await call(file, ['--version'], at('src'))).trim();
    if (!version) throw new Error('Missing pinned GN version');
    return { path: file, version, selection: 'build PATH before depot_tools' };
  }
  async function ninja(args, stream = false, isolation) {
    const binary = at('src/third_party/ninja/ninja');
    if (await realpath(binary) !== binary || !(await lstat(binary)).isFile()) throw new Error('Missing canonical DEPS Ninja binary');
    await access(binary, 1);
    // The pinned wrapper searches these roots in a set; refuse a competing binary
    // rather than let it select another tool or fall through to PATH Ninja.
    for (const base of [source, root]) {
      const other = path.join(base, 'third_party/ninja/ninja');
      if (await exists(other) && await realpath(other) !== binary) throw new Error('Unexpected competing Ninja binary');
    }
    const wrapper = path.join(depot, 'ninja.py');
    if (await realpath(wrapper) !== wrapper || !(await lstat(wrapper)).isFile()) throw new Error('Missing canonical pinned Ninja wrapper');
    const python = await pythonInterpreter();
    const commandArgs = [wrapper, '-C', output, ...args];
    const options = { cwd: at('src'), env: { ...cleanEnv, PYTHONDONTWRITEBYTECODE: '1' }, shell: false, stream };
    if (isolation) {
      const gn = await pinnedGN();
      options.env.PATH = `${path.dirname(gn.path)}${path.delimiter}${cleanEnv.PATH}`;
      return isolatedBuild(isolation, python, commandArgs, options);
    }
    return run(python, commandArgs, options);
  }

  const readJSON = async name => JSON.parse(await readFile(at(name), 'utf8'));
  const atomic = async (name, content) => {
    const temporary = at(`${name}.${process.pid}.tmp`);
    await writeFile(temporary, content, { flag: 'wx' });
    await rename(temporary, at(name));
  };
  const save = async state => atomic('state.json', JSON.stringify(state, null, 2) + '\n');
  async function state() {
    return await exists(at('state.json')) ? readJSON('state.json') : { schemaVersion: 1, stage: 'unprepared' };
  }
  async function validateCheckout(directory, url, revision) {
    if (!(await realpath(directory)).startsWith(root + path.sep)) throw new Error('Checkout escapes source root');
    if (!await exists(path.join(directory, '.git'))) throw new Error(`${directory}: not a Git checkout; refusing replacement`);
    const origin = await git(directory, ['remote', 'get-url', 'origin']);
    // Allow only the exact manifest HTTPS GitHub repository plus Git's .git suffix.
    // Avoid URL parsing that could also normalize credentials, ports or path segments.
    const githubAlias = /^https:\/\/github\.com\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/.test(url)
      && !url.endsWith('.git') && origin === `${url}.git`;
    if (origin !== url && !githubAlias) throw new Error(`${directory}: wrong origin`);
    if (await git(directory, ['rev-parse', 'HEAD']) !== revision) throw new Error(`${directory}: wrong revision; refusing reset`);
    if (await git(directory, ['status', '--porcelain', '--untracked-files=no', '--ignore-submodules=none'])) throw new Error(`${directory}: tracked source changes are not supported`);
  }
  async function validateSources() {
    await validateCheckout(depot, manifest.tooling.depotToolsUrl, manifest.tooling.depotToolsCommit);
    await validateCheckout(source, manifest.electron.url, electronCommit);
    return validateElectronVariant({ root, manifest, run: (file, args, options) => run(file, args, { ...options, env: { ...cleanEnv, ...options.env } }) });
  }
  async function acquire(relative, url, revision, ref) {
    const directory = at(relative);
    if (await exists(directory)) {
      if ((await readdir(directory)).length) return validateCheckout(directory, url, revision);
    }
    await mkdir(path.dirname(directory), { recursive: true });
    await call('git', ['clone', '--no-checkout', ...(ref ? ['--branch', ref] : []), url, directory], root, true);
    await call('git', ['checkout', '--detach', revision], directory, true);
    await validateCheckout(directory, url, revision);
  }
  async function validateGclient() {
    const text = await readFile(at('.gclient'), 'utf8');
    // Parse only gclient's generated literal subset; never evaluate Python.
    try {
      const match = /^\s*solutions\s*=\s*([\s\S]+?)\s*$/.exec(text);
      if (!match) throw new Error();
      const solutions = JSON.parse(match[1].replaceAll("'", '"').replace(/\bFalse\b/g, 'false').replace(/,\s*([}\]])/g, '$1'));
      if (!Array.isArray(solutions) || solutions.length !== 1) throw new Error();
      const solution = solutions[0];
      const allowed = { name: 'src/electron', url: manifest.electron.url, deps_file: 'DEPS', managed: false, custom_deps: {}, custom_vars: {}, safesync_url: '' };
      if (solution.name !== allowed.name || solution.url !== allowed.url || solution.managed !== false) throw new Error();
      for (const [key, value] of Object.entries(solution)) {
        if (!(key in allowed) || JSON.stringify(value) !== JSON.stringify(allowed[key])) throw new Error();
      }
    } catch { throw new Error('Unexpected .gclient configuration; review manually'); }
  }
  async function components() {
    return validateComponentVariants(manifest, async (repoPath, args) => {
      const directory = at(repoPath);
      const canonicalRoot = await realpath(root);
      const canonical = await realpath(directory);
      if (canonical !== directory || !canonical.startsWith(canonicalRoot + path.sep)) throw new Error('Component checkout escapes canonical source root');
      if (!await exists(path.join(directory, '.git'))) throw new Error('Component is not a Git checkout');
      return call('git', args, directory);
    });
  }
  async function revisions() {
    const electronProof = await validateSources();
    const patchDependencies = await validatePatchedGitlinks({ root, manifest, run: (file, args, options) => run(file, args, { ...options, env: { ...cleanEnv, ...options.env } }) });
    await git(at('src'), ['merge-base', '--is-ancestor', manifest.chromium.baseCommit, 'HEAD']);
    await validateSourceVariant(manifest, args => call('git', args, at('src')));
    const deps = await readFile(path.join(source, 'DEPS'), 'utf8');
    if (!deps.includes(manifest.chromium.version) || !deps.includes(manifest.tooling.nodeVersion.replace(/^v/, ''))) throw new Error('DEPS does not match pinned Chromium/Node versions');
    return { patchDependencies, components: await components(), electron: { ...manifest.electron, actualCommit: await git(source, ['rev-parse', 'HEAD']), ...(electronProof ? { patchProof: electronProof } : {}) }, chromium: { ...manifest.chromium, baseIsAncestor: true, patchedHead: await git(at('src'), ['rev-parse', 'HEAD']) } };
  }
  async function effectiveGN() {
    if (await readFile(path.join(output, 'args.gn'), 'utf8') !== argsText) throw new Error('GN args changed; configure again');
    for (const [key, value] of Object.entries(manifest.gn.args)) {
      const result = await call(at('src/buildtools/mac/gn'), ['args', output, `--list=${key}`, '--short'], at('src'));
      const expression = new RegExp(`(?:^|\\n)${key}\\s*=\\s*${JSON.stringify(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(?:\\n|$)`);
      if (!expression.test(result.trim())) throw new Error(`Effective GN argument mismatch: ${key}`);
    }
  }
  async function plist(file) {
    return JSON.parse(await call('/usr/bin/plutil', ['-convert', 'json', '-o', '-', file]));
  }
  async function sdkProjection(sdk, create = false) {
    const projection = path.join(output, 'sdk/vunemi-selected/MacOSX26.5.sdk');
    const relative = path.relative(at('src'), projection);
    const gnPath = `//${relative.split(path.sep).join('/')}`;
    if (relative.startsWith('..') || path.isAbsolute(relative) || manifest.gn.args.mac_sdk_path !== gnPath) throw new Error('SDK projection GN path does not match configured output');
    if (await realpath(output) !== output) throw new Error('SDK projection output must be canonical');
    for (const directory of [path.join(output, 'sdk'), path.dirname(projection)]) {
      if (create) {
        try { await mkdir(directory); } catch (error) { if (error.code !== 'EEXIST') throw error; }
      }
      const stat = await lstat(directory);
      if (!stat.isDirectory() || stat.isSymbolicLink() || await realpath(directory) !== directory) throw new Error('SDK projection parent must be a canonical directory');
    }
    let stat;
    try { stat = await lstat(projection); }
    catch (error) {
      if (error.code !== 'ENOENT' || !create) throw new Error('SDK projection is missing or invalid', { cause: error });
      // Create only a missing dedicated link. Never replace an existing entry.
      try { await symlink(sdk, projection, 'dir'); } catch (error) { if (error.code !== 'EEXIST') throw error; }
      stat = await lstat(projection);
    }
    if (!stat.isSymbolicLink() || await readlink(projection) !== sdk || await realpath(projection) !== sdk) throw new Error('SDK projection must point exactly to the validated SDK');
    return { path: projection, gnPath };
  }
  async function selectedSDK({ projected = true } = {}) {
    const expected = manifest.tooling.macSdk;
    const sdk = expected?.path;
    if (!path.isAbsolute(sdk ?? '') || !expected || expected.version !== '26.5'
      || expected.buildVersion !== '25F70') throw new Error('Selected SDK requires the pinned 26.5/25F70 metadata');
    if (await realpath(sdk) !== sdk || !(await lstat(sdk)).isDirectory()) throw new Error('Selected SDK must be a canonical directory');
    const settingsPath = path.join(sdk, 'SDKSettings.plist');
    const systemPath = path.join(sdk, 'System/Library/CoreServices/SystemVersion.plist');
    if (await realpath(settingsPath) !== settingsPath || await realpath(systemPath) !== systemPath) throw new Error('Selected SDK metadata must be canonical');
    const settings = await plist(settingsPath);
    const system = await plist(systemPath);
    if (settings.Version !== expected.version || settings.CanonicalName !== `macosx${expected.version}`
      || system.ProductVersion !== expected.version || system.ProductBuildVersion !== expected.buildVersion) throw new Error('Selected SDK version/build mismatch');
    return { path: sdk, version: settings.Version, buildVersion: system.ProductBuildVersion,
      selection: 'gn.args.mac_sdk_path', role: 'compile sysroot',
      ...(projected ? { projection: await sdkProjection(sdk) } : {}) };
  }
  async function bundleSDKMetadata() {
    const file = path.resolve(path.dirname(at(manifest.target.executable)), '../Info.plist');
    if (!file.startsWith(root + path.sep) || await realpath(file) !== file) throw new Error('Bundle SDK metadata escapes canonical output');
    const info = await plist(file);
    if (typeof info.DTSDKName !== 'string' || !info.DTSDKName || typeof info.DTSDKBuild !== 'string' || !info.DTSDKBuild) throw new Error('Missing bundle SDK metadata');
    return { name: info.DTSDKName, buildVersion: info.DTSDKBuild,
      source: file, role: 'built Info.plist labels from upstream Xcode discovery; not compile sysroot' };
  }
  async function buildIdentity() {
    const manifestSha256 = await sha256(manifestFile);
    if (manifestSha256 !== loadedManifestSha256) throw new Error('Manifest changed during invocation; restart and rebuild');
    const observed = await revisions();
    await effectiveGN();
    const selectedSdk = await selectedSDK();
    const buildIsolation = await buildIsolationPolicy();
    const buildTools = { gn: await pinnedGN() };
    const gclientRevinfo = await call(path.join(depot, 'gclient'), ['revinfo', '-a']);
    if (!gclientRevinfo.trim()) throw new Error('Missing full gclient revinfo');
    return { manifestSha256, ...observed, selectedSdk, buildIsolation, buildTools, depotToolsCommit: manifest.tooling.depotToolsCommit,
      gn: { ...manifest.gn, argsText: await readFile(path.join(output, 'args.gn'), 'utf8') }, gclientRevinfo };
  }
  async function builtArtifacts() {
    return { executable: await artifact(manifest.target.executable), framework: await artifact(manifest.target.framework) };
  }
  async function artifact(relative) {
    const absolute = at(relative);
    const resolved = await realpath(absolute);
    if (!resolved.startsWith((await realpath(root)) + path.sep)) throw new Error('Artifact escapes source root');
    const stat = await lstat(resolved);
    if (!stat.isFile() || stat.size === 0) throw new Error('Missing or empty source-built artifact');
    await access(resolved, 1);
    return { path: absolute, bytes: stat.size, sha256: await sha256(resolved) };
  }
  return { async command(command) {
    if (!commands.includes(command)) throw new Error(`Unknown command: ${command}`);
    if (command === 'status') {
      if (!await exists(root)) return { root, stage: 'absent', compiled: false };
      const current = await state();
      return { root, ...current, compiled: false, provenancePresent: await exists(at('provenance.json')), note: 'Stage is a checkpoint, not binary verification; record revalidates artifacts.' };
    }
    if (Object.entries(env).some(([key, value]) => /^(RBE_|RECLIENT_|SISO_|GOMA_)/i.test(key) && value && value !== '0')) throw new Error('Remove remote execution environment variables');
    if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('Only macOS ARM64 is supported');
    await mkdir(root, { recursive: true });
    if (await realpath(root) !== root) throw new Error('Root must be canonical, without symlink components');
    let lock;
    try { lock = await open(at('.browser-runtime.lock'), 'wx'); }
    catch (error) { if (error.code === 'EEXIST') throw new Error('Root is locked; inspect owner before manually removing a stale lock'); throw error; }
    try {
    await lock.writeFile(JSON.stringify({ pid: process.pid, command, startedAt: new Date().toISOString() }));
    if (command === 'prepare') {
      await electronPatchProof(manifest);
      // Validate both existing trees before acquiring anything.
      for (const [relative, url, revision] of [['depot_tools', manifest.tooling.depotToolsUrl, manifest.tooling.depotToolsCommit], ['src/electron', manifest.electron.url, electronCommit]]) {
        if (await exists(at(relative)) && (await readdir(at(relative))).length) await validateCheckout(at(relative), url, revision);
      }
      if (await exists(source) && (await readdir(source)).length) {
        await validateElectronVariant({ root, manifest, run: (file, args, options) => run(file, args, { ...options, env: { ...cleanEnv, ...options.env } }) });
      }
      await acquire('depot_tools', manifest.tooling.depotToolsUrl, manifest.tooling.depotToolsCommit);
      await acquire('src/electron', manifest.electron.url, electronCommit, manifest.electron.tag);
      await validateSources();
      if (await exists(at('.gclient'))) await validateGclient();
      else await writeFile(at('.gclient'), gclientText, { flag: 'wx' });
      const current = await state();
      if (current.stage === 'unprepared') await save({ schemaVersion: 1, stage: 'prepared' });
      return { stage: (await state()).stage };
    }
    const current = await state();
    const order = ['prepared', 'synced', 'configured', 'built', 'recorded'];
    const required = { sync: 'prepared', 'recover-hooks': 'prepared', configure: 'synced', build: 'configured', record: 'built' }[command];
    if (order.indexOf(current.stage) < order.indexOf(required)) throw new Error(`${command} requires ${required}; run preceding stages first`);
    if (command === 'recover-hooks' && current.stage !== 'prepared') throw new Error('recover-hooks requires exactly prepared');
    await validateSources();
    await validateGclient();
    if (command === 'recover-hooks') {
      const original = await readFile(at('.gclient'));
      const recoveryRun = (file, args, options) => run(file, args, { ...options, env: { ...cleanEnv, ...options.env } });
      const proof = async () => {
        if (await sha256(manifestFile) !== loadedManifestSha256) throw new Error('Manifest changed during recovery');
        await validateGclient();
        const observed = await revisions();
        return { ...await validateHookRecovery({ root, manifest, run: recoveryRun }), sources: observed };
      };
      const before = await proof();
      await runRemainingHooks({ root, original, runhooks: name => call(path.join(depot, 'gclient'), ['runhooks', '--gclientfile', name], root, true) });
      if (!(await readFile(at('.gclient'))).equals(original)) throw new Error('Recovery original config changed');
      const after = await proof();
      if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('Recovery source proof changed');
      await save({ schemaVersion: 1, stage: 'synced', recovery: after });
    } else if (command === 'sync') {
      if (await exists(at('src/.git'))) await validatePatchedGitlinks({ root, manifest, run: (file, args, options) => run(file, args, { ...options, env: { ...cleanEnv, ...options.env } }) });
      // A local vendor commit must already be installed and validated before hooks can run.
      await validateSourceVariant(manifest, args => call('git', args, at('src')));
      await components();
      // Invalidate downstream success before a possibly interrupted operation.
      await save({ schemaVersion: 1, stage: 'prepared' });
      await call(path.join(depot, 'gclient'), ['sync', '--revision', `src/electron@${electronCommit}`, ...chromiumRevisionArgs, ...componentArgs, '--with_branch_heads', '--with_tags'], root, true);
      await revisions();
      await save({ schemaVersion: 1, stage: 'synced' });
    } else if (command === 'configure') {
      await revisions();
      await save({ schemaVersion: 1, stage: 'synced' });
      const selectedSdk = await selectedSDK({ projected: false });
      await mkdir(output, { recursive: true });
      if (!(await realpath(output)).startsWith(root + path.sep)) throw new Error('Output escapes source root');
      await sdkProjection(selectedSdk.path, true);
      if (await exists(path.join(output, 'args.gn')) && (await lstat(path.join(output, 'args.gn'))).isSymbolicLink()) throw new Error('args.gn must not be a symlink');
      await writeFile(path.join(output, 'args.gn'), argsText);
      await call(at('src/buildtools/mac/gn'), ['gen', output, '--fail-on-unused-args'], at('src'), true);
      await effectiveGN();
      await selectedSDK();
      await save({ schemaVersion: 1, stage: 'configured' });
    } else if (command === 'build') {
      const identity = await buildIdentity();
      await save({ schemaVersion: 1, stage: 'configured' });
      await ninja(['-j8', 'electron'], true, identity.buildIsolation);
      const artifacts = await builtArtifacts();
      if (JSON.stringify(await buildIdentity()) !== JSON.stringify(identity)) throw new Error('Build identity changed during build; rebuild');
      await save({ schemaVersion: 1, stage: 'built', build: { identity, artifacts } });
    } else {
      const identity = await buildIdentity();
      if (JSON.stringify(current.build?.identity) !== JSON.stringify(identity)) throw new Error('Build identity differs from successful build checkpoint; rebuild');
      const artifacts = await builtArtifacts();
      if (JSON.stringify(current.build?.artifacts) !== JSON.stringify(artifacts)) throw new Error('Build artifacts differ from successful build checkpoint; rebuild');
      const { electron, chromium, components, patchDependencies, manifestSha256, gn, gclientRevinfo, selectedSdk, buildIsolation, buildTools } = identity;
      const host = { platform: process.platform, arch: process.arch, release: os.release(), node: process.version,
        xcode: (await call('xcodebuild', ['-version'])).trim(),
        selectedSdk,
        defaultSdk: {
          version: (await call('xcrun', ['--sdk', 'macosx', '--show-sdk-version'])).trim(),
          path: (await call('xcrun', ['--sdk', 'macosx', '--show-sdk-path'])).trim(),
          buildVersion: (await call('xcrun', ['--sdk', 'macosx', '--show-sdk-build-version'])).trim(),
          role: 'default xcrun discovery; not compile sysroot'
        },
        bundleSdkMetadata: await bundleSDKMetadata(),
        clang: (await call('xcrun', ['clang', '--version'])).trim(),
        git: await git(root, ['--version']),
        python: (await call(await pythonInterpreter(), ['--version'])).trim(),
        gn: buildTools.gn.version,
        gnPath: buildTools.gn.path,
        ninja: (await ninja(['--version'])).trim() };
      const provenance = { schemaVersion: 1, kind: 'vunemi-source-electron', root, recordedAt: new Date().toISOString(), manifestSha256, electron, chromium, components, patchDependencies, buildIsolation, buildTools, host, gclientRevinfo, tooling: manifest.tooling, target: manifest.target, gn, patches: manifest.patches, artifacts };
      await atomic('provenance.json', JSON.stringify(provenance, null, 2) + '\n');
      await save({ ...current, stage: 'recorded' });
      return provenance;
    }
    return state();
    } finally { await lock.close(); await unlink(at('.browser-runtime.lock')); }
  } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [command, flag, root, ...extra] = process.argv.slice(2);
    if (!commands.includes(command) || flag !== '--root' || !root || extra.length) throw new Error(`Usage: node scripts/browser-runtime.mjs ${commands.join('|')} --root ABSOLUTE_PATH`);
    console.log(JSON.stringify(await (await createRuntime({ root })).command(command), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
