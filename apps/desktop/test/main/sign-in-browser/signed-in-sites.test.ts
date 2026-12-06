import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SignedInSites } from "../../../src/main/sign-in-browser/signed-in-sites.js";

const file = () => join(mkdtempSync(join(tmpdir(), "vunemi-signed-in-")), "sign-in-sites.json");

describe("sites signed in through Chrome", () => {
  it("starts empty when nothing was saved", () => {
    expect([...new SignedInSites(file()).sites()]).toEqual([]);
  });

  it("adds to what was there and keeps it across starts", () => {
    const f = file();
    const a = new SignedInSites(f);
    a.add(["shop.example"]);
    a.add(["idp.example", "shop.example"]);
    expect([...new SignedInSites(f).sites()].sort()).toEqual(["idp.example", "shop.example"]);
  });

  it("forgets them all", () => {
    const f = file();
    const a = new SignedInSites(f);
    a.add(["shop.example"]);
    a.clear();
    expect([...a.sites()]).toEqual([]);
    expect([...new SignedInSites(f).sites()]).toEqual([]);
  });

  it("keeps only names, lowercased, and reads past a damaged file", () => {
    const f = file();
    writeFileSync(f, "{not json");
    const a = new SignedInSites(f);
    expect([...a.sites()]).toEqual([]);
    a.add(["Shop.Example", "", "a b"]);
    expect(JSON.parse(readFileSync(f, "utf8"))).toEqual({ sites: ["shop.example"] });
  });
});
