import { describe, expect, it } from "vitest";
import { type ChromeCookie, toElectronCookie } from "../../../src/main/sign-in-browser/cookies.js";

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
