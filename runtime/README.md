# macOS ARM64 release 0.6.15

The distribution build uses Electron 45.8.3, Chromium 156.0.8078.159 and the native phone passkey patch in `patches/electron45-mac.patch`. The reviewed source revisions, GN settings, executable, framework and credits hashes are in `release-mac-arm64.json`. The older lab controller below still targets Electron 44.

For a matching prebuilt tree with the patched Electron files, keep the generated Chromium notices at `$ROOT/LICENSES.chromium.html`. Run `node scripts/record-mac-runtime.mjs "$ROOT"` once to create the exclusive provenance record. A different build requires independent review of its binary hashes. Use an absolute non-cloud path for the root and a fresh stage outside the project and root.

```sh
node scripts/package-vunemi-runtime.mjs --prepare --root "$ROOT" --stage "$STAGE"
node scripts/package-vunemi-runtime.mjs --verify --root "$ROOT" --stage "$STAGE"
```

Set `VUNEMI_BROWSER_RUNTIME_ROOT` to that root for `VUNEMI_DISTRIBUTION=1` packaging. The local development runtime alone does not provide phone passkeys.

## Legacy lab runtime controller

macOS ARM64 only. Node builtins only; no package installation or stock Electron fallback. Pins in `manifest.json` were supplied by the controller after upstream tag/commit and DEPS verification. This tool does not promise bit-identical builds. The selected compile SDK is installed CLT macOS 26.5 / 25F70, matching Chromium's declared baseline; SDK 27.2 is incompatible with the pinned lld's TAPI parser.

Run from the repository with an absolute, canonical root outside cloud storage:

```sh
node scripts/browser-runtime.mjs status --root '<runtime-root>'
node scripts/browser-runtime.mjs prepare --root '<runtime-root>'
node scripts/browser-runtime.mjs sync --root '<runtime-root>'
node scripts/browser-runtime.mjs configure --root '<runtime-root>'
node scripts/browser-runtime.mjs build --root '<runtime-root>'
node scripts/browser-runtime.mjs record --root '<runtime-root>'
```

The controller owns large downloads/build execution. Do not run these concurrently with manual gclient/build operations. `status` reads checkpoints without changing files, running subprocesses, or certifying compiled success.

`prepare` validates existing depot_tools and Electron origin, exact HEAD and tracked cleanliness before adoption. It can adopt a nonempty root containing valid clones and gclient-generated configuration. It never resets, deletes or replaces a wrong checkout. New clones are detached at the exact commit; Electron's tag is selected before first sync. Interrupted clones with invalid metadata/revisions need manual inspection rather than automatic replacement. Existing `.gclient` is accepted only as a restricted generated solution literal with exact URL/name, unmanaged mode and empty customization. Other Python configuration requires manual review.

`sync` uses pinned depot_tools with `DEPOT_TOOLS_UPDATE=0`, exact Electron revision, branch heads and tags. It verifies Chromium base ancestry and Electron DEPS versions after hooks. Chromium patched HEAD can differ from the base. `configure` writes the manifest's testing.gn import and local GN overrides and invokes `gn gen --fail-on-unused-args`. Each effective GN value is checked before build or recording. `build` invokes `ninja -j8 electron` and requires both executable and framework. No RBE, reclient, siso or Goma environment configuration is accepted; nonzero remote-related environment values must be removed. No authentication to remote build services is performed.

Build and provenance version checks invoke the pinned `depot_tools/ninja.py`
through one existing Python 3.9+ interpreter resolved from the inherited PATH,
canonicalized and version-checked outside the source/depot_tools root. They do
not invoke the uninitialized depot_tools `python-bin` shim, bootstrap/update
scripts, or a replacement Ninja. Both calls use `-C` with the configured output
and `src` as cwd. The expected executable `src/third_party/ninja/ninja` must be
canonical and executable; competing primary-solution/root Ninja binaries are
rejected. Missing tools fail closed before launcher execution. The upstream
Python main retains its Siso/remote-execution/output-directory checks and macOS
environment cleanup. `PYTHONDONTWRITEBYTECODE=1` retains the shell wrapper's
no-bytecode behavior. Resume a failed build from `configured`; no sync or reset
is needed for this launcher fix.

