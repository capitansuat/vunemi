# Browser Lab packaging preparation

The original preparation report below is historical. The 8 December native browser authentication spec records an existing source-built baseline package and parent-verified password login/restart persistence. This Task3 update changes Bluetooth package metadata only; no new package or native passkey acceptance is established by its Node fixtures.

Actual local Lab packaging may proceed under the existing Task3 design and implementation approval only after the source job is complete and stable and Task1 records genuine provenance. No new question or user approval is needed for this routine plan execution. This approval does not include publishing or installation. Invoke:

```sh
node scripts/package-browser-lab.mjs --root /absolute/canonical/source-root --output /absolute/canonical/fresh-lab-parent
```

The output parent itself must not exist; its parent directory must already exist and be canonical. Choose a dedicated location outside source, repository, production build and Applications directories. Existing output, including dangling symlinks, is rejected. Exclusive mkdir also rejects a concurrent creator. Failures retain the reserved directory for inspection; there is no automatic cleanup, install or replacement. Retry with a different fresh parent. Do not use an existing production output parent, including a custom production location: custom production paths cannot be inferred globally.

The strict CLI accepts exactly these two path options in this order and prints JSON metadata plus the builder result. It accepts no Electron arguments. Importing the module does not package anything. `packageLab` exposes filesystem, runner and build-adapter seams for Node fixtures; these are not CLI switches or provenance bypasses. Provenance validation always uses the existing `browser-lab.mjs` validator and repository manifest.

## Local builder integration

The inspected installed version is electron-builder / app-builder-lib 26.15.3. Only the public `electron-builder.build(options)` API is used, in a child Node process with signing credentials and Electron/Node override environment variables removed. A different installed builder version fails closed pending a new audit.

Inspected installed code:

- `app-builder-lib/out/electron/ElectronFramework.js`, `unpack`: a nonempty string `electronDist` directly invokes `selectElectron`. Missing paths throw; the default download path is reached only without an explicit resolved distribution. The directory branch copies with `DO_NOT_USE_HARD_LINKS`. A directory containing the expected stock zip would select that zip, so our distribution directory is freshly created with only `Electron.app`.
- `app-builder-lib/out/macPackager.js`, `getElectronSrcDir`: expects `Electron.app` beneath that distribution directory. Builder performs normal bundle metadata/helper renaming; this script does not manually rewrite an app.
- `app-builder-lib/out/mac/MacTargetHelper.js`: identity `-` selects ad-hoc signing. `notarize:false` disables notarization.
- `electron-builder/out/builder.js`: public `build` normalizes the explicit mac dir / ARM64 options.

Provenance checks precede output creation, builder resolution and runner invocation. They require the fixed Task1 manifest pins, source variants, GN settings, target, artifact paths, sizes and hashes. There is no installed Chrome/Electron lookup, PATH executable search, stock distribution fallback or Electron download option.

The entire recorded source bundle is inventoried by path/type/mode/hash and internal symlink target. Escaping links are rejected. `fs.cp` recursively copies the recorded `Electron.app` to `output/electron-dist/Electron.app`, without hardlinks, and the copy is compared with that inventory. Source provenance and the original complete bundle are revalidated in `finally`, including after builder failure. This detects concurrent changes; it is not an operating-system lock against hostile concurrent writers. Do not package while the source job modifies its output.

A fresh isolated project under `output/project` contains only the seven explicit runtime/lab package files. The entry is `main.cjs` in `app.asar`. The configuration has no inherited production config, dependency rebuild, production bootstrap, extra resources/files, updater or publishing. The builder receives an absolute staged `electronDist`; output is confined to `output/artifacts`. Identity is `com.vunemi.browserlab`, product name `Vunemi Browser Lab`, executable name `VunemiBrowserLab`. Electron's own framework and sandbox helpers remain necessary runtime components; no production Vunemi native helpers are added.

## Signing and noDebug packaged acceptance gate

Actual invocation later requests local ad-hoc signing only. Hardened runtime, automatic entitlements and notarization are disabled. No Developer ID, Apple entitlement approval, Gatekeeper acceptance, TCC permissions, distribution readiness or SDK/ABI compatibility is claimed. Builder/osx-sign defaults and source-runtime execution still need inspection on a real result. Do not infer a valid signature from a successful adapter fixture.

Before any live acceptance, verify the final bundle identifier/executable and asar contents, ARM64 Mach-O architecture, nested code signatures (`codesign --verify --deep --strict`), effective entitlements and absence of production resources/updater/native helpers. Confirm source hashes remain unchanged. Do not install automatically.

