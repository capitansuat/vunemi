/** Native passkeys stay in the browser's session. Nothing here handles a private key or a biometric. */
import { execFileSync } from "node:child_process";
import type { ConfigureWebAuthnOptions, WebAuthnAccount } from "electron";

const BUNDLE_ID = "com.vunemi.app";
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A wildcard or a neighbouring app's group is not a place for this browser's credentials. */
export function webAuthnGroup(value: unknown): string | null {
  if (!object(value)) return null;
  const team = value["com.apple.developer.team-identifier"];
  if (typeof team !== "string" || !/^[A-Z0-9]{10}$/.test(team)) return null;
  const id = `${team}.${BUNDLE_ID}`;
  if (value["com.apple.application-identifier"] !== id) return null;
  const groups = value["keychain-access-groups"];
  const group = `${id}.webauthn`;
  return Array.isArray(groups) && groups.includes(group) ? group : null;
}

/** Read only the installed app's signed metadata, never a user-supplied profile or credential store. */
export function signedBrowserEntitlements(bundle: string): unknown {
  execFileSync("/usr/bin/codesign", ["--verify", "--strict", bundle], { timeout: 5000, stdio: ["ignore", "pipe", "pipe"] });
  const plist = execFileSync("/usr/bin/codesign", ["-d", "--entitlements", ":-", bundle], { timeout: 5000, maxBuffer: 128 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  const json = execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", "-"], { input: plist, timeout: 5000, maxBuffer: 128 * 1024, stdio: ["pipe", "pipe", "pipe"] });
  return JSON.parse(json.toString());
}

export function configureBrowserWebAuthn(deps: { platform: string; hardware?: () => boolean; entitlements: () => unknown; configure?: (options: ConfigureWebAuthnOptions) => void }): boolean {
  if (deps.platform !== "darwin" || !deps.configure) return false;
  try {
    if (deps.hardware && !deps.hardware()) return false;
    const group = webAuthnGroup(deps.entitlements());
    if (!group) return false;
    deps.configure({ touchID: { keychainAccessGroup: group } });
    return true;
  } catch {
    // A development or self-signed build normally has no authorized group. Keep ordinary browsing working.
    return false;
  }
}

export async function chooseWebAuthnAccount(deps: {
  url: string; relyingPartyId: string; accounts: readonly WebAuthnAccount[];
  current: () => boolean; signal: AbortSignal;
  choose: (accounts: readonly WebAuthnAccount[], relyingParty: string, signal: AbortSignal) => Promise<number>;
}): Promise<string | undefined> {
  try {
    const url = new URL(deps.url);
    const rp = deps.relyingPartyId.toLowerCase();
    // Chromium validates the full RP/public-suffix rules too. Refuse obvious mismatches before showing names.
    if (url.protocol !== "https:" || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(rp) || !(url.hostname === rp || url.hostname.endsWith(`.${rp}`))) return;
    if (deps.signal.aborted || !deps.current() || deps.accounts.length === 0 || deps.accounts.length > 20) return;
    const accounts = deps.accounts.map(a => ({ ...a }));
    const index = await deps.choose(accounts, rp, deps.signal);
    if (deps.signal.aborted || !deps.current() || !Number.isSafeInteger(index) || index < 0) return;
    return accounts[index]?.credentialId;
  } catch {
    return;
  }
}
