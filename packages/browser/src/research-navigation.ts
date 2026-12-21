import { PageActionError } from "./page.js";

export class ResearchTimeout extends PageActionError {}

// The timed-out command may still resolve. Its driver belongs to the old tab.
// Never run landing checks on it or let its late result satisfy another attempt.
export async function boundedNavigation(
  start: () => Promise<void>,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: () => void = () => {};
  try {
    const deadline = new Promise<never>((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      timer = setTimeout(
        () => reject(new ResearchTimeout("Research navigation timed out")),
        18000,
      );
    });
    await Promise.race([start(), deadline]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}
