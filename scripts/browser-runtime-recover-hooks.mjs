import { randomUUID } from 'node:crypto';
import { lstat, readFile, readdir, realpath, open, unlink } from 'node:fs/promises';
import path from 'node:path';
import { validatePatchedGitlinks, verifyAuthorizedPatchQueue } from './browser-runtime-patched-links.mjs';

const font = 'third_party/fontconfig/src';
const fontBase = 'b707078e6e8bb6fd115e2080e69b3194c05e4f1c';
// Controller's completed-import receipt is bound to this single failed run.
// Extra non-ROOT gitlinks are NOT independently tree-attested here.
const receiptHead = 'cf028101182c506ba94048d0333bcf5fec2d2378';
const absent = async p => {
  try { await lstat(p); return false; }
  catch (e) { if (e.code === 'ENOENT') return true; throw e; }
};
const fail = message => { throw new Error(`Hook recovery: ${message}`); };

export async function assertNoGitOperation(directory, git) {
  for (const marker of ['rebase-apply', 'rebase-merge', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'sequencer', 'BISECT_START', 'index.lock', 'HEAD.lock']) {
    const location = (await git(directory, ['rev-parse', '--git-path', marker])).trim();
    if (!location || !await absent(path.resolve(directory, location))) fail(`in-progress Git operation: ${marker}`);
  }
}

