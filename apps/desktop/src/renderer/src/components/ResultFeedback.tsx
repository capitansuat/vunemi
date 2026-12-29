import { useState } from "react";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import type { FeedbackTarget, Vote } from "@vunemi/agent-core";
import { t } from "@vunemi/i18n";
import { useStore } from "../store.js";

interface Props {
  sessionId: string;
  runId: string;
  target: FeedbackTarget;
  vote: Vote;
}

export function ResultFeedback({ sessionId, runId, target, vote }: Props) {
  const rate = useStore(s => s.rateRun);
  const running = useStore(s => s.running);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const label = t(`chatTask.feedback.${target}`);
  async function choose(value: Exclude<Vote, null>) {
    if (running || saving) return;
    setSaving(true);
    setError(false);
    try {
      await rate(sessionId, runId, target, vote === value ? null : value);
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  }
  return <div role="group" aria-label={label} aria-busy={saving} className="flex flex-wrap items-center gap-0.5 text-xs text-muted">
    <span className="mr-1">{label}</span>
    {(["up", "down"] as const).map(value => {
      const Icon = value === "up" ? ThumbsUp : ThumbsDown;
      const selected = vote === value;
      const description = t(`chatTask.feedback.${value}`);
      return <button key={value} type="button" aria-pressed={selected}
        aria-label={`${label} · ${description}`} title={selected ? t("chatTask.feedback.remove") : description}
        disabled={saving || running} onClick={() => choose(value)}
        className={`rounded-md p-2 hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-ember disabled:opacity-50 ${selected ? "bg-surface-3 text-ember" : "hover:text-fg"}`}>
        <Icon aria-hidden="true" size={15} fill={selected ? "currentColor" : "none"} />
      </button>;
    })}
    {error && <span role="alert" className="text-danger">{t("chatTask.feedback.error")}</span>}
  </div>;
}
