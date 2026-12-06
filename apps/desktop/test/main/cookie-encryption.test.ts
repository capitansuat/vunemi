import { describe, expect, it, vi } from "vitest";
import { cookieToDetails, reencryptCookies } from "../../src/main/cookie-encryption.js";

const base = { name: "sid", value: "invented", path: "/a", secure: true, httpOnly: true, session: false, expirationDate: 1900000000, sameSite: "lax" as const };

describe("a cookie written again as it was", () => {
  it("keeps a domain cookie's domain", () => {
    expect(cookieToDetails({ ...base, domain: ".shop.example", hostOnly: false })).toEqual({
      url: "https://shop.example/a", name: "sid", value: "invented", domain: ".shop.example", path: "/a",
      secure: true, httpOnly: true, sameSite: "lax", expirationDate: 1900000000,
    });
  });

  it("keeps a host-only cookie host-only, over http when it isn't secure", () => {
    const details = cookieToDetails({ ...base, domain: "www.shop.example", hostOnly: true, secure: false });
    expect(details).not.toHaveProperty("domain");
    expect(details.url).toBe("http://www.shop.example/a");
  });

  it("keeps a session cookie a session cookie", () => {
    expect(cookieToDetails({ ...base, domain: ".shop.example", hostOnly: false, session: true, expirationDate: undefined })).not.toHaveProperty("expirationDate");
  });
});

describe("encrypting the cookies already on disk", () => {
  it("writes every cookie again, then saves, and counts what Electron refused", async () => {
    const cookies = [
      { ...base, domain: ".shop.example", hostOnly: false },
      { ...base, name: "odd", domain: ".bad.example", hostOnly: false },
    ];
    const order: string[] = [];
    const jar = {
      get: vi.fn(async () => cookies),
      set: vi.fn(async (d: { name: string }) => {
        order.push(`set ${d.name}`);
        if (d.name === "odd") throw new Error("refused");
      }),
      flushStore: vi.fn(async () => void order.push("flush")),
    };
    await expect(reencryptCookies(jar as never)).resolves.toEqual({ rewritten: 1, failed: 1 });
    expect(jar.get).toHaveBeenCalledWith({});
    expect(order).toEqual(["set sid", "set odd", "flush"]);
  });
});
