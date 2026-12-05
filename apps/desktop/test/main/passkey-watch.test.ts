import { describe, expect, it } from "vitest";
import { watchPasskeys } from "../../src/shared/passkey-watch.js";

/** A page's navigator.credentials that records the calls it gets. */
const page = () => {
  const calls: string[] = [];
  const credentials = {
    get: async (o?: object) => (calls.push(`get ${JSON.stringify(o)}`), "got"),
    create: async (o?: object) => (calls.push(`create ${JSON.stringify(o)}`), "made"),
  };
  return { calls, scope: { navigator: { credentials } } };
};

describe("a page asking for a passkey", () => {
  it("is reported when it asks to sign in or to make one, and still gets its answer", async () => {
    const { calls, scope } = page();
    let told = 0;
    watchPasskeys(() => told++, scope);
    expect(await scope.navigator.credentials.get({ publicKey: { challenge: 1 } })).toBe("got");
    expect(await scope.navigator.credentials.create({ publicKey: { challenge: 2 } })).toBe("made");
    expect(told).toBe(2);
    expect(calls).toEqual(['get {"publicKey":{"challenge":1}}', 'create {"publicKey":{"challenge":2}}']);
  });

  it("is not reported for a quiet autofill offer or a saved password", async () => {
    const { scope } = page();
    let told = 0;
    watchPasskeys(() => told++, scope);
    await scope.navigator.credentials.get({ publicKey: { challenge: 1 }, mediation: "conditional" });
    await scope.navigator.credentials.get({ password: true });
    await scope.navigator.credentials.get();
    expect(told).toBe(0);
  });

  it("leaves a page with no credentials alone", () => {
    expect(() => watchPasskeys(() => {}, { navigator: {} })).not.toThrow();
    expect(() => watchPasskeys(() => {}, {})).not.toThrow();
  });
});
