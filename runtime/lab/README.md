# Vunemi Browser Lab

Standalone, human-only browser scaffold for the source-built Electron 44.7.0 runtime. No production application imports, updater, Chrome transfer, external browser launch, agent services, debugger or credential logging.

From this checkout:

```sh
node --test scripts/browser-lab.test.mjs
node scripts/browser-lab.mjs --root '<runtime-root>'
```

The launcher requires real Task1 provenance v1, the exact repository manifest hash/source pins/target/GN settings, and the fixed executable and framework paths with matching sizes and SHA256. No PATH, installed Electron, Chrome or stock-runtime fallback exists. Missing provenance stops before spawning. Fixtures are for Node tests only; never use them for a real launch. Do not run source/build commands concurrently with the controller's ongoing sync.

The fixed profile is appData/Vunemi Browser Lab for both userData and sessionData; symlink aliases are rejected. Initial directory creation and both setPath calls happen synchronously before ready. The single-instance lock precedes session/window initialization. The persistent browser partition is persist:vunemi-browser-lab. There is no profile override or migration from production/Chrome. Cookie/storage persistence is configured, but restart persistence has not been accepted on a real binary. Open tabs themselves are not restored after restart.

The local sandboxed shell supplies tabs, address entry, back/forward/reload, and close controls. Remote pages use separate sandboxed/context-isolated WebContentsView instances without Node, preload or DevTools. Only HTTP(S) page navigation and popups are allowed. New tabs initially remain blank until the human enters an address. UI commands require the exact local shell's top-level sender/frame/URL. Downloads are cancelled.

Popup handling uses the installed 44.7.0 createWindow override and returns the view's WebContents to Electron. Supplied popup WebContents is adopted rather than replaced, preserving the original guest/opener object when provided. This fixture-tested wiring does not establish real OAuth acceptance; blank/custom-scheme popup flows are deliberately denied by the HTTP(S) policy.

Permission requests show the requesting origin, tab and permission with Deny/Allow once. Closing or navigating the tab cancels pending callbacks. Decisions are not persisted. Permission checks and device permissions default to deny; Bluetooth selection is cancelled. These restrictive defaults can make some site capabilities unavailable, and real permission API behavior needs human acceptance. There is no certificate-error override or weakened TLS/site isolation.

Identity is Vunemi Browser Lab / com.vunemi.browserlab at the application API level. The executable is still the unmodified recorded source Electron bundle; this scaffold does not rewrite its macOS bundle metadata or sign it.

## Verification boundary

Node fixtures exercise provenance rejection, exact runner selection, profile isolation, losing-instance startup, tab/popup lifecycle, IPC trust checks, permissions and downloads. They neither launch Electron nor test the actual Chromium renderer, popup/opener semantics, native UI, restart persistence, authentication, OS prompts, SDK/ABI compatibility or signing. Source sync/build/record must finish before a guarded real launch can occur. Human-only live UI and authentication acceptance remains separate work; do not use real user sign-ins during this task.

## Reconstructing the runtime source

The current native Electron and Chromium/component vendor commits are local
derivations, not revisions available from upstream remotes. Follow the portable
[reconstruction procedure](../README.md#portable-reconstruction-of-the-current-vendor-commits)
before preparing a new source/build tree. Published manifest removals and the
Electron patch queue reproduce all five exact commit IDs without a binary
download or access to omitted fixture payloads. Reconstruction alone does not
create build provenance or establish a working browser.
