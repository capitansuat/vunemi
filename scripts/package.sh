#!/usr/bin/env bash
# Builds Vunemi as a real .app, signed, with the permissions macOS insists on.
#
# Three things here are not optional, and each was found the hard way:
#
#  * The app must be packaged. TCC attributes a permission request to the
#    *responsible* process — the one that started the chain — so an app run
#    from a terminal or another program asks on that program's behalf, and
#    calendar access is refused with no dialog at all.
#  * It must be signed with the entitlements. Under the hardened runtime
#    kTCCServiceCalendar requires com.apple.security.personal-information.
#    calendars; without it the refusal is silent.
#  * It must be built outside iCloud's reach. A synced folder leaves
#    com.apple.fileprovider xattrs on every file and codesign refuses them
#    ("resource fork, Finder information, or similar detritus not allowed").
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
out="${VUNEMI_BUILD_DIR:-$HOME/.vunemi-build}"
entitlements="$here/apps/desktop/build/entitlements.mac.plist"
# The helper's own, narrower list: see the file for why it is kept apart.
helper_entitlements="$here/native/VunemiHelper/VunemiHelper.entitlements"
distribution="${VUNEMI_DISTRIBUTION:-0}"

# Custom runtime is explicit and fails closed before helpers or application builds.
# Keep staging private and independent: electron-builder may rewrite its input.
runtime_tmp=""
webauthn_tmp=""
cleanup_package() {
  if [ -n "$runtime_tmp" ]; then rm -rf "$runtime_tmp"; fi
  if [ -n "$webauthn_tmp" ]; then rm -rf "$webauthn_tmp"; fi
}
trap cleanup_package EXIT
runtime_config=()
if [ "$distribution" = "1" ] && [ -z "${VUNEMI_BROWSER_RUNTIME_ROOT:-}" ]; then
  echo "Distribution requires the verified Electron 45 phone-passkey runtime (VUNEMI_BROWSER_RUNTIME_ROOT)." >&2
  exit 1
fi
if [ "${VUNEMI_BROWSER_RUNTIME_ROOT+x}" = "x" ]; then
  runtime_tmp="$(mktemp -d -t vunemi-browser-runtime)"
  # macOS /var is a symlink; provenance and staging use canonical paths.
  runtime_tmp="$(cd "$runtime_tmp" && pwd -P)"
  runtime_builder_config="$(node "$here/scripts/package-vunemi-runtime.mjs" --prepare --root "$VUNEMI_BROWSER_RUNTIME_ROOT" --stage "$runtime_tmp/stage")"
  runtime_config=(--config "$runtime_builder_config")
fi

# A stable identity, when there is one (scripts/signing-identity.sh). Ad hoc
# works, but an ad-hoc app is identified by the hash of its code, so every
# build is a new app to macOS and the calendar permission stays with the
# previous one. The independent vault broker preserves its exact signed
# binary across desktop updates. A self-signed build waits a few seconds at launch (~6 s measured) while
# taskgated checks it; that is all it costs.
find_identity() { security find-identity -p codesigning | grep "\"$1\"" | head -1 | awk '{print $2}' || true; }
identity="${VUNEMI_SIGN_IDENTITY:-$(find_identity "Vunemi Signing")}"
if [ -z "$identity" ]; then
  identity="-"
  echo "! UYARI: kalıcı imza kimliği yok, ad-hoc imzalanıyor."
  echo "!   Her derleme Takvim iznini sıfırlar."
  echo "!   Bir kez çalıştır: pnpm signing-identity"
fi

# A build for other people. Two kinds, by the identity that signs it:
#
#  * Developer ID: timestamped for notarization, and without the library
#    validation exception, which a Team ID makes unnecessary.
#  * Self-signed (no Apple Developer account): the site download. Gatekeeper
#    blocks the first launch until the user chooses "Open Anyway" in System
#    Settings, and the install page walks them through it. The signature is
#    still worth having: every update from the same identity is the same app
#    to macOS, so permissions and the Vault's keychain item carry over. It
#    keeps the local entitlements (no Team ID means dyld needs the library
#    exception) and signs offline, since only notarization needs a timestamp.
#
# Either way it goes to its own folder, next to the local test build rather
# than over it, and ends as a DMG.
developer_id=0
if [ "$distribution" = "1" ]; then
  if [ "$identity" = "-" ]; then
    echo "! Dağıtım derlemesi ad-hoc imzalanmaz: her sürüm macOS'a yeni bir uygulama olurdu." >&2
    echo "!   Önce: pnpm signing-identity" >&2
    exit 1
  fi
  if security find-identity -p codesigning | grep -F "$identity" | grep -q '"Developer ID Application:'; then
    developer_id=1
  fi
  out_app="$out/dist"
