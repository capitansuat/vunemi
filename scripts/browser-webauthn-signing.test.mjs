import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { browserSigningEntitlements as merge } from "./browser-webauthn-signing.mjs";
const team = "ABCDEFGHIJ", id = `${team}.com.vunemi.app`, group = `${id}.webauthn`;
const allowed = { "com.apple.developer.team-identifier": team, "com.apple.application-identifier": id, "keychain-access-groups": [`${team}.*`] };
const cert = Buffer.from("Synthetic signing certificate");
const certificates = [cert.toString("base64")];
const identity = createHash("sha1").update(cert).digest("hex");
const future = "2099-01-01T00:00:00Z";
test("keeps runtime permissions, adds only the app's authorized group", () => {
  const result = merge({ "com.apple.security.cs.allow-jit": true }, allowed, [team], future, certificates, identity);
  assert.equal(result["com.apple.security.cs.allow-jit"], true);
  assert.deepEqual(result["keychain-access-groups"], [group]);
  assert.equal(result["com.apple.application-identifier"], id);
});
test("refuses wrong teams, apps, expired profiles, and unauthorized groups", () => {
  for (const [a, teams, date] of [[allowed, ["OTHERTEAM1"], future], [{ ...allowed, "com.apple.application-identifier": `${team}.*` }, [team], future], [{ ...allowed, "keychain-access-groups": ["OTHERTEAM1.*"] }, [team], future], [allowed, [team], "2000-01-01"], [allowed, [team], "bad"]]) assert.throws(() => merge({}, a, teams, date, certificates, identity));
});

test("rejects a valid profile that excludes the selected signing certificate", () => {
  for (const hash of ["a".repeat(40), "Apple Development: Synthetic", "", undefined]) assert.throws(() => merge({}, allowed, [team], future, certificates, hash));
  assert.throws(() => merge({}, allowed, [team], future, [], identity));
});
