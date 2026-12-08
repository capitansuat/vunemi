import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: {}, session: {}, WebContentsView: class {} }));
const { EmbeddedBrowser, debuggerSession, googlePasskeyChallenge, googleRefusedSignIn, googleSignInEnded, newTabLoad, signInStartUrl } = await import("../../src/main/embedded-browser.js");

describe("a page opened into a new tab", () => {
  it("keeps a posted form's body and the page it came from", () => {
    const data = [{ type: "rawData" as const, bytes: Buffer.from("t=1&u=abc") }];
    expect(newTabLoad({ postBody: { contentType: "application/x-www-form-urlencoded", data }, referrer: "https://www.google.com/travel/flights/booking" }))
      .toEqual({ postData: data, extraHeaders: "Content-Type: application/x-www-form-urlencoded\n", httpReferrer: "https://www.google.com/travel/flights/booking" });
    expect(newTabLoad({ postBody: { contentType: "multipart/form-data", boundary: "XyZ", data } }).extraHeaders)
      .toBe("Content-Type: multipart/form-data; boundary=XyZ\n");
  });

  it("loads a plain link as it is", () => {
    expect(newTabLoad({})).toEqual({});
  });
});

describe("a tab's session over its debugger", () => {
  /** A debugger that records what it was sent and lets the test raise its events. */
  const channel = () => {
    const sent: [string, unknown, string | undefined][] = [];
    let raise: (e: unknown, method: string, params: unknown, sessionId?: string) => void = () => {};
    const s = debuggerSession({
      sendCommand: async (method, params, sessionId) => {
        sent.push([method, params, sessionId]);
        return { from: sessionId ?? "page" };
      },
      on: (_event, listener) => void (raise = listener),
    });
    return { s, sent, raise: (method: string, params: unknown, sessionId?: string) => raise({}, method, params, sessionId) };
  };

  it("sends the page's commands with no session id and a frame's with its own", async () => {
    const { s, sent } = channel();
    expect(await s.send("Page.enable")).toEqual({ from: "page" });
    const frame = s.child!("F1");
    expect(await frame.send("Accessibility.getFullAXTree", { depth: 2 })).toEqual({ from: "F1" });
    await frame.child!("F2").send("Page.getFrameTree");
    expect(sent).toEqual([
      ["Page.enable", {}, undefined],
      ["Accessibility.getFullAXTree", { depth: 2 }, "F1"],
      ["Page.getFrameTree", {}, "F2"],
    ]);
  });

  it("hands an event only to the session it came from, until that one stops listening", () => {
    const { s, raise } = channel();
    const got: string[] = [];
    s.on("Target.attachedToTarget", () => got.push("page"));
    const off = s.child!("F1").on("Target.attachedToTarget", () => got.push("F1"));
    raise("Target.attachedToTarget", {});
    raise("Target.attachedToTarget", {}, "F1");
    raise("Target.attachedToTarget", {}, "F9");
    raise("Page.frameNavigated", {}, "F1");
    expect(got).toEqual(["page", "F1"]);
    off();
    raise("Target.attachedToTarget", {}, "F1");
    expect(got).toEqual(["page", "F1"]);
  });
});

describe("Google refusing sign-in in the pane", () => {
  it("is Google's rejected page and nothing else", () => {
    expect(googleRefusedSignIn("https://accounts.google.com/v3/signin/rejected?x=1")).toBe(true);
    expect(googleRefusedSignIn("https://accounts.google.com/signin/v2/rejected")).toBe(true);
    expect(googleRefusedSignIn("https://accounts.google.com/v3/signin/identifier")).toBe(false);
    expect(googleRefusedSignIn("https://example.com/signin/rejected")).toBe(false);
    expect(googleRefusedSignIn("not a url")).toBe(false);
  });
});

describe("where sign-in in Chrome starts", () => {
  it("is the page itself, or for Google's refusal page the page the sign-in was going to", () => {
    expect(signInStartUrl("https://shop.example/login")).toBe("https://shop.example/login");
    expect(signInStartUrl("https://accounts.google.com/v3/signin/rejected?continue=https%3A%2F%2Fmail.google.com%2Fmail%2F&idnf=x")).toBe("https://mail.google.com/mail/");
    expect(signInStartUrl("https://accounts.google.com/v3/signin/rejected?continue=javascript%3Aalert(1)")).toBe("https://accounts.google.com/");
    expect(signInStartUrl("https://accounts.google.com/v3/signin/rejected")).toBe("https://accounts.google.com/");
  });

  it("is the page a Google sign-in page was going to", () => {
    expect(signInStartUrl("https://accounts.google.com/v3/signin/accountchooser?continue=https%3A%2F%2Fmail.google.com%2Fmail%2Fu%2F0%2F&service=mail")).toBe("https://mail.google.com/mail/u/0/");
    expect(signInStartUrl("https://accounts.google.com/v3/signin/identifier?continue=http%3A%2F%2Fevil.example%2F")).toBe("https://accounts.google.com/");
  });

  it("is the site that started a \"Sign in with Google\", not Google's step, whose token works only here", () => {
    const consent = "https://accounts.google.com/signin/oauth/v3/consent?authuser=0&part=invented-flow-token&flowName=GeneralOAuthFlow&client_id=1.apps.example";
    // The pop-up's own earlier pages first (newest first), then the page that opened it.
    expect(signInStartUrl(consent, ["https://accounts.google.com/v3/signin/identifier?x=1", "https://shop.example/login"])).toBe("https://shop.example/login");
    expect(signInStartUrl(consent, ["about:blank", "https://shop.example/account"])).toBe("https://shop.example/account");
    expect(signInStartUrl(consent, [])).toBe("https://accounts.google.com/");
  });

  it("keeps a page that isn't Google's sign-in, whatever came before", () => {
    expect(signInStartUrl("https://passkeys.example/login", ["https://other.example/"])).toBe("https://passkeys.example/login");
  });
});