else
  out_app="$out"
fi
app="$out_app/mac-arm64/Vunemi.app"
if [ "$developer_id" = "1" ]; then
  timestamp=(--timestamp)
  dist_entitlements="$(mktemp -t vunemi-entitlements).plist"
  cp "$entitlements" "$dist_entitlements"
  /usr/libexec/PlistBuddy -c "Delete :com.apple.security.cs.disable-library-validation" "$dist_entitlements"
  entitlements="$dist_entitlements"
else
  # Offline: Apple's timestamp server is not asked.
  timestamp=(--timestamp=none)
fi

# Native browser Touch ID is opt-in: a real Apple profile must authorize this app and Keychain group.
# The profile is decoded and checked before any build work; self-signed releases keep ordinary browsing.
webauthn_profile="${VUNEMI_WEBAUTHN_PROFILE:-}"
if [ -n "$webauthn_profile" ]; then
  if ! security find-identity -p codesigning | grep -F "$identity" | grep -Eq '"(Developer ID Application:|Apple Development:)'; then
    echo "! Native browser passkeys need an Apple signing identity and provisioning profile." >&2
    exit 1
  fi
  webauthn_tmp="$(mktemp -d -t vunemi-webauthn)"
  node "$here/scripts/browser-webauthn-signing.mjs" "$entitlements" "$webauthn_profile" "$webauthn_tmp/entitlements.plist" "$identity"
  entitlements="$webauthn_tmp/entitlements.plist"
fi

# The desktop helper is cached per source version. It no longer reads the
# vault key; the independent VunemiVaultHelper has its own narrow source cache.
# Xcode or the SDK changing alone need not invalidate either binary — yet the same source then compiles to a different binary
# (measured 23 Sep: 276616 → 275816 bytes after the Xcode licence). So the
# signed binary is kept under a hash of what it is made from, and reused
# for as long as that stays the same, whatever the toolchain did.
helper_src="$here/native/VunemiHelper"
helper_key="$(node "$here/scripts/helper-source-key.mjs" "$helper_src" "$helper_entitlements" "$identity" "$developer_id")"
# An empty or odd key would put every build in one shared cache slot and reuse
# a stale signed helper whatever its sources say; refuse it instead.
if ! [[ "$helper_key" =~ ^[0-9a-f]{16}$ ]]; then
  echo "! yardımcı önbellek anahtarı hesaplanamadı: '$helper_key'" >&2
  exit 1
fi
helper_cache="$out/helper-cache/$helper_key/VunemiHelper"
helper_build="$helper_src/.build/release/VunemiHelper"

if [ -x "$helper_cache" ] && [ "$identity" != "-" ]; then
  echo "› yardımcı değişmedi ($helper_key): önbellekteki imzalı kopya kullanılıyor"
  # electron-builder copies from the build folder; give it the same binary.
  mkdir -p "$(dirname "$helper_build")"
  cp -p "$helper_cache" "$helper_build"
else
  echo "› yardımcı derleniyor ($helper_key)"
  # The builder's folders stay out of the binary: mapped in the compiler's
  # strings, and the debug symbol table (which lists object files by full
  # path) stripped.
  (cd "$helper_src" && swift build -c release -Xswiftc -file-prefix-map -Xswiftc "$helper_src=." -Xswiftc -debug-prefix-map -Xswiftc "$helper_src=.")
  strip -S "$helper_build"
  if grep -q -a -F "$HOME/" "$helper_build"; then
    echo "! yardımcı derleme yolunu (kullanıcı klasörü) içeriyor"
    exit 1
  fi
fi

