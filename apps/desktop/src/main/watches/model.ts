// The model a watch asks: the one chosen for scheduled tasks. Chosen but not loaded, it is started when asked (R55).

import type { ChatModel } from "@vunemi/agent-core";

/** `loaded: false`: asking it starts it first, which a check does only while Vunemi is idle and not low on battery. */
export type WatchModel = ChatModel & { loaded: boolean };

export interface ChosenModelDeps {
  /** The model chosen for scheduled tasks, if any. */
  spec(): string | null | undefined;
  /** Whether it may be asked now without loading it. */
  loaded(spec: string): Promise<boolean>;
  /** A client for it; throws for a kind this build has no settings for. Starts nothing. */
  create(spec: string): ChatModel;
  /** Loads it, as a scheduled task's run does: only what is on this computer, never a download. Throws when it can't. */
  start(spec: string): Promise<unknown>;
  /** Keeps it from being unloaded while `work` runs. */
  hold<T>(work: () => Promise<T>): Promise<T>;
}

/** Null only where none is chosen (or none this build can ask). Getting it starts nothing: only asking it does. */
export async function chosenModel(d: ChosenModelDeps): Promise<WatchModel | null> {
  const spec = d.spec();
  if (!spec) return null;
  const loaded = await d.loaded(spec);
  let model: ChatModel;
  try { model = d.create(spec); } catch { return null; }
  if (loaded) return Object.assign(model, { loaded: true });
  return {
    id: spec,
    loaded: false,
    // Made again once started: where it answers is known only then. A start that fails is a failed call.
    chat: (req, onChunk) => d.hold(async () => {
      await d.start(spec);
      return d.create(spec).chat(req, onChunk);
    }),
  };
}
