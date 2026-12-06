import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));

describe("the packaged app's Electron fuses", () => {
  it("encrypts the browser's cookies on disk with the system's key store", () => {
    // Sign-ins carried from Chrome (and any made in the pane) live in these cookies;
    // Chrome keeps them encrypted, so Vunemi must not keep them as plain text.
    expect(pkg.build.electronFuses.enableCookieEncryption).toBe(true);
  });

  it("keeps the fuses that close the app to outside code", () => {
    expect(pkg.build.electronFuses).toMatchObject({
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
    });
  });
});