For nested build actions that invoke bare `gn`, only the build subprocess PATH
puts the canonical executable `src/buildtools/mac/gn` directory before
`depot_tools`. This avoids depot_tools' Python-bootstrap GN shim while retaining
the pinned source GN. Git, sync, configure and version-query environments are
unchanged; configure already invokes GN by absolute path. Missing, symlinked or
non-executable GN fails closed without a PATH fallback. The observed path/version
and selection rule enter `build.identity.buildTools.gn` and
`provenance.buildTools.gn`; `host.gn` and `host.gnPath` refer to that same tool.
A changed version invalidates record. This PATH fix alone needs no reconfigure;
resume the already valid configured build only after review.

The build subprocess tree runs under `/usr/bin/sandbox-exec` with only a
`file-read*` denial for the canonical ancestor home `node_modules`; other access
retains the default policy. This prevents TypeScript imports from resolving to
unrelated ancestor packages when Chromium intentionally prunes declaration files.
The target is derived at runtime from `os.homedir()`; no user path is stored in
the product manifest. The programmatic `ancestorNodeModules` override accepts
only a canonical existing ancestor `node_modules` directory outside the source
root and checked Python. Symlinks, aliases, source-containing paths, unsupported
layouts and unavailable isolation fail closed; there is no unsandboxed retry.

The exact path, policy kind/version/scope and profile SHA256 are bound into
`build.identity.buildIsolation` and local `provenance.buildIsolation`. Build
creates one exclusive mode-0600 controller-owned profile under its locked root
and deletes only that inode in `finally`, on success or failure. Existing or
unrelated profiles are never globbed or removed. Git/GN/source validation and
recorded tool-version queries remain outside this build-only sandbox. Home
packages and pinned source dependencies are never edited or installed by this
remedy. This narrow read policy is not a general hermetic-build sandbox.

`state.json` checkpoints are written after completed stages, with downstream state invalidated before repeated sync/configure/build. Existing compiled files alone do not promote a stage. For a manually prepared/synced root there is no implicit import of success: after the controller's ongoing operation completes, run prepare then resumable sync before configure. Do not fabricate checkpoint files. Successful built/recorded checkpoints include `build.identity` (raw manifest SHA256, validated Electron/depot_tools revisions, Chromium base and patched HEAD, full gclient revinfo, and exact GN import/typed effective constraints/argsText) and `build.artifacts` (both paths, sizes and SHA256 hashes). Build compares identity before and after Ninja. Record revalidates that identity and both artifacts against the successful build checkpoint; a mismatch or legacy stage-only checkpoint requires rebuilding. Earlier stage checkpoints remain operational hints rather than build attestations. After changing manifest pins/settings, rerun the source/configuration/build stages.

Mutating commands acquire `.browser-runtime.lock` exclusively and release it in normal completion/error paths. The lock stores PID, command and start time. It does not cover independently launched manual commands. A killed process may leave a lock: inspect the recorded PID and active source operations before manually removing only that stale lock. The tool never automatically steals locks or deletes source/output trees. Streamed clone/sync/configure/build stdout is not accumulated; Git/GN/version/revinfo queries have a 16 MiB cap and fail on overflow. stderr streams directly.

## Provenance v1 contract for the Lab launcher

Successful `record` writes `<root>/provenance.json` atomically. It requires a built checkpoint whose source/manifest/GN/dependency identity and both artifact hashes still match, clean tracked Electron/depot_tools/Chromium sources, pinned origins/revisions, Chromium base ancestry, exact DEPS versions, effective GN values and both nonempty executable artifacts inside the canonical root. Artifact hashing does not execute Electron or prove that the application opens.

Fields:

