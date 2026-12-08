/** The packager attests exact source/binary provenance before bundling this marker.
 * Hybrid discovery and account selection live in C++; there is no JS hybrid API.
 * configureWebAuthn is the real native WebAuthn binding, not a TouchID capability claim.
 */
export function nativePhonePasskeys(deps: {
  packaged: boolean; platform: string; arch: string; electronVersion: string | undefined;
  configureWebAuthn: unknown; readMarker: () => string;
}): boolean {
  if (!deps.packaged || deps.platform !== "darwin" || deps.arch !== "arm64" ||
      deps.electronVersion !== "44.7.0" || typeof deps.configureWebAuthn !== "function") return false;
  try {
    const marker: unknown = JSON.parse(deps.readMarker());
    if (!marker || typeof marker !== "object" || Array.isArray(marker)) return false;
    const value = marker as Record<string, unknown>;
    return value.schemaVersion === 1 && value.nativePhonePasskeys === true &&
      value.electronVersion === deps.electronVersion &&
      value.patchSha256 === "b935dc2cd06f9379d9eb213990c30d73550e91bd243ed1bd604342f0f31517b0";
  } catch {
    return false;
  }
}
