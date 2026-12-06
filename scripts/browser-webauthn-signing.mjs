/** Opt-in packaging: merge only a provisioning profile's authorized app/group into the desktop's existing entitlements. */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function browserSigningEntitlements(base, allowed, teams, expires, certificates, identity, now = Date.now()) {
  if (typeof identity !== "string" || !/^[a-f0-9]{40}$/i.test(identity) || !Array.isArray(certificates) || !certificates.some(c => typeof c === "string" && createHash("sha1").update(Buffer.from(c, "base64")).digest("hex") === identity.toLowerCase())) throw Error("The selected signing certificate is not authorized by the provisioning profile; supply its SHA-1 identity hash.");
  const team = allowed?.["com.apple.developer.team-identifier"];
  const id = `${team}.com.vunemi.app`;
  const group = `${id}.webauthn`;
  if (typeof team !== "string" || !/^[A-Z0-9]{10}$/.test(team) || !Array.isArray(teams) || !teams.includes(team)) throw Error("The profile has no matching Apple team.");
  if (allowed["com.apple.application-identifier"] !== id) throw Error("The profile must authorize com.vunemi.app explicitly.");
  if (!Number.isFinite(Date.parse(expires)) || Date.parse(expires) <= now) throw Error("The provisioning profile has expired or has no expiry.");
  const groups = allowed["keychain-access-groups"];
  if (!Array.isArray(groups) || !groups.some(g => g === group || g === `${team}.*`)) throw Error("The profile does not authorize the browser's Keychain group.");
  return { ...base, "com.apple.application-identifier": id, "com.apple.developer.team-identifier": team, "keychain-access-groups": [...new Set([...(Array.isArray(base["keychain-access-groups"]) ? base["keychain-access-groups"] : []), group])] };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [basePath, profilePath, outputPath, identity] = process.argv.slice(2);
  if (!outputPath || process.platform !== "darwin") throw Error("Usage on macOS: browser-webauthn-signing.mjs base.plist profile.provisionprofile output.plist signing-identity-sha1");
  const run = (exe, args, input) => execFileSync(exe, args, { input, timeout: 5000, maxBuffer: 1024 * 1024, stdio: ["pipe", "pipe", "pipe"] });
  const profile = run("/usr/bin/security", ["cms", "-D", "-i", profilePath]);
  const extract = (key, format) => run("/usr/bin/plutil", ["-extract", key, format, "-o", "-", "-"], profile).toString().trim();
  const certificates = [];
  for (let i = 0; i < 100; i++) {
    try { certificates.push(extract(`DeveloperCertificates.${i}`, "raw")); } catch { break; }
  }
  const base = JSON.parse(run("/usr/bin/plutil", ["-convert", "json", "-o", "-", basePath]).toString());
  const entitlements = browserSigningEntitlements(base, JSON.parse(extract("Entitlements", "json")), JSON.parse(extract("TeamIdentifier", "json")), extract("ExpirationDate", "raw"), certificates, identity);
  const plist = run("/usr/bin/plutil", ["-convert", "xml1", "-o", "-", "-"], JSON.stringify(entitlements));
  writeFileSync(outputPath, plist, { mode: 0o600 });
}
