import type { ChatModel } from "./provider.js";

export interface ModelRoles {
  /** Assigned conversation owner. Deterministic paths may need no inference. */
  primary: string;
  /** Attempted isolated requests, including retries. No prompts or results. */
  workers: { model: string; calls: number }[];
}

/** Run-scoped adapters. The same provider may own the conversation and also
 * handle isolated work. Never mutate it or copy its privileged methods. */
export function modelRoles(primary: ChatModel, selected?: ChatModel, fallback?: ChatModel) {
  const calls = new Map<string, number>();
  function isolated(provider: ChatModel): ChatModel {
    return {
      id: provider.id,
      ...(provider.canOverlap && { canOverlap: provider.canOverlap.bind(provider) }),
      async chat(request, stream) {
        request.signal.throwIfAborted();
        const [system, input] = request.messages;
        if (request.tools.length || request.toolChoice || request.messages.length !== 2 ||
            system?.role !== "system" || input?.role !== "user" || input.images?.length) {
          throw Error("Worker requests require an isolated text input without tools.");
        }
        calls.set(provider.id, (calls.get(provider.id) ?? 0) + 1);
        // Consumers meter usage and reject tool calls before accepting any text.
        return provider.chat(request, stream);
      },
    };
  }
  const shared = isolated(primary);
  const worker = selected && selected !== primary ? isolated(selected) : shared;
  const backup = fallback && isolated(fallback);
  const localPair = primary.id.startsWith("vunemi:") && worker.id.startsWith("vunemi:");
  return {
    hasWorker: !!selected, shared, worker, backup,
    // Research extraction has always been local-only for secondary providers.
    extractor: localPair && selected && selected !== primary ? worker : primary,
    localBackup: localPair && backup?.id.startsWith("vunemi:") ? backup : undefined,
    snapshot(): ModelRoles | undefined {
      if (!calls.size) return;
      return { primary: primary.id, workers: Array.from(calls, ([model, calls]) => ({ model, calls })) };
    },
  };
}
