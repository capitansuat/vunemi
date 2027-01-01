import { quickCommand, spokenAppName } from "@vunemi/agent-core";

// A speaker may repeat the same launch while waiting for end-of-speech.
// Keep the full transcript for ticket validation and draft recovery.
export function voiceLaunchName(text: string) {
  if (text.length > 120 || /[\x00-\x1f\x7f]/u.test(text)) return;
  const repeat = /^(.+?)(?:[.!。,，！]+ *| +)\1[.!。！]?$/iu.exec(text.trim());
  if (!repeat) return spokenAppName(text);
  const single = repeat[1]!;
  if (quickCommand(single)) return;
  return spokenAppName(single);
}
