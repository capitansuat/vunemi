import { createHash } from 'node:crypto';
import { readFile, realpath, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const safe = value => typeof value === 'string' && value !== '' && !value.startsWith('/') && value.split('/').every(s => s && s !== '.' && s !== '..') && !value.includes('\0');

// Exact ordered tree proof shared by native children and one-time ROOT recovery.
export async function verifyAuthorizedPatchQueue({ directory, queueDir, base, head, run, expectedCount }) {
  const fail = detail => { throw new Error(`Authorized patch queue: ${detail}`); };
  if (!/^[a-f0-9]{40}$/.test(base) || !/^[a-f0-9]{40}$/.test(head)) fail('invalid commit');
  const git = (cwd, args, env = {}) => run('git', args, { cwd, env: { GIT_OPTIONAL_LOCKS: '0', ...env }, shell: false });
  if (await realpath(queueDir) !== queueDir) fail('noncanonical patch directory');
  const queue = (await readFile(path.join(queueDir, '.patches'), 'utf8')).split('\n').filter(Boolean);
  if (!queue.length || new Set(queue).size !== queue.length || queue.some(n => !/^[A-Za-z0-9_.-]+\.patch$/.test(n))) fail('missing or invalid patch queue');
  if (expectedCount !== undefined && queue.length !== expectedCount) fail('unexpected queue size');
  const patches = [];
  for (const name of queue) {
    const file = path.join(queueDir, name);
    if (await realpath(file) !== file) fail('noncanonical patch file');
    const bytes = await readFile(file);
    if (!bytes.length) fail('empty patch');
    patches.push({ name, sha256: digest(bytes), file });
  }
  const queueDigest = digest(JSON.stringify(patches.map(({name, sha256}) => ({name, sha256}))));
  const commits = (await git(directory, ['rev-list', '--reverse', '--topo-order', `${base}..${head}`])).trim().split('\n');
  if (commits.length !== patches.length) fail('commit count differs from queue');
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'runtime-patched-links-'));
  const env = { GIT_INDEX_FILE: path.join(temporary, 'index') };
  try {
    await git(directory, ['read-tree', base], env);
    let previous = base;
    for (let i = 0; i < patches.length; i++) {
      const commit = commits[i];
      if (await git(directory, ['rev-list', '--parents', '-n', '1', commit]).then(s => s.trim()) !== `${commit} ${previous}`) fail('nonlinear patch history');
      await git(directory, ['apply', '--cached', '--whitespace=nowarn', '--', patches[i].file], env);
      const expected = (await git(directory, ['write-tree'], env)).trim();
      const actual = (await git(directory, ['rev-parse', `${commit}^{tree}`])).trim();
      if (expected !== actual) fail('patch tree mismatch');
      previous = commit;
    }
  } finally { await rm(temporary, { recursive: true, force: true }); }
  return { base, head, queueDigest, patches: patches.map(({name, sha256}) => ({name, sha256})) };
}

// Caller has already verified the immutable Electron checkout and its pinned HEAD.
// No checkout, real-index mutation, fixture extraction, or source commands.
export async function validatePatchedGitlinks({ root, manifest, run }) {
  const src = path.join(root, 'src');
  const git = (cwd, args, env = {}) => run('git', args, { cwd, env: { GIT_OPTIONAL_LOCKS: '0', ...env }, shell: false });
  const statusArgs = ['status', '--porcelain', '-z', '--untracked-files=no', '--ignore-submodules=none'];
  const status = await git(src, statusArgs);
  if (!status) return [];
  const fail = detail => { throw new Error(`Chromium has tracked changes; patched gitlink validation: ${detail}`); };
  const records = status.split('\0');
  if (records.pop() !== '') fail('invalid NUL status');
  if (records.some(r => !r.startsWith(' M ') || !safe(r.slice(3)))) fail('ordinary, staged or conflicting change');
  const electron = path.join(src, 'electron');
  const config = JSON.parse(await readFile(path.join(electron, 'patches/config.json'), 'utf8'));
  const library = await readFile(path.join(electron, 'script/lib/git.py'), 'utf8');
  const legacy = /^_LEGACY_UPSTREAM_HEAD = '([^']+)'$/m.exec(library)?.[1];
  if (legacy !== 'refs/patches/upstream-head' || !library.includes("_LEGACY_UPSTREAM_HEAD + '-' + hashlib.md5(SCRIPT_DIR.encode()).hexdigest()[:8]")) fail('unsupported upstream ref semantics');
  const ref = legacy + '-' + createHash('md5').update(path.join(electron, 'script/lib')).digest('hex').slice(0, 8);
  const observations = [];
  for (const record of records) {
    const name = record.slice(3);
    const repoPath = `src/${name}`;
    const entries = config.filter(e => e.repo === repoPath);
    if (entries.length !== 1 || !safe(entries[0].patch_dir) || !entries[0].patch_dir.startsWith('src/electron/patches/')) fail('unrecognized child');
    const child = path.join(root, repoPath);
    if (await realpath(root) !== root || await realpath(child) !== child || (await git(child, ['rev-parse', '--show-toplevel'])).trim() !== child) fail('noncanonical child Git checkout');
    const entry = await git(src, ['ls-tree', '-z', 'HEAD', '--', name]);
    const match = /^160000 commit ([a-f0-9]{40})\t/.exec(entry);
    if (!match || entry !== `160000 commit ${match[1]}\t${name}\0`) fail('not a HEAD gitlink');
    const base = match[1];
    if (await git(src, ['ls-files', '--stage', '-z', '--', name]) !== `160000 ${base} 0\t${name}\0`) fail('staged gitlink');
    if (await git(child, statusArgs)) fail('dirty child');
    let upstream;
    // Only a missing checkout-specific ref permits falling back to the legacy ref.
    const specific = await git(child, ['for-each-ref', '--format=%(objectname)', ref]);
    upstream = (specific || await git(child, ['rev-parse', '--verify', `${legacy}^{commit}`])).trim();
    if (upstream !== base) fail('wrong upstream base');
    const head = (await git(child, ['rev-parse', 'HEAD'])).trim();
    if (!/^[a-f0-9]{40}$/.test(head) || head === base) fail('not HEAD divergence');
    await git(child, ['merge-base', '--is-ancestor', base, head]);
    const proof = await verifyAuthorizedPatchQueue({ directory: child, queueDir: path.join(root, entries[0].patch_dir), base, head, run });
    observations.push({ repoPath, base, head, upstreamRef: specific ? ref : legacy, ...proof });
  }
  return observations;
}