The existing Lab disables DevTools in its web preferences; the packaging CLI forwards no debug flags and strips Electron/Node override environment variables from the builder process. These are not a packaged noDebug security boundary. A user launching the app directly may still supply Chromium switches unless the source runtime itself rejects them. The packaged gate must explicitly check remote-debugging port/pipe, inspect flags, DevTools/menu access, guest/preload isolation and unwanted listening endpoints on the real package. No runtime enforcement was added in this ownership scope, and no noDebug live pass is claimed. Human UI, OAuth, native permission prompts and persistence acceptance remain separate, without real user sign-ins during this task.

## Original Task3 preparation report (historical)

Requested report destination: `.superpowers/sdd/2026-12-06-browser-runtime/lab-packaging-report.md`. This report is retained here because file ownership is explicitly limited to this document and the two packaging scripts; that separate report file was not written.

Changed paths: `scripts/package-browser-lab.mjs`, `scripts/package-browser-lab.test.mjs`, `runtime/lab/PACKAGING.md`.

Focused verification: `node --test scripts/package-browser-lab.test.mjs scripts/browser-lab.test.mjs` passed 50/50 tests (17 packaging, 33 existing Lab tests). `node --check scripts/package-browser-lab.mjs` passed. The installed public builder export and configuration schema were inspected without calling build. Fixtures use synthetic provenance only inside temporary test directories; nothing is recorded as a real source build. Coverage includes missing/tampered/stock provenance, wrong architecture, source/repository output overlap, canonical paths, existing-output preservation, concurrent reservation, symlink escape, staging inode separation, isolated payload/configuration, failure behavior, whole-bundle source mutation detection, sanitized runner invocation and strict CLI arguments.

Concerns: real source build unavailable; builder integration and local signing unexecuted; packaged noDebug and native acceptance remain pending. No source-job changes, production edits, actual build/package/sign/install/publish, commits, subagents or full suite runs.


## Native authentication Task3: Bluetooth purpose metadata (8 December)

The packaging configuration explicitly sets `mac.extendInfo.NSBluetoothAlwaysUsageDescription` to:

> Vunemi Browser Lab uses Bluetooth to verify that your nearby phone is present when you use a phone passkey to sign in.

This describes phone-passkey proximity verification, not credential storage or access to Apple platform passkeys. electron-builder 26.15.3 merges `mac.extendInfo` into the main application plist in `macPackager.js` (`applyCommonInfo`), overriding the source Electron generic Bluetooth text. No helper plist rewriting or additional payload file is required.

Pinned source evidence: `electron/shell/browser/resources/mac/Info.plist` already declares the generic Bluetooth purpose. Chromium `base/process/process_info_mac.mm` checks the responsible application's bundle for `NSBluetoothAlwaysUsageDescription`; it returns true immediately for a self-responsible app, relying on the application declaring the metadata. `device/fido/fido_discovery_factory.cc` disables hybrid discovery if that check fails, and `device/fido/fido_request_handler_base.cc` similarly guards Bluetooth calls. Their comments explain the macOS SIGABRT risk when the responsible app lacks metadata and warn that terminal launches may attribute responsibility to a parent app. The usage description therefore belongs on the Lab application itself; adding it does not make every launch method safe or grant TCC access. Parent-controlled native UI launch and actual responsible-app attribution still need verification on the future package. This metadata-only task requests no permission and launches nothing.

| Capability | Boundary |
| --- | --- |
| Phone passkey / hybrid QR | Metadata prepared; native patch compile, reviewed source provenance, fresh package and user-driven real-phone acceptance required before claiming support. |
| Bluetooth permission/power | Description is not consent or authorization. Native explicit-user-action flow and actual macOS permission behavior remain separate acceptance work. |
| Apple iCloud / third-party platform passkeys | Pending genuine managed browser public-key-credential entitlement and signing/approval; no entitlement is fabricated. |
| Device-bound TouchID | Requires separately valid signed Keychain-group configuration; this change makes no Keychain or TouchID capability claim. |
| USB PIN / Chrome Sync / Google Password Manager | Not established by Bluetooth metadata; separate capability work or outside the selected slice. |

The seven Lab files, source provenance validator, custom-distribution-only path, independent staging copy, exclusive fresh-output reservation and post-package source revalidation are retained. Signing remains local ad-hoc; no managed Apple entitlement or Keychain group is added. Do not infer metadata or signature verification on a new artifact from configuration tests.

Focused verification for this update: `node --test scripts/package-browser-lab.test.mjs` passed 18/18 tests. The new regression first failed on absent metadata, then verified the actual JSON-serialized builder options: phone/passkey/proximity purpose, only the intended plist override, seven-file payload, staged distribution path and existing signing restrictions. No actual package, UI launch, TCC request, install, publish or commit occurred. Independent review and integration/live acceptance remain with the main plan. Report: `.superpowers/sdd/2026-12-06-browser-runtime/native-package-report.md`.