| Field | Contract |
| --- | --- |
| `schemaVersion`, `kind` | Exactly `1`, `"vunemi-source-electron"` |
| `root` | Canonical absolute source/build root |
| `recordedAt` | ISO timestamp; observation time, not build timestamp |
| `manifestSha256` | SHA256 of repository `runtime/manifest.json` raw bytes |
| `electron` | Exact manifest Electron descriptor plus `actualCommit`; a declared native variant additionally requires the verified `patchProof` described below |
| `chromium` | Expected `version`, `baseCommit`; observed `baseIsAncestor: true` and `patchedHead` |
| `tooling` | Pinned `depotToolsUrl`, `depotToolsCommit`, DEPS `nodeVersion` (expected upstream Node, distinct from controller Node) |
| `target` | Manifest OS/CPU, ninja target/jobs, output and relative executable/framework paths |
| `gn` | `import`, typed `args` object and exact `argsText`; values checked against effective GN output |
| `patches` | Chromium omission patch only; component omissions use the separate registry |
| `components` | Each exact manifest `componentVariants` descriptor plus observed 40-hex `patchedHead`; bound into build identity and record |
| `artifacts.executable` | `{path, bytes, sha256}` for `src/out/LocalArm64/Electron.app/Contents/MacOS/Electron` |
| `artifacts.framework` | Same shape for `src/out/LocalArm64/Electron.app/Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework` |
| `host` | Observed platform, arch, OS release, controller Node, Xcode output, separate selected compile SDK, default xcrun SDK and built bundle SDK labels, clang output, Git/Python/GN/Ninja version outputs |
| `gclientRevinfo` | Complete raw stdout of `gclient revinfo -a`; not a summarized dependency list |

`tooling.macSdk.path` names the real canonical SDK
`/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk` and pins metadata
26.5 / 25F70. `gn.args.mac_sdk_path` is the GN source-absolute projection
`//out/LocalArm64/sdk/vunemi-selected/MacOSX26.5.sdk`.
During configure, the controller creates that one directory symlink under the
canonical output, only after validating the real SDK. Upstream GN declares
SDK header paths as outputs, so the alias must be lexically inside the output.
No SDK data is copied. Upstream `sdk/xcode_links` aliases are left alone.
Existing correct links are reused; files/directories, wrong/dangling links and
symlinked parents are refused without replacement. Build/record revalidate the
projection and metadata. `host.selectedSdk.path` remains the actual external SDK;
its separate `projection.path`/`gnPath` fields record the output alias. Configure validates the installed
SDKSettings/SystemVersion plists with system `plutil`; build and record repeat
that validation. The selected SDK evidence enters build identity and
`host.selectedSdk` (role: compile sysroot), and effective GN must match the path.
Metadata drift or a different effective path fails closed.

`host.defaultSdk` records default `xcrun --sdk macosx` discovery, currently
27.2 / 26B118; it is explicitly not the compile sysroot. Ambiguous old
`host.sdkVersion` / `host.sdkPath` fields are removed. `host.bundleSdkMetadata`
reads actual `DTSDKName` / `DTSDKBuild` from the built app's Info.plist at record.
Upstream GN derives these labels from the selected Xcode's SDK discovery, which
remains 27.2 on this machine even when `mac_sdk_path` selects 26.5 for compilation.
The labels are reported as observed, not rewritten or represented as compiler
SDK evidence. `mac_sdk_version` is derived, not a supported GN argument;
`mac_sdk_name` also affects xcrun discovery and bundle-name construction and is
not changed to invent a version override. The bounded local-build policy accepts
that documented metadata split, retains lld and leaves source and SDKs intact.
Whole-build and distribution acceptance remain pending. Parent must reconfigure
after review before resuming build; this remedy does not restart the job.

`host` versions describe tools observed during record, not independently reconstructed historical compiler invocations. Provenance is a local integrity record, not a signed build attestation. It cannot prove that arbitrary preexisting artifacts were compiled by this source tree. No fixture provenance should be used for real launch acceptance.

Before launch, Task 2 must reject missing/malformed/wrong-version provenance; compare manifest hash, exact expected Electron/source pins, target and GN constraints; validate absolute artifact paths against the root and fixed relative paths above (including realpath containment); verify both byte sizes and SHA256 hashes. Require actualCommit equal expected commit and baseIsAncestor true. Launch only `artifacts.executable.path`, never search PATH, node_modules, installed Electron or Chrome. Do not infer compiled/authentication success from source checkout, checkpoint stage or a small launcher hash. Rebuild then re-record after any source, manifest, GN, framework or executable change. Successful re-recording preserves the build identity in the checkpoint. A stale provenance file may remain after failed/repeated operations; launcher validation is mandatory.

## Verification boundary

```sh
node --test scripts/browser-runtime.test.mjs
```

Tests use isolated temporary trees and injected subprocess fixtures. They exercise filesystem guards, stage gates, arguments, GN rejection, lock behavior and provenance generation. They are not a real source sync, build, ABI/SDK compatibility test, launch or authentication acceptance. This tooling does not change production profiles, TLS, sandbox, site isolation or credentials.

