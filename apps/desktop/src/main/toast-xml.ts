/**
 * A Windows toast's XML (Notification `toastXml`), so that a click on it
 * later, from Action Center, still opens Vunemi through its launch URL (see
 * toast-launch.ts). Titles and bodies hold page and mail text: every one is
 * escaped, so none can add an element or an attribute.
 */
import { isOwnLaunchUrl } from "./toast-launch.js";

export const escapeXml = (s: string): string =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");

/** Title and body as the caller already capped them; an empty body (locked) adds no line. */
export function toastXml(opts: { title: string; body: string; launch: string }): string {
  if (!isOwnLaunchUrl(opts.launch)) throw new Error("not a Vunemi launch URL");
  const lines = [opts.title, opts.body].filter((line) => line !== "").map((line) => `<text>${escapeXml(line)}</text>`);
  return `<toast activationType="protocol" launch="${escapeXml(opts.launch)}"><visual><binding template="ToastGeneric">${lines.join("")}</binding></visual></toast>`;
}
