/**
 * Runs in a browser tab's page, before its code: tells Vunemi when the page
 * asks for a passkey. The pane explains native authentication or an available
 * fallback according to this build’s capabilities. The page still gets its
 * answer. A quiet autofill offer (mediation "conditional") is left out: many
 * sign-in pages make one as they load. Self-contained: it is sent to the page
 * as source, so it uses nothing from outside.
 */
export function watchPasskeys(report: () => void, scope: object = globalThis): void {
  const credentials = (scope as { navigator?: { credentials?: Record<string, unknown> } }).navigator?.credentials;
  if (!credentials) return;
  for (const name of ["get", "create"]) {
    const original = credentials[name];
    if (typeof original !== "function") continue;
    const wrapped = function (this: unknown, options?: { publicKey?: unknown; mediation?: unknown }) {
      if (options && typeof options === "object" && options.publicKey && options.mediation !== "conditional") report();
      return (original as (...a: unknown[]) => unknown).apply(this, [options]);
    };
    try {
      Object.defineProperty(credentials, name, { value: wrapped, configurable: true, writable: true });
    } catch {
      // A page that froze it keeps its own.
    }
  }
}