## Bounded quarantined-fixture source variant

The earlier PNG-only Chromium source variant is `32616d15773295eef6e18a6b83488dfba8de0980`, directly parented by `2c592105bbcd9490a9894df48d0fe59b2c512651`. Its only changes are deletion of the PNG crash fixture, its HTML regression and expected text, plus removal of the single exact PNG entry from `blink_platform_unittests_bundle_data.filelist`. This excludes that regression coverage; the runtime decoder is unchanged. AVG protection must remain enabled. Never extract, read, restore or recreate the PNG blob.

When `chromium.sourceVariant` is present, `sync` adds `--revision src@<sourceVariant.commit>` alongside the existing Electron revision. `.gclient` remains unchanged: the existing unmanaged Electron solution and empty custom variables/dependencies are retained, with no omission-specific bypass. Dirty tracked Chromium files are rejected before sync. The local variant must already be installed and pass the same variant validation before gclient/hooks run; sync does not fetch or create the local vendor commit. Configure/build/record retain clean-source and base-ancestor checks, and also require the omission commit to be an ancestor of current HEAD. The omission commit must have the base as its sole direct parent, exactly three `D` paths plus one `M` file list (and the three dependency gitlinks in the current component profile), the fixed deterministic author/committer/date/message, the pinned before/after text blob IDs, unchanged regular `100644` file-list mode, and a byte-exact removal of one complete line. All three omitted paths must be absent from both the variant tree and current HEAD. No index flag or antivirus bypass is used.

The complete manifest `sourceVariant` (including `commitMetadata` and `fileListBeforeBlob`/`fileListAfterBlob`) flows through build identity and provenance via the Chromium manifest spread; the raw manifest hash also binds it. The Lab launcher requires deep equality of provenance and manifest `chromium.sourceVariant` before invoking its runner, in addition to the existing manifest hash, patches and artifact checks.

### Portable reconstruction of the current vendor commits

The vendor commit IDs are local derivations, **not upstream-fetchable revisions**.
The current Chromium root is `deef6f27211e6a363d978d19d713bc40ae557f48`;
its three component gitlinks and Electron native patch must all be reconstructed.
The historical PNG-only and two-component hashes below are not the current recipe.

`source-variants/reconstruct.py` uses the published manifest's exact deletions,
text removals (including occurrence counts), before/after blob hashes, gitlinks,
and deterministic commit metadata. Electron's queue is in `patches/electron/`;
its missing commit metadata is published in `source-variants/electron-commit.json`.
Python 3 and Git are required for this standalone resource; the Node controller
itself remains Node-builtins-only. No extra package installation is needed.

Supply existing repositories containing these **upstream** objects at the listed
paths below a canonical `<runtime-root>`. They may be bare repositories for this
reconstruction step; do not use bare repositories as the controller's build tree.
To acquire a missing base, initialize a new bare repository at its listed path,
set its origin to the URL below, and `git fetch origin <upstream-commit>`.
This fetch can be large; reconstruction never downloads anything itself.
Never attempt to fetch the derived vendor hashes from those upstream servers.

| Repository path | Origin | Upstream commit |
| --- | --- | --- |
| `src` | `https://chromium.googlesource.com/chromium/src.git` | `2c592105bbcd9490a9894df48d0fe59b2c512651` |
| `src/electron` | `https://github.com/electron/electron.git` | `61f55c4ce540416b3e43f75f6c0f125d22e5e908` |
| `src/third_party/ots/src` | `https://chromium.googlesource.com/external/github.com/khaledhosny/ots.git` | `46bea9879127d0ff1c6601b078e2ce98e83fcd33` |
| `src/third_party/pdfium` | `https://pdfium.googlesource.com/pdfium.git` | `8f3e90282ef137adf7d380079c3178b24407104a` |
| `src/v8` | `https://chromium.googlesource.com/v8/v8.git` | `fedd021b538607860f9c56e5c193ad8dcd4f2bb1` |

From this Vunemi source checkout:

```sh
# Verify all five exact derived commit IDs, using disposable Git databases.
python3 runtime/source-variants/reconstruct.py --root '<runtime-root>'
# Optionally export portable incremental bundles to a NEW output directory.
python3 runtime/source-variants/reconstruct.py --root '<runtime-root>' --bundles '<build-output>/vendor-bundles'
```

