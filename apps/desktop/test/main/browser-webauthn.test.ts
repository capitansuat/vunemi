import { describe, expect, it, vi } from "vitest";
import { configureBrowserWebAuthn, chooseWebAuthnAccount, webAuthnGroup } from "../../src/main/browser-webauthn.js";
const appId = "ABCDEFGHIJ.com.vunemi.app";
const group = `${appId}.webauthn`;
const signed = { "com.apple.application-identifier": appId, "com.apple.developer.team-identifier": "ABCDEFGHIJ", "keychain-access-groups": [group] };

describe("the browser's own Keychain group", () => {
  it("uses only an explicit group of the signed app", () => {
    expect(webAuthnGroup(signed)).toBe(group);
    for (const value of [null, {}, { ...signed, "keychain-access-groups": ["ABCDEFGHIJ.*"] }, { ...signed, "keychain-access-groups": ["ABCDEFGHIJ.com.other.app.webauthn"] }, { ...signed, "com.apple.developer.team-identifier": "OTHERTEAM1" }, { ...signed, "com.apple.application-identifier": "ABCDEFGHIJ.com.other.app" }]) expect(webAuthnGroup(value)).toBeNull();
  });
  it("does not enable the authenticator where signing or the runtime is missing", () => {
    const configure = vi.fn();
    expect(configureBrowserWebAuthn({ platform: "linux", entitlements: () => signed, configure })).toBe(false);
    expect(configureBrowserWebAuthn({ platform: "darwin", entitlements: () => ({}) , configure })).toBe(false);
    expect(configureBrowserWebAuthn({ platform: "darwin", hardware: () => false, entitlements: () => signed, configure })).toBe(false);
    expect(configure).not.toHaveBeenCalled();
    expect(configureBrowserWebAuthn({ platform: "darwin", entitlements: () => signed, configure })).toBe(true);
    expect(configure).toHaveBeenCalledWith({ touchID: { keychainAccessGroup: group } });
    expect(configureBrowserWebAuthn({ platform: "darwin", entitlements: () => { throw Error(); }, configure })).toBe(false);
    expect(configureBrowserWebAuthn({ platform: "darwin", entitlements: () => signed, configure: () => { throw Error(); } })).toBe(false);
  });
});

describe("choosing a passkey account inside the browser", () => {
  const accounts = [{ credentialId: "one", name: "alex@shop.example" }, { credentialId: "two", displayName: "Other account" }];
  const run = (overrides: object = {}) => {
    const choose = vi.fn(async () => 1);
    const args = { url: "https://login.shop.example/signin", relyingPartyId: "shop.example", accounts, current: () => true, choose, signal: new AbortController().signal, ...overrides };
    return { choose, result: chooseWebAuthnAccount(args) };
  };
  it("asks a human even for one account and returns only an offered id", async () => {
    expect(await run().result).toBe("two");
    const x = run({ accounts: [accounts[0]], choose: async () => 0 });
    expect(await x.result).toBe("one");
    expect(await run({ choose: async () => 99 }).result).toBeUndefined();
    expect(await run({ choose: async () => -1 }).result).toBeUndefined();
  });
  it("rejects an unrelated relying party, unsafe origin, or hidden/stale tab before asking", async () => {
    for (const overrides of [{ url: "http://login.shop.example" }, { url: "https://shop.example.attacker.example" }, { relyingPartyId: "example" }, { relyingPartyId: "" }, { current: () => false }, { accounts: [] }]) {
      const x = run(overrides); expect(await x.result).toBeUndefined(); expect(x.choose).not.toHaveBeenCalled();
    }
  });
  it("rejects cancellation, dialog errors, and navigation during the dialog", async () => {
    const abort = new AbortController();
    expect(await run({ signal: abort.signal, choose: async () => { abort.abort(); return 0; } }).result).toBeUndefined();
    expect(await run({ choose: async () => { throw Error(); } }).result).toBeUndefined();
    let current = true;
    expect(await run({ current: () => current, choose: async () => { current = false; return 0; } }).result).toBeUndefined();
  });
  it("never forwards the account list by reference", async () => {
    const mutable = accounts.map(a => ({ ...a }));
    expect(await run({ accounts: mutable, choose: async () => { mutable[0]!.credentialId = "injected"; return 0; } }).result).toBe("one");
  });
});
