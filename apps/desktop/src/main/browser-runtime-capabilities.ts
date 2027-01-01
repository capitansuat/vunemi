/** The packager attests exact source/binary provenance before bundling this marker.
 * Hybrid discovery and account selection live in C++; there is no JS hybrid API.
 * configureWebAuthn is the real native WebAuthn binding, not a TouchID capability claim.
 */
export function nativePhonePasskeys(deps: {
  packaged: boolean; platform: string; arch: string; electronVersion: string | undefined;
  configureWebAuthn: unknown; readMarker: () => string;
}): boolean {
  if (!deps.packaged || deps.platform !== "darwin" || deps.arch !== "arm64" ||
      deps.electronVersion !== "45.8.3" || typeof deps.configureWebAuthn !== "function") return false;
  try {
    const marker: unknown = JSON.parse(deps.readMarker());
    if (!marker || typeof marker !== "object" || Array.isArray(marker)) return false;
    const value = marker as Record<string, unknown>;
    return value.schemaVersion === 1 && value.nativePhonePasskeys === true &&
      value.electronVersion === deps.electronVersion &&
      value.patchSha256 === "1a456662ba5d240372c40d95c4b64f8716a70f9a8bd0cde3f482c22b3550f44e";
  } catch {
    return false;
  }
}