The script only reads the existing source repositories. It writes reconstructed
text/tree/commit objects to temporary databases and removes them afterwards;
only explicitly requested bundles persist. It never changes source HEAD, refs,
index, working files, controller checkpoints, or provenance. It never checks out,
reads, restores, or packages the omitted fixture payloads. Git tree metadata and
the manifest-named text blobs are sufficient. Antivirus protection stays enabled.
A mismatch in any text removal, patch SHA256, resulting blob, or derived commit
fails reconstruction. The source identity is exact; compiled binary reproducibility
is a separate claim and is not established by this procedure.

Each bundle has a `refs/heads/vunemi-variant` tip and requires its upstream base.
For example, **in a separately prepared recipient repository**, after fetching
that base:

```sh
git -C '<runtime-root>/src/v8' bundle verify '<build-output>/vendor-bundles/src-v8.bundle'
git -C '<runtime-root>/src/v8' fetch '<build-output>/vendor-bundles/src-v8.bundle' refs/heads/vunemi-variant:refs/vunemi/vendor
```

Repeat for the other four repositories, using `src.bundle`, `src-electron.bundle`,
`src-third_party-ots-src.bundle`, and `src-third_party-pdfium.bundle` respectively.
All five refs must match `manifest.json` before adopting a build tree. The fetch
imports only objects and the explicit vendor ref; it does not select or reset HEAD.
The build controller deliberately does not perform this adoption. In a **fresh,
controller-owned build tree**, select the reconstructed root and component commits
before `prepare`/`sync`, keeping omitted fixture paths absent. Do not reset an
existing build, check out the unmodified upstream tree, fabricate checkpoints, or
relax tracked-cleanliness checks to get past the guards. Normal sync then applies
Electron's pinned Chromium dependency patch queues; the recorded descendant HEADs
need not equal the initial omission commits.

Focused tooling verification (temporary filesystem trees and injected subprocess responses only):

```sh
node --test scripts/browser-runtime-omission.test.mjs scripts/browser-runtime.test.mjs scripts/browser-lab.test.mjs
```

These checks do not run source sync/build commands, inspect the quarantined payload, launch a real UI, or establish source-build acceptance.

## Component fixture omissions and combined Chromium gitlinks

The historical two-component Chromium variant is `e14aabf035e9062dc747ce2dad5a5cd5fa1ec4fa`, with sole parent `2c592105bbcd9490a9894df48d0fe59b2c512651`. It retains the original four PNG-related changes described above and adds exactly two gitlink modifications. The earlier `32616d15773295eef6e18a6b83488dfba8de0980` variant remains supported only without component variants. Deterministic metadata and file-list before/after blobs are unchanged.

`componentVariants` is a separate explicit top-level registry accepting the complete historical OTS+PDF pair or the complete current OTS+PDF+V8 triple; `patches` remains Chromium-only:

| Repository | Upstream | Omission commit | Excluded coverage |
| --- | --- | --- | --- |
| `src/third_party/ots/src` | `46bea9879127d0ff1c6601b078e2ce98e83fcd33` | `67e8e0445d6f85fdf12a3b786fe3608cbc3bee0f` | Three bad-font OTF fixtures and their three exact `tests/meson.build` lines |
| `src/third_party/pdfium` | `8f3e90282ef137adf7d380079c3178b24407104a` | `f4854c8924dc34bc090ad46df1f8f16a7e39cb33` | `testing/resources/get_page_aaction.pdf` and only the `GetPageAAction` embedder test block plus separator |

The component validator pins every descriptor field, exact allowed paths, bases, omission commits, metadata, reason, removal strings and whole-file blob IDs. Each commit must have the specified upstream as its sole parent and exactly the declared deletions plus one modified regular `100644` text file. Repeated edits to one path share before/after IDs; each exact removal must occur once, applied in descriptor order, before comparing the final text. Only the known Meson/test C++ blobs are read. Deleted font/PDF/PNG payloads must never be read, extracted, restored or recreated. Runtime sanitizer/PDF engine implementations are unchanged; this coverage is excluded. AVG remains enabled.

