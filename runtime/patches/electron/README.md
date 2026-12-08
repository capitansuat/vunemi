# Native macOS hybrid WebAuthn patch — Task 1

Review artifact only. Base Electron `61f55c4ce540416b3e43f75f6c0f125d22e5e908`
(44.7.0), in the controller's Chromium 152 source root. Apply paths are relative
to `src/electron`, with standard `a/` and `b/` prefixes. No source pin changes.
`native-hybrid-files.json` records all nine before/after SHA-256 values.
Queue: `0001-native-macos-hybrid-webauthn.patch` only.

macOS ordinary kModal/WebAuthentication only; excludes immediate, autofill,
ambient, upgrade, disabled, virtual and test discovery override requests.
Chromium crypto::RandBytes, caBLEv2 qr::Encode and GenerateCode create the native
QR. QR and phone credential metadata stay native. AX label: "Scan with phone".
No new JS/IPC/log/clipboard/export, Profile/GPM/Apple-provider or saved pairing
path. The pinned WebAuthn QR encoder sets supports_linking=false.

FIDO's responsible-process Bluetooth metadata gate must pass. Packager must add
the usage string; launch through Finder/native UI. Terminal parentage can make
hybrid unavailable. Direct FIDO TCC/power callbacks run only after a native
button click. Pending/denied/off/unavailable/error states are explicit. Network
context uses the originating RenderFrameHost's StoragePartition. Chromium retains
all RP/origin validation and cryptography. The sheet displays RP and origin.

Request teardown/abort closes the sheet. Requesting-frame or ancestor navigation,
frame deletion, tab destruction and cancel terminate the request. Weak callbacks
invalidate late permission/button events. Competing sheets are rejected without
queueing. Phone-account confirmation reuses the native sheet; USB preserves the
existing account-selection API and unsupported-PIN behavior.

GN changes: four new controller/sheet files in filenames.lib_sources_mac;
mac-only //crypto and //components/qr_code_generator:qr_code_generator dependencies
in electron_lib; standalone //electron:native_hybrid_unittests with base runner,
base test support, content/public/browser, device/fido, QR generator and gtest.
No new Cocoa framework dependency is necessary.

## Compile/test AFTER independent review and controller variant application

Do not run against the preserved baseline. Controller owns variant application,
ancestry/tree/hash proof, GN regeneration with existing args, build and provenance.
From the reviewed variant's <root>/src, after GN regeneration:

```sh
ninja -C out/LocalArm64 electron native_hybrid_unittests
out/LocalArm64/native_hybrid_unittests --gtest_filter='NativeHybrid*'
```

Ten native tests cover presentation/source/virtual gates, both QR request types
and no-linking flag, permission/denial, power confirmation, unavailable hardware,
once-only cancel/late permission, destruction/late actions, terminal errors.
No credential or live Bluetooth operation is used by these unit tests.

Staged controller, tests, sheet and delegate passed syntax-only compilation using
the pinned build's actual flags and staged headers first (Chromium gtest headers,
not Node's vendored copy). Not GN generation, native linking, test execution,
real sheet/lifetime acceptance, or successful phone authentication.

Required integration: GN/dependency/native link, focused gtests, parent's loopback
modal/abort/navigation/tab destruction/wrong-RP/conditional fixtures, overlaps,
TCC allow/deny, Bluetooth off/unavailable, native AX without active QR capture,
and USB selection. Then human phone scan, Google sign-in and restart in the fresh
signed Lab with Bluetooth metadata. Never capture active QR/credential secrets.
Apple platform providers remain pending legitimate signing/approval/integration.

P1 correction: native account completion/responses now belong to the shared
NativeHybridAccountSelection state, independently of the transport controller.
Failure invalidates queued selection callbacks and drops the completion before
closing the sheet; content receives false and finishes its original failure.
The regression posts a selection before timeout/failure, takes the same production
failure method, drains the task queue, and checks zero success, one modeled
content failure, no duplicate cancel, and release of captured response ownership.
A positive control checks successful selection completes exactly once. These
new tests are included by the NativeHybrid* filter; native execution is pending.

## Materialized local source variant — 8 December 2026

After independent P1 correction/review, the controller applied the exact patch
with `git apply --index` to clean upstream
`61f55c4ce540416b3e43f75f6c0f125d22e5e908`. Resulting local vendor commit:
`dc9f7a92072a2defd357cead5e72c6d69f56a449`.
Patch SHA256: `b935dc2cd06f9379d9eb213990c30d73550e91bd243ed1bd604342f0f31517b0`.
This is source-build metadata, not a product-repository commit or publication.
The native patch belongs only in `electron.sourceVariant.patches`; the top-level
`patches` namespace remains the existing Chromium omission contract.

For identical local commit reproduction, author AND committer are
`Vunemi Runtime Build <runtime-build@vunemi.invalid>`, both dates are
`2026-12-08T00:00:00Z` (UTC), commit signing is disabled, and the exact message is:

```text
Vunemi: native macOS hybrid WebAuthn

Add reviewed Chromium FIDO phone QR transport and native macOS request UI. No Apple entitlement bypass.
```

A fresh source acquisition cannot fetch this local-only commit from upstream.
Materialize and verify the reviewed patch on the clean pinned Electron checkout
before asking the strict controller to accept the declared variant. Never reset
an existing checkout, fetch an unrelated fork, or weaken the source checks to
make this succeed. Independent tree proof must reproduce the declared head and
patch queue; source commit presence alone is insufficient.

Baseline app, original manifest, state and provenance were preserved separately
before application. Actual native compile, ten gtests, local package and phone
acceptance remain independent gates; the commit above is not their evidence.