# The meeting recorder. It holds no key, so nothing asks again when its
# signature changes, and it is simply built each time.
recorder_src="$here/native/VunemiRecorder"
recorder_entitlements="$recorder_src/VunemiRecorder.entitlements"
recorder_build="$recorder_src/.build/release/VunemiRecorder"
echo "› kaydedici derleniyor"
(cd "$recorder_src" && swift build -c release -Xswiftc -file-prefix-map -Xswiftc "$recorder_src=." -Xswiftc -debug-prefix-map -Xswiftc "$recorder_src=.")
strip -S "$recorder_build"
if grep -q -a -F "$HOME/" "$recorder_build"; then
  echo "! kaydedici derleme yolunu (kullanıcı klasörü) içeriyor"
  exit 1
fi

# What another assistant starts to read meetings. It holds no key and asks
# macOS for nothing, so it too is simply built each time.
meetings_src="$here/native/VunemiMeetings"
meetings_build="$meetings_src/.build/release/VunemiMeetings"
echo "› toplantı köprüsü derleniyor"
(cd "$meetings_src" && swift build -c release -Xswiftc -file-prefix-map -Xswiftc "$meetings_src=." -Xswiftc -debug-prefix-map -Xswiftc "$meetings_src=.")
strip -S "$meetings_build"
if grep -q -a -F "$HOME/" "$meetings_build"; then
  echo "! toplantı köprüsü derleme yolunu (kullanıcı klasörü) içeriyor"
  exit 1
fi

bash "$here/scripts/build-vault-helper.sh" "$identity" "$developer_id"

echo "› uygulama paketleniyor → $out"
pnpm --filter @vunemi/desktop exec electron-vite build
# A local test build may be opened with --remote-debugging-port (live tests
# drive it over CDP) and shows a warning while it is. A build for other
# people (VUNEMI_DISTRIBUTION=1) refuses to start that way.
test_build=()
if [ "$distribution" != "1" ]; then
  test_build=(--config.extraMetadata.vunemiLocalTestBuild=true)
else
  echo "› dağıtım derlemesi: uzaktan hata ayıklama ile açılmaz"
fi
pnpm --filter @vunemi/desktop exec electron-builder --dir --publish never ${runtime_config[@]+"${runtime_config[@]}"} --config.directories.output="$out_app" ${test_build[@]+"${test_build[@]}"}

# Explicit application license ships outside ASAR for both stock and custom runtimes.
mkdir -p "$app/Contents/Resources/licenses"
cp -p "$here/LICENSE" "$app/Contents/Resources/licenses/Vunemi-LICENSE"

if [ -n "$runtime_tmp" ]; then
  node "$here/scripts/package-vunemi-runtime.mjs" --verify --root "$VUNEMI_BROWSER_RUNTIME_ROOT" --stage "$runtime_tmp/stage"
  node "$here/scripts/package-vunemi-runtime.mjs" --verify-package --app "$app"
fi

echo "› motor"
bash "$here/scripts/build-engine.sh"
source "$here/scripts/engine-version.sh"
engine_cache="$out/engine-cache/$engine_tag"
cp -p "$engine_cache/llama-server" "$app/Contents/Resources/llama-server"
mkdir -p "$app/Contents/Resources/licenses"
cp -p "$engine_cache/LICENSE" "$app/Contents/Resources/licenses/llama.cpp-LICENSE"
# The flight search is based on Fli (MIT); its notice ships with the app.
cp -p "$here/apps/desktop/src/main/flights/LICENSE" "$app/Contents/Resources/licenses/fli-LICENSE"

echo "› ses motoru"
bash "$here/scripts/build-whisper.sh"
whisper_cache="$out/whisper-cache/v1.9.4"
cp -p "$whisper_cache/whisper-server" "$app/Contents/Resources/whisper-server"
cp -p "$whisper_cache/LICENSE" "$app/Contents/Resources/licenses/whisper.cpp-LICENSE"

echo "› konuşmacı motoru"
bash "$here/scripts/build-speakers.sh"
speakers_cache="$out/speakers-cache/v1.13.8"
cp -p "$speakers_cache/sherpa-onnx-offline-speaker-diarization" "$app/Contents/Resources/sherpa-onnx-offline-speaker-diarization"
cp -p "$speakers_cache/LICENSE" "$app/Contents/Resources/licenses/sherpa-onnx-LICENSE"