export async function validateFontconfigExclusion({ root, git, platform = process.platform }) {
  if (platform !== 'darwin') fail('Fontconfig exclusion is macOS only');
  const src = path.join(root, 'src'), directory = path.join(src, font);
  if (await realpath(root) !== root || await realpath(src) !== src || await realpath(directory) !== directory) fail('noncanonical Fontconfig path');
  if (!await absent(path.join(directory, '.git')) || (await readdir(directory)).length) fail('Fontconfig must be empty without its own .git');
  if ((await git(directory, ['rev-parse', '--show-toplevel'])).trim() !== src) fail('Fontconfig parent Git root is not src');
  if (await git(src, ['ls-tree', '-z', 'HEAD', '--', font]) !== `160000 commit ${fontBase}\t${font}\0`
    || await git(src, ['ls-files', '--stage', '-z', '--', font]) !== `160000 ${fontBase} 0\t${font}\0`) fail('unexpected Fontconfig gitlink');
  const deps = await readFile(path.join(src, 'DEPS'), 'utf8');
  // Inspect the one literal DEPS entry; never execute Python or inspect fixtures.
  const entries = [...deps.matchAll(/['"]src\/third_party\/fontconfig\/src['"]\s*:\s*\{([^{}]*)\}/g)];
  if (entries.length !== 1 || !/['"]condition['"]\s*:\s*['"]checkout_linux['"]/.test(entries[0][1])
    || !entries[0][1].includes(fontBase)) fail('missing exact checkout_linux Fontconfig declaration');
  return { repoPath: `src/${font}`, gitlink: fontBase, condition: 'checkout_linux', applicable: false, platform: 'darwin' };
}

export async function validateHookRecovery({ root, manifest, run }) {
  const src = path.join(root, 'src');
  const git = (cwd, args) => run('git', args, { cwd, env: { GIT_OPTIONAL_LOCKS: '0' }, shell: false });
  if ((await git(src, ['rev-parse', '--show-toplevel'])).trim() !== src) fail('ROOT is not its own Git checkout');
  const excluded = await validateFontconfigExclusion({ root, git });
  const children = await validatePatchedGitlinks({ root, manifest, run });
  if (children.length !== 13 || children.map(c => c.patches.length).sort((a,b) => a-b).join(',') !== '1,1,1,1,2,2,2,3,4,4,6,23,27') fail('incomplete native-child receipt');
  const config = JSON.parse(await readFile(path.join(src, 'electron/patches/config.json'), 'utf8'));
  const rootEntries = config.filter(e => e.repo === 'src');
  if (rootEntries.length !== 1 || rootEntries[0].patch_dir !== 'src/electron/patches/chromium'
    || config.filter(e => e.repo === `src/${font}`).length !== 1) fail('unexpected ROOT/Fontconfig patch configuration');
  // Every configured ROOT gitlink queue must be among the strict proofs (or the
  // exact Linux-only Fontconfig exclusion). Do not silently ignore clean children.
  for (const entry of config) {
    if (typeof entry.repo !== 'string' || !/^src\/[A-Za-z0-9_./-]+$/.test(entry.repo) || entry.repo.split('/').includes('..')) {
      if (entry.repo === 'src') continue;
      fail('unsafe configured repository');
    }
    if (entry.repo === `src/${font}`) continue;
    const name = entry.repo.slice(4);
    const tree = await git(src, ['ls-tree', '-z', 'HEAD', '--', name]);
    if (tree.startsWith('160000 ') && !children.some(c => c.repoPath === entry.repo)) fail('unproved configured native child');
  }
  const directories = [src, path.join(root, 'depot_tools'), path.join(src, 'electron'), ...children.map(c => path.join(root, c.repoPath))];
  for (const directory of directories) await assertNoGitOperation(directory, git);
  const base = manifest.chromium.sourceVariant?.commit;
  if (!base) fail('immutable sourceVariant base required');
  const head = (await git(src, ['rev-parse', 'HEAD'])).trim();
  const rootProof = await verifyAuthorizedPatchQueue({ directory: src, queueDir: path.join(src, 'electron/patches/chromium'), base, head, run, expectedCount: 272 });
  if (head !== receiptHead) fail('ROOT differs from controller sole-Fontconfig-failure receipt');
  return { root: rootProof, children, excluded, completedHook: 'patch_chromium',
    controllerReceipt: { rootHead: receiptHead, soleFailedImport: `src/${font}`, extras: ['Node', 'nan', 'Squirrel', 'ReactiveObjC'], independentlyVerified: false } };
}

// Caller holds the runtime root lock and has validated the original literal.
// Official filename-only gclientfile selects its matching entries cache. The real
// config/cache are never written, including when the process is interrupted.
export async function runRemainingHooks({ root, original, runhooks }) {
  const file = path.join(root, '.gclient');
  const identity = await lstat(file);
  if (!identity.isFile() || identity.isSymbolicLink()) fail('.gclient must be a regular file');
  const sameFile = async () => {
    const current = await lstat(file);
    if (current.dev !== identity.dev || current.ino !== identity.ino || !current.isFile()
      || !(await readFile(file)).equals(original)) fail('concurrent unexpected .gclient edit; refusing overwrite');
  };
  await sameFile();
  const entriesFile = path.join(root, '.gclient_entries');
  const entriesIdentity = await lstat(entriesFile);
  if (!entriesIdentity.isFile() || entriesIdentity.isSymbolicLink()) fail('entries cache must be a regular file');
  const entries = await readFile(entriesFile);
  if (!entries.length) fail('missing entries cache');
  const sameEntries = async () => {
    const current = await lstat(entriesFile);
    if (current.dev !== entriesIdentity.dev || current.ino !== entriesIdentity.ino || !current.isFile()
      || !(await readFile(entriesFile)).equals(entries)) fail('concurrent unexpected entries cache edit');
  };
  const name = `.browser-runtime-recover-hooks-${randomUUID()}`;
  // Parse only the already validated literal subset, never execute config Python.
  // ParseLocalConfig rejects both subscript targets and duplicate name assignments:
  // emit one complete solutions literal with the hook embedded in its dictionary.
  let solutions;
  try {
    const match = /^\s*solutions\s*=\s*([\s\S]+?)\s*$/.exec(original.toString('utf8'));
    if (!match) throw new Error();
    solutions = JSON.parse(match[1].replaceAll("'", '"').replace(/\bFalse\b/g, 'false').replace(/,\s*([}\]])/g, '$1'));
    if (!Array.isArray(solutions) || solutions.length !== 1 || !solutions[0]
      || typeof solutions[0] !== 'object' || Array.isArray(solutions[0])
      || Object.hasOwn(solutions[0], 'custom_hooks')) throw new Error();
  } catch { fail('expected original solutions literal without custom_hooks'); }
  solutions[0].custom_hooks = [{ name: 'patch_chromium' }];
  // Convert JSON tokens, not string contents (e.g. URL segments), to Python.
  const pythonLiteral = JSON.stringify(solutions, null, 2).replace(
    /"(?:\\.|[^"\\])*"|\b(?:true|false|null)\b/g,
    token => ({ true: 'True', false: 'False', null: 'None' })[token] ?? token);
  const temporary = Buffer.from(`solutions = ${pythonLiteral}\n`);
  const owned = [];
  const create = async (filename, bytes) => {
    const handle = await open(path.join(root, filename), 'wx', 0o600);
    owned.push(filename);
    try { await handle.writeFile(bytes); } finally { await handle.close(); }
  };
  try {
    await create(name, temporary);
    await create(name + '_entries', entries);
    await sameFile();
    await sameEntries();
    await runhooks(name);
  } finally {
    // Only exact, freshly created owned filenames; no glob/stale-file cleanup.
    try {
      for (const filename of owned.reverse()) {
        try { await unlink(path.join(root, filename)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      }
    } finally { await sameFile(); await sameEntries(); }
  }
}
