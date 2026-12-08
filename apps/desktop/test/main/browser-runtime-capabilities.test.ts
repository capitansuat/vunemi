import { describe, expect, it } from "vitest";
import { nativePhonePasskeys } from "../../src/main/browser-runtime-capabilities.js";
const marker = { schemaVersion: 1, nativePhonePasskeys: true, electronVersion: "44.7.0", patchSha256: "b935dc2cd06f9379d9eb213990c30d73550e91bd243ed1bd604342f0f31517b0" };
const supported = { packaged: true, platform: "darwin", arch: "arm64", electronVersion: "44.7.0", configureWebAuthn: () => {}, readMarker: () => JSON.stringify(marker) };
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