echo "› MarkItDown"
bash "$here/scripts/build-markitdown.sh"
markitdown_cache="$out/markitdown/0.1.9/markitdown-0.1.9-macos-arm64"
rm -rf "$app/Contents/Resources/markitdown"
cp -Rp "$markitdown_cache" "$app/Contents/Resources/markitdown"
cp -p "$markitdown_cache/licenses/markitdown-LICENSE" "$app/Contents/Resources/licenses/markitdown-LICENSE"
cp -p "$markitdown_cache/licenses/python-LICENSE.txt" "$app/Contents/Resources/licenses/python-LICENSE.txt"

echo "› imzalanıyor (önce yardımcı ve motor, sonra uygulama) — kimlik: $identity"
# MarkItDown's Python and its compiled modules: Vunemi's identity, without the
# hardened runtime. Under it, library validation would refuse the modules,
# which numpy, lxml and the rest built and signed themselves. It runs only
# inside the add-on sandbox (no network, only the job's folder).
find "$app/Contents/Resources/markitdown" -type f \( -name "*.so" -o -name "*.dylib" -o -name "python3.12" \) -print0 \
  | xargs -0 codesign --force "${timestamp[@]}" --sign "$identity"
# Hardened runtime and no entitlements: the engine needs none — it reads one
# file and listens on 127.0.0.1.
codesign --force --options runtime "${timestamp[@]}" --identifier com.vunemi.engine --sign "$identity" "$app/Contents/Resources/llama-server"
# The same for the speech engine: it reads one model file and the WAV it is
# sent on 127.0.0.1, and needs no entitlement for either.
codesign --force --options runtime "${timestamp[@]}" --identifier com.vunemi.whisper --sign "$identity" "$app/Contents/Resources/whisper-server"
# And for telling speakers apart: it reads the WAV and the two model files it
# is named, and prints who spoke when.
codesign --force --options runtime "${timestamp[@]}" --identifier com.vunemi.speakers --sign "$identity" "$app/Contents/Resources/sherpa-onnx-offline-speaker-diarization"
if [ -x "$helper_cache" ] && [ "$identity" != "-" ]; then
  # Already signed, and it must stay byte for byte what the keychain knows.
  cp -p "$helper_cache" "$app/Contents/Resources/VunemiHelper"
else
  codesign --force --options runtime "${timestamp[@]}" --entitlements "$helper_entitlements" \
    --identifier com.vunemi.helper --sign "$identity" "$app/Contents/Resources/VunemiHelper"
  # Ad hoc has no stable identity to keep; only a real one is worth caching.
  if [ "$identity" != "-" ]; then
    mkdir -p "$(dirname "$helper_cache")"
    cp -p "$app/Contents/Resources/VunemiHelper" "$helper_cache"
  fi
fi
cmp "$here/native/VunemiVaultHelper/.build/release/VunemiVaultHelper" "$app/Contents/Resources/VunemiVaultHelper"
codesign --verify --strict "$app/Contents/Resources/VunemiVaultHelper"
codesign -dvvv "$app/Contents/Resources/VunemiHelper" 2>&1 | grep '^CDHash=' | sed 's/^/› yardımcı /'
# Only the microphone; system audio is asked for by Vunemi, which starts it.
codesign --force --options runtime "${timestamp[@]}" --entitlements "$recorder_entitlements" \
  --identifier com.vunemi.recorder --sign "$identity" "$app/Contents/Resources/VunemiRecorder"
# No entitlements: it reads Vunemi's own files and answers on stdout.
codesign --force --options runtime "${timestamp[@]}" \
  --identifier com.vunemi.meetings --sign "$identity" "$app/Contents/Resources/VunemiMeetings"
if [ -n "$webauthn_profile" ]; then
  cp "$webauthn_profile" "$app/Contents/embedded.provisionprofile"
fi
codesign --force --deep --options runtime "${timestamp[@]}" --entitlements "$entitlements" --sign "$identity" "$app"
codesign --verify --deep --strict "$app"
# Packaging must never silently replace the cached Keychain caller signature.
cmp "$here/native/VunemiVaultHelper/.build/release/VunemiVaultHelper" "$app/Contents/Resources/VunemiVaultHelper"
codesign -d -r- "$app" 2>&1 | grep designated

echo "› hazır: $app"
if [ "$distribution" = "1" ]; then
  bash "$here/scripts/make-dmg.sh" "$app" "$identity" "$out_app"
else
  echo "  Finder'dan ya da: open \"$app\""
fi