The combined root variant requires `dependencyGitlinks` for exactly `third_party/ots/src` and `third_party/pdfium`, binding base and omission commits to their component descriptors. Both tree entries must be `160000 commit` with exact before/after IDs. The root delta must be exactly three deletions, the single file-list modification and those two gitlink modifications. Links without components, components without links/root variant, or unexpected links are rejected. All existing tracked clean-source guards remain, including native Chromium submodule status; no ignore-submodules, index flags or unmanaged bypass is added.

Before gclient/hooks run, sync validates the installed root variant and both canonical, contained component repositories, then supplies Electron, Chromium and both component `--revision repoPath@commit` pins. The same component checks run for configure/build/record. Actual component HEAD may be an Electron-patched descendant, but must contain the omission commit, omit every deleted path and have clean tracked status. Observations `{...descriptor, patchedHead}` propagate through revisions, build identity, successful build checkpoints and provenance. Record retains components when destructuring identity and rejects a changed component HEAD since build. The launcher requires the complete components array, exact descriptor fields against the current manifest, and a 40-hex patched HEAD before invoking its runner. Manifest injection in tooling APIs exists for isolated tests; CLI defaults remain the repository manifest.

Focused verification only:

```sh
node --test scripts/browser-runtime-components.test.mjs scripts/browser-runtime-omission.test.mjs scripts/browser-runtime.test.mjs scripts/browser-lab.test.mjs
```

Synthetic checkout fixtures and empty harmless Git repositories exercise validation without accessing actual sources or protected fixtures. Actual-source probes, sync/build and acceptance remain controller-owned.

The current third component is `omit-quarantined-v8-regression-fixture`, at `src/v8`,
upstream `fedd021b538607860f9c56e5c193ad8dcd4f2bb1`, omission commit
`c82289f00d96c225fedf2a4ecdb26d362161d4c3`. It deletes only
`test/mjsunit/regress/regress-crbug-808192.js` and modifies only
`test/mjsunit/mjsunit.status`: one exact SLOW entry and two identical SKIP entries.
Both edits pin the same whole-file before/after blob IDs. Only the pinned SKIP edit
has `occurrences: 2`; historical edits default to one. Actual counts must match
exactly before all required occurrences are removed and the whole file compared.
Arbitrary, duplicate, partial, or forged descriptors remain rejected. The current
root profile binds all three dependency gitlinks; sync pins and provenance carry
all three descriptors and observed HEADs. Earlier references to two links above
describe the historical profile. Deleted fixture payloads must never be opened,
read as blobs, restored, or executed. The runtime JavaScript engine is unchanged.

### One-time Fontconfig hook recovery

`node scripts/browser-runtime.mjs recover-hooks --root ABSOLUTE_PATH` resumes
only the failed macOS ARM64 run at ROOT
`cf028101182c506ba94048d0333bcf5fec2d2378`, from exactly `prepared`.
The controller must finish targeted tests and independent review before invoking it.
It does not sync, re-import patches, initialize Fontconfig, or repair upstream refs.

Under the existing root lock it repeats the normal pinned-source, component and
source-variant guards, proves all 272 ordered ROOT patch trees from the immutable
manifest source-variant commit, and strictly proves all 13 native-child queues.
It rejects tracked ordinary dirt, incomplete histories and active Git operations.
The only platform exclusion is the empty, uninitialized Linux-only Fontconfig
160000 gitlink at `b707078e6e8bb6fd115e2080e69b3194c05e4f1c`, with its exact
`checkout_linux` DEPS condition and parent Git root `src`.

Node, nan, Squirrel and ReactiveObjC completion is controller-reported from that
original run's sole-Fontconfig-failure receipt, **not independently tree-proven**
by this command. The recovery receipt records that boundary explicitly and is
bound to the exact ROOT HEAD above. All configured ROOT gitlink queues must have
independent child proofs, apart from the exact Fontconfig exclusion.