describe("a Google sign-in carried from Chrome that has ended", () => {
  const carried = new Set(["google.com"]);
  it("is Google asking to sign in again once a session came from Chrome", () => {
    expect(googleSignInEnded("https://accounts.google.com/v3/signin/accountchooser?continue=https%3A%2F%2Fmail.google.com%2F", carried)).toBe(true);
    expect(googleSignInEnded("https://accounts.google.com/v3/signin/identifier?flowName=GlifWebSignIn", carried)).toBe(true);
    expect(googleSignInEnded("https://accounts.google.com/ServiceLogin?service=mail", carried)).toBe(true);
  });

  it("is not a first sign-in, the refusal, or another page", () => {
    expect(googleSignInEnded("https://accounts.google.com/v3/signin/accountchooser", new Set())).toBe(false);
    expect(googleSignInEnded("https://accounts.google.com/v3/signin/accountchooser", new Set(["shop.example"]))).toBe(false);
    expect(googleSignInEnded("https://accounts.google.com/v3/signin/rejected", carried)).toBe(false);
    expect(googleSignInEnded("https://mail.google.com/mail/u/0/", carried)).toBe(false);
    expect(googleSignInEnded("https://accounts.google.com.evil.example/v3/signin/identifier", carried)).toBe(false);
    expect(googleSignInEnded("not a url", carried)).toBe(false);
  });

  it("is not another site's \"Sign in with Google\", which shows the account chooser while signed in too", () => {
    expect(googleSignInEnded("https://accounts.google.com/v3/signin/accountchooser?continue=https%3A%2F%2Faccounts.google.com%2Fsignin%2Foauth%2Flegacy%2Fconsent%3Fx%3D1&flowName=GeneralOAuthFlow", carried)).toBe(false);
    expect(googleSignInEnded("https://accounts.google.com/signin/oauth/v3/consent?authuser=0&part=invented", carried)).toBe(false);
  });
});


describe("Google waiting on a passkey", () => {
  it("recognizes the explicit passkey challenge, even without a preload report", () => {
    expect(googlePasskeyChallenge("https://accounts.google.com/v3/signin/challenge/pk?flowName=GlifWebSignIn")).toBe(true);
    for (const url of ["http://accounts.google.com/v3/signin/challenge/pk", "https://accounts.google.com.attacker.example/v3/signin/challenge/pk", "https://accounts.google.com/v3/signin/challenge/pwd", "https://accounts.google.com/v3/signin/challenge/pk-extra", "not a url"]) expect(googlePasskeyChallenge(url)).toBe(false);
  });
  it("shows the passkey note and clears it when the user chooses password instead", () => {
    const b = new EmbeddedBrowser() as any;
    const tab = { passkey: false, signInRefused: false, signInEnded: false };
    b.markSignIn(tab, "https://accounts.google.com/v3/signin/challenge/pk");
    expect(tab.passkey).toBe(true);
    expect(tab.signInRefused).toBe(false);
    b.markSignIn(tab, "https://accounts.google.com/v3/signin/challenge/pwd");
    expect(tab.passkey).toBe(false);
  });
});


describe("native phone authentication notices", () => {
  function fixture() {
    const browser = new EmbeddedBrowser();
    const tab = { id: "7", passkey: true, view: { webContents: {
      isDestroyed: () => false, getURL: () => "https://accounts.google.com/v3/signin/challenge/pk",
      getTitle: () => "Sign in", isLoading: () => false,
      navigationHistory: { canGoBack: () => false, canGoForward: () => false },
    } } };
    (browser as any).tabs.push(tab);
    return { browser, tab };
  }
  it("suppresses fallback notices with native phone support without claiming TouchID", () => {
    const { browser } = fixture();
    browser.setNativePhonePasskeys(true);
    expect(browser.state.nativePhonePasskeys).toBe(true);
    expect(browser.state.nativePasskeys).toBe(false);
    expect(browser.state.tabs[0]!.passkey).toBe(false);
    browser.setNativePhonePasskeys(false);
    expect(browser.state.tabs[0]!.passkey).toBe(true);
  });
  it("retains fallback notices without a verified native phone runtime", () => {
    const { browser } = fixture();
    expect(browser.state.tabs[0]!.passkey).toBe(true);
  });
});
