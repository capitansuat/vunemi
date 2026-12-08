import type { ReactElement } from "react";
import { KeyRound, ShieldAlert, X } from "lucide-react";
import { t } from "@vunemi/i18n";
import { useStore } from "../store.js";
import type { EmbeddedTab } from "../../../shared/ipc.js";

/*
 * Signing in where the pane can't (passkeys, Google): in a real Chrome-family browser
 * with Vunemi's own profile, after which the session comes back into the pane.
 * The notes sit above the page, since the page is a native view the HTML can't cover.
 */

const bar = "flex shrink-0 items-start gap-2 border-b border-line bg-surface-2 px-3 py-2 text-[12px] text-fg";
const mainBtn = "shrink-0 rounded-md bg-ember px-2.5 py-0.5 text-[12px] font-medium text-white hover:opacity-90";
const plainBtn = "shrink-0 rounded-md border border-line-strong bg-surface px-2.5 py-0.5 text-[12px] font-medium hover:bg-bg";
const closeBtn = "shrink-0 rounded-md p-0.5 text-muted hover:bg-bg hover:text-fg";

function SignInWith({ id, browser }: { id: string; browser: string }) {
  return (
    <button type="button" title={t("pane.signInWithHint", { browser })} onClick={() => void window.vunemi.embeddedSignIn(id)} className={mainBtn}>
      {t("pane.signInWith", { browser })}
    </button>
  );
}

function OpenOutside({ id }: { id: string }) {
  return (
    <button type="button" onClick={() => void window.vunemi.embeddedOpenOutside(id)} className={plainBtn}>
      {t("pane.openOutside")}
    </button>
  );
}

/**
 * The page asked for a passkey: native instructions only when the signed runtime was configured.
 */
export function PasskeyBar({ id, browser, native = false }: { id: string; browser: string | null; native?: boolean }): ReactElement {
  return (
    <div className={bar} role="status">
      <KeyRound size={14} className="mt-px shrink-0 text-muted" />
      <span className="min-w-0 flex-1">{t(native ? "pane.passkeyNative" : "pane.passkey")}</span>
      {!native && browser && <SignInWith id={id} browser={browser} />}
      {!native && <OpenOutside id={id} />}
      <button type="button" aria-label={t("common.close")} title={t("common.close")} onClick={() => void window.vunemi.embeddedDismissPasskey(id)} className={closeBtn}>
        <X size={13} />
      </button>
    </div>
  );
}

/** Google refused to sign in in the pane. */
export function SignInRefusedBar({ id, browser }: { id: string; browser: string | null }): ReactElement {
  return (
    <div className={bar} role="status">
      <ShieldAlert size={14} className="mt-px shrink-0 text-muted" />
      <span className="min-w-0 flex-1">{t("pane.signInRefused", { browser: browser ?? "Chrome" })}</span>
      {browser && <SignInWith id={id} browser={browser} />}
      <OpenOutside id={id} />
    </div>
  );
}

/**
 * A Google sign-in that came from the browser has ended: the browser binds Google's session
 * to this device and renews it itself, so a copy here lasts a few hours. Signing in again
 * with the browser (most often already signed in: just Done) brings a fresh one.
 */
export function SignInEndedBar({ id, browser }: { id: string; browser: string }): ReactElement {
  return (
    <div className={bar} role="status">
      <KeyRound size={14} className="mt-px shrink-0 text-muted" />
      <span className="min-w-0 flex-1">{t("pane.signInEnded", { browser })}</span>
      <SignInWith id={id} browser={browser} />
    </div>
  );
}

/** The sign-in is under way in the browser's window. */
export function SignInWaitingBar({ browser, onCancel }: { browser: string; onCancel: () => void }): ReactElement {
  return (
    <div className={bar} role="status">
      <KeyRound size={14} className="mt-px shrink-0 text-ember" />
      <span className="min-w-0 flex-1">{t("pane.signInWaiting", { browser })}</span>
      <button
        type="button"
        onClick={() => void window.vunemi.embeddedSignInDone()}
        className={mainBtn}
      >
        {t("pane.signInDone")}
      </button>
      <button
        type="button"
        onClick={() => {
          onCancel();
          void window.vunemi.embeddedSignInCancel();
        }}
        className={plainBtn}
      >
        {t("pane.signInCancel")}
      </button>
    </div>
  );
}

/** Once, after a sign-in: what it means if the page still isn't signed in. */
export function SignInAfterBar({ onDismiss }: { onDismiss: () => void }): ReactElement {
  return (
    <div className={bar} role="status">
      <KeyRound size={14} className="mt-px shrink-0 text-muted" />
      <span className="min-w-0 flex-1">{t("pane.signInNotCarried")}</span>
      <button type="button" aria-label={t("common.close")} title={t("common.close")} onClick={onDismiss} className={closeBtn}>
        <X size={13} />
      </button>
    </div>
  );
}

/** The toolbar's key: sign in to any web page through the browser, for when a site fails its own way. */
export function SignInButton({ tab, browser }: { tab: EmbeddedTab | null; browser: string | null }): ReactElement | null {
  // BrowserPane already subscribes to embedded state and rerenders this toolbar.
  // Read its current capability without adding props to the UI owner's component.
  if (useStore.getState().embedded.nativePhonePasskeys && !tab?.signInRefused) return null;
  if (!tab || !browser || !/^https?:\/\//i.test(tab.url)) return null;
  const hint = t("pane.signInWithHint", { browser });
  return (
    <button
      type="button"
      title={hint}
      onClick={() => void window.vunemi.embeddedSignIn(tab.id)}
      className="flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-line px-2 text-[12px] text-muted hover:bg-surface-2 hover:text-fg"
    >
      <KeyRound size={13} />
      <span className="whitespace-nowrap">{t("pane.signInWith", { browser })}</span>
    </button>
  );
}