Only after these checks, recovery snapshots the validated `.gclient` and existing
`.gclient_entries` bytes. It creates a unique fresh filename in the build root
containing one complete `solutions = [...]` literal. It preserves the validated
solution fields and embeds `"custom_hooks": [{"name": "patch_chromium"}]` inside
that solution dictionary; it emits no subscript or duplicate assignments (both
are rejected by `gclient_eval.ParseLocalConfig`). It copies the verified cache
to `NAME_entries`. It invokes
`gclient runhooks --gclientfile NAME` using the official filename-only option.
Name-only suppression has no `action` key; remaining hooks run normally.
The real `.gclient` and `.gclient_entries` are never modified. Even interruption
cannot leave the normal config with the native hook disabled. `finally` removes
only this invocation's created config/cache files. Unexpected original config or
cache edits cause refusal and no checkpoint promotion; they are never overwritten.
Persistent custom hooks remain invalid. After cleanup, original bytes and all
proofs must repeat unchanged and runhooks must have exited zero before saving
`synced` with the recovery receipt. No build success is implied.

ROOT's possibly overwritten Electron upstream refs are deliberately left alone.
The immutable manifest base and ordered tree proof do not depend on those refs.

## Electron native source variant

The default Electron revision remains upstream
`61f55c4ce540416b3e43f75f6c0f125d22e5e908`. The current manifest selects native vendor commit
`dc9f7a92072a2defd357cead5e72c6d69f56a449`, reconstructed using the procedure above.
The supported descriptor shape under `electron.sourceVariant` is:

```text
{
  "upstreamCommit": "61f55c4ce540416b3e43f75f6c0f125d22e5e908",
  "commit": "<exact 40-hex local vendor HEAD>",
  "patches": [{ "name": "<reviewed filename.patch>", "sha256": "<64-hex raw patch SHA256>" }]
}
```

`electron.commit`, upstream version/tag and depot_tools pins remain unchanged.
The variant requires a distinct exact HEAD and a nonempty ordered list of unique
patch basenames and SHA256 hashes, with no extra fields. Patch paths cannot be
supplied by a manifest or caller. The sole queue is this tooling repository's
`runtime/patches/electron/.patches`; its exact bytes must be the declared names,
one per line with a final LF. The directory, queue file and patches must be
canonical, regular files (directory for the queue directory), without symlink
redirection. Missing queues, changed bytes/hashes, reordered names and duplicates
fail closed. Without a variant, no patch queue is needed.

Prepare acquisition and gclient sync select the variant HEAD. A local vendor
object must already be available to the checkout; the controller never creates
it, applies native patches to the working tree, or resets an existing checkout.
Existing origin, tracked-cleanliness (including submodules), canonical-root and
depot_tools guards remain. Before accepting the variant, the shared
`verifyAuthorizedPatchQueue` proof starts at the pinned upstream tree and applies
each canonical patch using a temporary Git index. It requires exactly one linear
single-parent commit per patch, in queue order, and equality of each resulting
complete tree with its exact commit tree. Git replacement objects are disabled
for this proof; HEAD and cleanliness are checked again after it. The real index
and source worktree are not modified by verification.

The source observation, build identity and recorded `electron` retain the exact
manifest descriptor, use `actualCommit = sourceVariant.commit`, and add
`patchProof: { base, head, queueDigest, patches }`. `queueDigest` is the SHA256 of
`JSON.stringify(patches)` for the ordered `{name, sha256}` records. Identity is
rechecked around build and at record; changed manifest/commit/queue/artifacts
cannot reuse an old successful build checkpoint. Baseline provenance keeps its
original shape, with upstream `actualCommit` and no `patchProof`.

The launcher compares the entire Electron observation with the manifest and the
current canonical queue hashes, including the exact proof, before invoking its
runner. It does not run Git or inspect the source checkout. A distribution using
this launcher must retain the reviewed queue at the corresponding canonical
module-relative tooling location; a missing queue fails closed.

After the controller preserves the complete baseline app and provenance with
hash evidence, explicit `configure` is allowed from `recorded`. It validates the
new source, clears the successful build checkpoint through the normal synced /
configured stages, and requires a new build before record. It does not edit the
baseline backup. No checkpoint fabrication or implicit adoption of old artifacts
is supported. No Electron gitlink is added to the Chromium parent by this contract.

Focused native-contract verification:

```sh
node --test scripts/browser-runtime-electron-variant.test.mjs scripts/browser-runtime.test.mjs scripts/browser-lab.test.mjs scripts/browser-runtime-patched-links.test.mjs
```

Harmless Git fixtures and synthetic runtime/launcher tests validate this contract;
they do not establish native compilation, real passkey QR success, or signing and
platform-provider capability.
