import { beforeEach, expect, it, vi } from "vitest";
import { SignInButton } from "../../src/renderer/src/components/SignInBars.js";
import type { EmbeddedTab } from "../../src/shared/ipc.js";
const state = vi.hoisted(() => ({ nativePhonePasskeys: false }));
vi.mock("../../src/renderer/src/store.js", () => ({ useStore: { getState: () => ({ embedded: state }) } }));
const tab = { id: "1", url: "https://accounts.google.com/v3/signin/identifier", signInRefused: false } as EmbeddedTab;
beforeEach(() => { state.nativePhonePasskeys = false; });
it("does not advertise an external bridge during ordinary native login", () => {
  state.nativePhonePasskeys = true;
  expect(SignInButton({ tab, browser: "Chrome" })).toBeNull();
});
it("retains the external option for an explicitly refused page", () => {
  state.nativePhonePasskeys = true;
  expect(SignInButton({ tab: { ...tab, signInRefused: true }, browser: "Chrome" })).not.toBeNull();
});
it("retains existing toolbar fallback for stock runtimes", () => {
  expect(SignInButton({ tab, browser: "Chrome" })).not.toBeNull();
});
