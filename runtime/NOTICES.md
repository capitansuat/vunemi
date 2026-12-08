# Packaged runtime notices

macOS packaging copies the repository GPL license to `Vunemi.app/Contents/Resources/licenses/Vunemi-LICENSE` before signing. Custom source-Electron packaging additionally stages the selected source tree's `src/electron/LICENSE` as `licenses/Electron-LICENSE` and the complete Chromium third-party credits as `licenses/LICENSES.chromium.html`. Both are separate resources outside ASAR.

The runtime adapter first looks beside the recorded Electron.app for `LICENSES.chromium.html`, then `gen/components/resources/about_credits.html`. Missing, empty, symlinked, malformed or sample-credit files fail closed. An explicit `VUNEMI_CHROMIUM_NOTICES=/absolute/path/to/LICENSES.chromium.html` overrides that lookup and must also validate; an invalid override never falls back. This environment variable selects only notice data, never a runtime binary. Electron's MIT notice always comes from the selected source root, not the installed stock distribution.

For a development source build with `generate_about_credits=false`, generate notice data separately using the pinned source's existing official generator. This does not compile Chromium, change GN arguments or write the source runtime bundle:

```sh
PYTHONDONTWRITEBYTECODE=1 python3 \
  '<runtime-root>/src/tools/licenses/licenses.py' \
  credits --target-os=mac '<notice-output>/LICENSES.chromium.html'
```

Review generation diagnostics before distributing; the upstream generator can report metadata problems. For the 0.6.11 source tree, generation completed with an empty diagnostic log, producing 20,046,436 bytes with SHA-256 `892532c5fea93309fe3d11be9546272d2e77f72badce4bec0b33174b398e4de5`.

Pass this environment assignment to the distribution-build invocation:

```sh
VUNEMI_CHROMIUM_NOTICES='<notice-output>/LICENSES.chromium.html'
```

Choose an existing writable output directory and preserve the generated artifact until packaging finishes; regenerate if temporary files are cleaned or the source version changes. Preparation copies independent notice files into private staging and records/checks the original notice hashes alongside the existing whole-bundle provenance proof. Output verification requires the explicit Vunemi, Electron and Chromium notice files and rejects placeholder Electron/Chromium contents. Capability-marker bytes, runtime provenance/binary hashes, fuses, helpers, ASAR and signing settings are unchanged. These checks establish notice inclusion/structural validity, not a general legal-compliance certification.
