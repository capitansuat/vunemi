import { expect, it } from "vitest";
import { needsCookieMigration } from "../../src/main/cookie-encryption.js";

const absent = () => { throw Object.assign(new Error(), { code: "ENOENT" }); };
it("skips the legacy cookie read only for an empty profile", () => {
  expect(needsCookieMigration("/profile", absent)).toBe(false);
});
it.each(["Cookies", "Partitions", "Network", "Default"])("retains migration for %s", name => {
  expect(needsCookieMigration("/profile", p => p === "/profile/" + name ? {} : absent())).toBe(true);
});
it("retains migration when storage cannot be inspected", () => {
  expect(needsCookieMigration("/profile", () => { throw new Error("EACCES"); })).toBe(true);
});
