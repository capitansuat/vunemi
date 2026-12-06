import { beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { setLocale, t } from "@vunemi/i18n";
import { PasskeyBar, SignInAfterBar, SignInButton, SignInEndedBar, SignInRefusedBar, SignInWaitingBar } from "../../src/renderer/src/components/SignInBars.js";
import type { EmbeddedTab } from "../../src/shared/ipc.js";

/** The element tree, with small function components drawn in place. */
function nodes(node: any): any[] {
  if (!node || typeof node !== "object") return [];
  if (typeof node.type === "function") return nodes(node.type(node.props));
  return [node, ...[node.props?.children].flat(Infinity).flatMap(nodes)];
}
/** A sentence as the HTML writes it. */
const html = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const buttons = (node: any) => nodes(node).filter((n) => n.type === "button");
const text = (node: any) => renderToStaticMarkup(node);

const tab = (extra: Partial<EmbeddedTab> = {}): EmbeddedTab => ({
  id: "t1", url: "https://shop.example/login", title: "Shop", loading: false, canGoBack: false, canGoForward: false,
  agent: false, blocked: null, passkey: false, signInRefused: false, signInEnded: false, ...extra,
});

beforeEach(() => {
  setLocale("en");
  vi.stubGlobal("window", {
    vunemi: {
      embeddedSignIn: vi.fn(async () => {}),
      embeddedSignInDone: vi.fn(async () => {}),
      embeddedSignInCancel: vi.fn(async () => {}),
      embeddedOpenOutside: vi.fn(async () => {}),
      embeddedDismissPasskey: vi.fn(async () => {}),
    },
  });
});

it("no sign-in button without a browser", () => {
  expect(SignInButton({ tab: tab(), browser: null })).toBeNull();
  const bar = PasskeyBar({ id: "t1", browser: null });
  expect(text(bar)).not.toContain("Sign in with");
  expect(text(bar)).toContain(t("pane.openOutside"));
});

it("the passkey bar offers Sign in with Edge first when Edge was found", () => {
  const first = buttons(PasskeyBar({ id: "t1", browser: "Edge" }))[0];
  expect(text(first)).toContain("Sign in with Edge");
  first.props.onClick();
  expect(window.vunemi.embeddedSignIn).toHaveBeenCalledWith("t1");
});

it("the toolbar button is only there for web pages", () => {
  expect(SignInButton({ tab: tab({ url: "about:blank" }), browser: "Edge" })).toBeNull();
  const button = SignInButton({ tab: tab(), browser: "Edge" }) as any;
  expect(button.props.title).toBe(t("pane.signInWithHint", { browser: "Edge" }));
  // A key alone says nothing: the button says what it does.
  expect(text(button)).toMatch(/>Sign in with Edge</);
  button.props.onClick();
  expect(window.vunemi.embeddedSignIn).toHaveBeenCalledWith("t1");
});

it("the waiting bar shows Done and Cancel and calls the preload", () => {
  const onCancel = vi.fn();
  const bar = SignInWaitingBar({ browser: "Chrome", onCancel });
  expect(text(bar)).toContain(html(t("pane.signInWaiting", { browser: "Chrome" })));
  const [done, cancel] = buttons(bar);
  expect(text(done)).toContain(t("pane.signInDone"));
  expect(text(cancel)).toContain(t("pane.signInCancel"));
  done.props.onClick();
  cancel.props.onClick();
  expect(window.vunemi.embeddedSignInDone).toHaveBeenCalled();
  expect(window.vunemi.embeddedSignInCancel).toHaveBeenCalled();
  // Cancel carried nothing on purpose: no "still not signed in?" note afterwards.
  expect(onCancel).toHaveBeenCalled();
});

it("the refused bar appears for a refused tab", () => {
  const bar = SignInRefusedBar({ id: "t1", browser: "Edge" });
  expect(text(bar)).toContain(html(t("pane.signInRefused", { browser: "Edge" })));
  expect(text(buttons(bar)[0])).toContain("Sign in with Edge");
});

it("says a Google sign-in from Chrome has ended and offers signing in again", () => {
  const bar = SignInEndedBar({ id: "t1", browser: "Chrome" });
  expect(text(bar)).toContain(html(t("pane.signInEnded", { browser: "Chrome" })));
  expect(text(buttons(bar)[0])).toContain("Sign in with Chrome");
  buttons(bar)[0].props.onClick();
  expect(window.vunemi.embeddedSignIn).toHaveBeenCalledWith("t1");
});

it("after signing in, says what to think if the page still isn't signed in", () => {
  const dismiss = vi.fn();
  const bar = SignInAfterBar({ onDismiss: dismiss });
  expect(text(bar)).toContain(html(t("pane.signInNotCarried")));
  buttons(bar)[0].props.onClick();
  expect(dismiss).toHaveBeenCalled();
});

it("keeps a configured native passkey request inside Vunemi", () => {
  const bar = PasskeyBar({ id: "t1", browser: "Chrome", native: true });
  expect(text(bar)).toContain(html(t("pane.passkeyNative")));
  expect(text(bar)).not.toContain(t("pane.openOutside"));
  expect(text(bar)).not.toContain("Sign in with Chrome");
  expect(buttons(bar)).toHaveLength(1);
  expect(text(bar)).toContain("iCloud");
});
