import { componentRevisionArgs } from './browser-runtime-components.mjs';
import { isDeepStrictEqual } from 'node:util';
// Bounded exception: inspect tree metadata and the text bundle list only. Never read fixture blobs.
const base = '2c592105bbcd9490a9894df48d0fe59b2c512651';
const deleted = ['third_party/blink/web_tests/images/resources/missing-plte-before-trns.png', 'third_party/blink/web_tests/images/png-missing-plte-before-trns-crash.html', 'third_party/blink/web_tests/images/png-missing-plte-before-trns-crash-expected.txt'];
const fileList = { path: 'third_party/blink/renderer/platform/blink_platform_unittests_bundle_data.filelist', removedLine: '../../web_tests/images/resources/missing-plte-before-trns.png' };
const reason = 'Omit AVG-quarantined crash fixture; regression coverage excluded; runtime decoder unchanged';
const metadata = { authorName: 'Vunemi Runtime Build', authorEmail: 'runtime-build@vunemi.invalid', date: '2026-12-07T00:00:00Z', message: 'Vunemi: omit quarantined PNG regression fixture\n\nExclude this single test and its bundle-data entry from the local runtime source variant. AVG protection remains enabled. No decoder implementation changes.\n' };
const beforeBlob = '4dc3770b212cf1dfc93ddd9fcfdac854f3cd84f1';
const afterBlob = '223006de129e5f4374b1b09926013377d2b26005';
const same = isDeepStrictEqual;
function variant(manifest) {
  const v = manifest.chromium.sourceVariant;
  componentRevisionArgs(manifest); // Validate the separate fixed component registry first.
  const links = (manifest.componentVariants ?? []).map(c => ({ path: c.repoPath.slice(4), beforeCommit: c.upstreamCommit, afterCommit: c.commit }));
  if (v === undefined) {
    if (links.length) throw new Error('Component variants require a bound Chromium sourceVariant');
    return;
  }
  if (links.length ? !same(v?.dependencyGitlinks, links) : v?.dependencyGitlinks !== undefined) throw new Error('Unsupported Chromium sourceVariant dependencyGitlinks');
  if (!v || manifest.chromium.baseCommit !== base || !/^[a-f0-9]{40}$/.test(v.commit) || v.parent !== base
    || !same(Object.keys(v).sort(), ['commit', 'commitMetadata', 'deleted', ...(links.length ? ['dependencyGitlinks'] : []), 'fileList', 'fileListAfterBlob', 'fileListBeforeBlob', 'parent', 'reason'].sort())
    || !same(v.commitMetadata, metadata) || v.fileListBeforeBlob !== beforeBlob || v.fileListAfterBlob !== afterBlob
    || !Array.isArray(v.deleted) || !same([...v.deleted].sort(), [...deleted].sort())
    || !same(Object.keys(v.fileList ?? {}).sort(), ['path', 'removedLine'])
    || v.fileList.path !== fileList.path || v.fileList.removedLine !== fileList.removedLine || v.reason !== reason
    || !same(manifest.patches, [{ id: 'omit-quarantined-png-regression', commit: v.commit }])) throw new Error('Unsupported Chromium sourceVariant metadata');
  return v;
}
export function sourceRevisionArgs(manifest) {
  const v = variant(manifest);
  return v ? ['--revision', `src@${v.commit}`] : [];
}
export async function validateSourceVariant(manifest, git) {
  const v = variant(manifest);
  if (!v) return;
  const fail = detail => { throw new Error(`Invalid Chromium sourceVariant: ${detail}`); };
  if ((await git(['rev-list', '--parents', '-n', '1', v.commit])).trim() !== `${v.commit} ${base}`) fail('must have the pinned base as sole direct parent');
  const observedMetadata = await git(['show', '--no-patch', '--format=format:%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI%x00%B', v.commit]);
  const fields = observedMetadata.split('\0');
  // Git versions spell zero UTC as either Z or +00:00. Accept only these exact
  // representations of the pinned instant; do not parse/normalize other dates.
  const exactUTC = value => value === metadata.date || value === '2026-12-07T00:00:00+00:00';
  if (fields.length !== 7 || fields[0] !== metadata.authorName || fields[1] !== metadata.authorEmail
    || !exactUTC(fields[2]) || fields[3] !== metadata.authorName || fields[4] !== metadata.authorEmail
    || !exactUTC(fields[5]) || fields[6] !== metadata.message) fail('commit author/committer/date/message mismatch');
  const links = v.dependencyGitlinks ?? [];
  const delta = (await git(['diff-tree', '--no-commit-id', '--name-status', '-r', '--no-renames', '-z', base, v.commit])).split('\0');
  if (delta.pop() !== '' || delta.length !== 8 + links.length * 2) fail('expected exactly three deletions, one text modification and declared gitlinks');
  const changes = [];
  for (let i = 0; i < delta.length; i += 2) changes.push(`${delta[i]}\t${delta[i + 1]}`);
  if (!same(changes.sort(), [...deleted.map(p => `D\t${p}`), `M\t${fileList.path}`, ...links.map(link => `M\t${link.path}`)].sort())) fail('unexpected path/status delta');
  for (const revision of [base, v.commit]) {
    const entry = await git(['ls-tree', '-z', revision, '--', fileList.path]);
    if (!entry.startsWith('100644 blob ') || entry.slice(12, 52) !== (revision === base ? beforeBlob : afterBlob)
      || entry.slice(52) !== `\t${fileList.path}\0`) fail('bundle list must remain a regular nonexecutable text file');
  }
  for (const link of links) {
    for (const [revision, expected] of [[base, link.beforeCommit], [v.commit, link.afterCommit]]) {
      if (await git(['ls-tree', '-z', revision, '--', link.path]) !== `160000 commit ${expected}\t${link.path}\0`) fail('dependency gitlink mode/type/commit mismatch');
    }
  }
  const before = await git(['show', `${base}:${fileList.path}`]);
  const after = await git(['show', `${v.commit}:${fileList.path}`]);
  const lines = before.split('\n');
  const matches = lines.flatMap((line, i) => line === fileList.removedLine ? [i] : []);
  if (matches.length !== 1 || matches[0] === lines.length - 1) fail('expected one complete bundle-list line');
  lines.splice(matches[0], 1);
  if (after !== lines.join('\n')) fail('bundle list must remove only the exact line');
  await git(['merge-base', '--is-ancestor', v.commit, 'HEAD']);
  for (const revision of [v.commit, 'HEAD']) {
    if (await git(['ls-tree', '-r', '-z', '--name-only', revision, '--', ...deleted])) fail(`omitted paths present at ${revision}`);
  }
}
