import { describe, expect, it } from "vitest";
import { nativePhonePasskeys } from "../../src/main/browser-runtime-capabilities.js";
const marker = { schemaVersion: 1, nativePhonePasskeys: true, electronVersion: "45.8.3", patchSha256: "1a456662ba5d240372c40d95c4b64f8716a70f9a8bd0cde3f482c22b3550f44e" };
const supported = { packaged: true, platform: "darwin", arch: "arm64", electronVersion: "45.8.3", configureWebAuthn: () => {}, readMarker: () => JSON.stringify(marker) };
describe("bundled native phone passkey capability", () => {
  it("accepts the pinned packaged ARM64 runtime independently of TouchID", () => {
    expect(nativePhonePasskeys(supported)).toBe(true);
  });
  it.each([
    { packaged: false }, { platform: "win32" }, { platform: "linux" }, { arch: "x64" },
    { electronVersion: "44.8.0" }, { configureWebAuthn: undefined },
    { readMarker: () => "invalid" }, { readMarker: () => "null" },
    ...[{ schemaVersion: 2 }, { nativePhonePasskeys: false }, { nativePhonePasskeys: "true" }, { electronVersion: "44.6.0" }, { patchSha256: "wrong" }].map(change => ({ readMarker: () => JSON.stringify({ ...marker, ...change }) })),
    { readMarker: () => { throw new Error("missing"); } },
  ])("fails closed for unavailable or untrusted runtime %j", change => {
    expect(nativePhonePasskeys({ ...supported, ...change })).toBe(false);
  });
});
