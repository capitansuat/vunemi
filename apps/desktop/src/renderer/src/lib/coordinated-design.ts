export async function copyAnswer(text: string, clipboard?: Pick<Clipboard, "writeText">): Promise<void> {
  if (clipboard) return clipboard.writeText(text);
  if (window.vunemi?.copyAnswer) return window.vunemi.copyAnswer(text);
  // Compatibility with older preloads during development.
  await navigator.clipboard.writeText(text);
}
