/**
 * A Windows toast's XML (Notification `toastXml`), so that a click on it
 * later, from Action Center, still opens Vunemi through its launch URL (see
 * toast-launch.ts). Titles and bodies hold page and mail text: every one is
 * escaped, so none can add an element or an attribute, and characters XML
 * forbids are dropped, so Windows never rejects the toast.
 */
import { isOwnLaunchUrl } from "./toast-launch.js";

/** What XML 1.0 forbids (C0 controls but tab/LF/CR, U+FFFE/U+FFFF, lone surrogates): Windows would reject the whole toast. */
const NOT_XML = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;
export const xmlText = (s: string): string => s.replace(NOT_XML, "");

/** At most `max` UTF-16 units, never ending in half of a surrogate pair. */
export function cutText(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

export const escapeXml = (s: string): string =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");

/** Title and body as the caller already capped them; an empty body (locked) adds no line. */
export function toastXml(opts: { title: string; body: string; launch: string }): string {
  if (!isOwnLaunchUrl(opts.launch)) throw new Error("not a Vunemi launch URL");
  const lines = [xmlText(opts.title), xmlText(opts.body)].filter((line) => line !== "").map((line) => `<text>${escapeXml(line)}</text>`);
  return `<toast activationType="protocol" launch="${escapeXml(opts.launch)}"><visual><binding template="ToastGeneric">${lines.join("")}</binding></visual></toast>`;
}
