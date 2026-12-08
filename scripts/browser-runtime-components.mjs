import { isDeepStrictEqual as equal } from 'node:util';

// Fixed controller-provided descriptors. Only test-list/test-code blobs may be read.
// Never read, extract or restore any of the deleted fixture blobs.
const supported = [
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
  },
  {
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
}
];
const hex = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
function variants(manifest) {
  const registry = manifest.componentVariants;
  if (registry === undefined) return [];
  if (!Array.isArray(registry)
    || ![supported.slice(0, 2), supported].some(profile =>
      registry.length === profile.length
      && profile.every(expected => registry.filter(v => equal(v, expected)).length === 1))) {
    throw new Error('Unsupported componentVariants metadata');
  }
  return registry;
}
export function componentRevisionArgs(manifest) {
  return variants(manifest).flatMap(v => ['--revision', `${v.repoPath}@${v.commit}`]);
}
export async function validateComponentVariants(manifest, runForRepo) {
  const observed = [];
  for (const v of variants(manifest)) {
    const fail = detail => { throw new Error(`Invalid component ${v.repoPath}: ${detail}`); };
    const git = args => runForRepo(v.repoPath, args);
    if ((await git(['status', '--porcelain', '--untracked-files=no'])).trim()) fail('tracked source changes');
    if ((await git(['rev-list', '--parents', '-n', '1', v.commit])).trim() !== `${v.commit} ${v.upstreamCommit}`) fail('expected sole upstream parent');
    const metadata = v.commitMetadata;
    const fields = (await git(['show', '--no-patch', '--format=format:%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI%x00%B', v.commit])).split('\0');
    const utc = date => date === metadata.date || date === metadata.date.replace(/Z$/, '+00:00');
    if (fields.length !== 7 || fields[0] !== metadata.authorName || fields[1] !== metadata.authorEmail
      || !utc(fields[2]) || fields[3] !== metadata.authorName || fields[4] !== metadata.authorEmail
      || !utc(fields[5]) || fields[6] !== metadata.message) fail('commit metadata mismatch');
    // Multiple noncontiguous removals share whole-file before/after blob IDs.
    const groups = new Map();
    for (const edit of v.textEdits) {
      if (!groups.has(edit.path)) groups.set(edit.path, []);
      groups.get(edit.path).push(edit);
    }
    const delta = (await git(['diff-tree', '--no-commit-id', '--name-status', '-r', '--no-renames', '-z', v.upstreamCommit, v.commit])).split('\0');
    if (delta.pop() !== '' || delta.length !== 2 * (v.deleted.length + groups.size)) fail('unexpected delta size');
    const changes = [];
    for (let i = 0; i < delta.length; i += 2) changes.push(`${delta[i]}\t${delta[i + 1]}`);
    if (!equal(changes.sort(), [...v.deleted.map(p => `D\t${p}`), ...[...groups.keys()].map(p => `M\t${p}`)].sort())) fail('unexpected path/status delta');
    for (const [name, edits] of groups) {
      const first = edits[0];
      for (const revision of [v.upstreamCommit, v.commit]) {
        const blob = revision === v.upstreamCommit ? first.beforeBlob : first.afterBlob;
        if (await git(['ls-tree', '-z', revision, '--', name]) !== `100644 blob ${blob}\t${name}\0`) fail('text file mode/blob mismatch');
      }
      let expected = await git(['show', `${v.upstreamCommit}:${name}`]);
      for (const edit of edits) {
        const occurrences = edit.occurrences ?? 1;
        if (!edit.removedText || !Number.isSafeInteger(occurrences) || occurrences < 1
          || expected.split(edit.removedText).length - 1 !== occurrences) {
          fail('removal must occur exactly the declared count');
        }
        expected = expected.split(edit.removedText).join('');
      }
      if (await git(['show', `${v.commit}:${name}`]) !== expected) fail('unexpected text change');
    }
    await git(['merge-base', '--is-ancestor', v.commit, 'HEAD']);
    for (const revision of [v.commit, 'HEAD']) {
      if (await git(['ls-tree', '-r', '-z', '--name-only', revision, '--', ...v.deleted])) fail(`deleted fixtures present at ${revision}`);
    }
    const patchedHead = (await git(['rev-parse', 'HEAD'])).trim();
    if (!hex(patchedHead)) fail('invalid HEAD');
    observed.push({ ...v, patchedHead });
  }
  return observed;
}
