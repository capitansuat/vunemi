import { describe, expect, it } from "vitest";
import { type ChromeCookie, cookiesFor, toElectronCookie, visitedHost } from "../../../src/main/sign-in-browser/cookies.js";

const cookie = (domain: string, extra: Partial<ChromeCookie> = {}): ChromeCookie => ({
  name: "sid",
  value: "invented-value",
  domain,
  path: "/",
  expires: 1900000000,
  httpOnly: true,
  secure: true,
  session: false,
  sameSite: "Lax",
  ...extra,
});

describe("which cookies a sign-in carries", () => {
  it("keeps the site's and its sign-in provider's cookies, not others", () => {
    const all = [".shop.example", "www.shop.example", ".idp.example", "accounts.idp.example", ".other.example"].map((d) => cookie(d));
    const { keep, partitioned } = cookiesFor(all, ["www.shop.example", "accounts.idp.example"]);
    expect(keep.map((c) => c.domain)).toEqual([".shop.example", "www.shop.example", ".idp.example", "accounts.idp.example"]);
    expect(partitioned).toBe(0);
  });

  it("keeps a subdomain's cookie of a visited host", () => {
    expect(cookiesFor([cookie("mail.idp.example")], ["idp.example"]).keep).toHaveLength(1);
  });

  it("skips and counts partitioned cookies", () => {
    expect(cookiesFor([cookie(".shop.example", { partitionKey: { topLevelSite: "https://x.example" } })], ["shop.example"])).toEqual({ keep: [], partitioned: 1 });
  });
});

describe("a cookie in Electron's form", () => {
  it("maps a domain cookie", () => {
    expect(toElectronCookie(cookie(".shop.example", { path: "/a" }))).toEqual({
      url: "https://shop.example/a",
      name: "sid",
      value: "invented-value",
      domain: ".shop.example",
      path: "/a",
      secure: true,
      httpOnly: true,
      sameSite: "lax",
      expirationDate: 1900000000,
    });
  });

  it("maps a host-only __Host- cookie without a domain", () => {
    const mapped = toElectronCookie(cookie("www.shop.example", { name: "__Host-sid" }));
    expect(mapped).not.toHaveProperty("domain");
    expect(mapped.url).toBe("https://www.shop.example/");
  });

  it("maps a session cookie without an expiry", () => {
    expect(toElectronCookie(cookie(".shop.example", { session: true, expires: -1 }))).not.toHaveProperty("expirationDate");
  });

  it("maps a missing SameSite to unspecified and None to no_restriction", () => {
    expect(toElectronCookie(cookie(".shop.example", { sameSite: undefined })).sameSite).toBe("unspecified");
    expect(toElectronCookie(cookie(".shop.example", { sameSite: "None" })).sameSite).toBe("no_restriction");
    expect(toElectronCookie(cookie(".shop.example", { sameSite: "Strict" })).sameSite).toBe("strict");
  });
});

describe("a visited page's host", () => {
  it("is the lower-case hostname of a web page and nothing else", () => {
    expect(visitedHost("https://Accounts.IDP.example/x")).toBe("accounts.idp.example");
    expect(visitedHost("chrome://newtab")).toBeNull();
    expect(visitedHost("not a url")).toBeNull();
  });
});
