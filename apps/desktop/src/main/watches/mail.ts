// A mail watch: what one account's search finds that is new since the watch was made. Never the body, never marked read.

import type { MailAccount, MessageSummary } from "@vunemi/mail";
import type { Watch } from "./types.js";

const LIMIT = 50;

export type MailCheck = { fresh: MessageSummary[]; seen: string[] } | { unread: "mail" | "closed" };

/** An account that can say whether its app is open (the Mac's Mail) is asked first: a search would start the app. */
function hasRunning(a: MailAccount): a is MailAccount & { running(): Promise<boolean> } {
  return "running" in a && typeof (a as { running?: unknown }).running === "function";
}

export async function checkMail(account: MailAccount, w: Watch): Promise<MailCheck> {
  const spec = w.spec;
  if (spec.kind !== "mail") return { unread: "mail" };
  if (hasRunning(account)) {
    let open = false;
    try { open = await account.running(); } catch { open = false; }
    if (!open) return { unread: "closed" };
  }
  const sender = spec.from?.trim();
  const words = spec.words?.trim();
  let found: MessageSummary[];
  try {
    // No `days`: Outlook refuses it together with from or text. Dates are compared here.
    // INBOX: without a mailbox Outlook searches every folder (Sent, Drafts, Junk); each account reads "INBOX" as its inbox.
    found = await account.search({ ...(sender && { from: sender }), ...(words && { text: words }), mailbox: "INBOX", limit: LIMIT });
  } catch {
    return { unread: "mail" };
  }
  if (!Array.isArray(found)) return { unread: "mail" };

  const from = sender?.toLowerCase();
  const first = w.seen === undefined;
  const known = new Set(w.seen ?? []);
  const added: string[] = [];
  const fresh: { m: MessageSummary; at: number; order: number }[] = [];
  found.forEach((m, order) => {
    if (!m || typeof m.id !== "string" || !m.id || known.has(m.id)) return;
    if (from && String(m.from?.address ?? "").trim().toLowerCase() !== from) return;
    known.add(m.id);
    const at = Date.parse(m.date);
    // IMAP writes a message with no Date header as 1970-01-01: no date, not an old one.
    if (Number.isFinite(at) && at > 0) {
      if (at > w.createdAt) fresh.push({ m, at, order });
      else if (first) added.push(m.id); // already there when the watch was made
    } else if (first) added.push(m.id);
    else fresh.push({ m, at: Infinity, order });
  });
  // Oldest first; the search lists newest first, so a tie keeps the later position first.
  fresh.sort((a, b) => (a.at === b.at ? b.order - a.order : a.at - b.at));
  const out = fresh.slice(-LIMIT).map((f) => f.m);
  return { fresh: out, seen: [...(w.seen ?? []), ...added, ...fresh.map((f) => f.m.id)] };
}
