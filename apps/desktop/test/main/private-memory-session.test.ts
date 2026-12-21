import { expect, it, vi } from "vitest";
import type { ChatMessage, ChatRequest, AgentEvent } from "@vunemi/agent-core";
const state = vi.hoisted(() => ({ requests: [] as Omit<ChatRequest, "signal">[] }));
vi.mock("@vunemi/agent-core", async original => {
  const real = await original<typeof import("@vunemi/agent-core")>();
  return { ...real, createModel: () => ({ id: "local", contextWindow: async () => 100_000,
    chat: async (request: ChatRequest) => { state.requests.push(structuredClone({ ...request, signal: undefined })); return { text: "42", toolCalls: [], usage: {} }; },
  }) };
});
import { ToolRegistry } from "@vunemi/agent-core";
import { AgentSession } from "../../src/main/session.js";
it("uses private source context for one run without saving source excerpts in history or events", async () => {
  state.requests = [];
  const history: ChatMessage[][] = [], checkpoints: ChatMessage[][] = [], events: AgentEvent[] = [];
  let context = "PRIVATE_ARCHIVE_SOURCE_SENTINEL: a relevant encrypted memory excerpt";
  const session = new AgentSession({ tools: new ToolRegistry(), emit: e => events.push(e), authorize: async () => ({ kind: "allow" }), onUntrustedOutput: () => {}, grants: new Set(),
    recall: async () => ({ notes: [], topic: [], privateContext: context }),
    onHistory: h => history.push(structuredClone(h)), onCheckpoint: h => checkpoints.push(structuredClone(h)),
    instructions: () => "Base instructions", chatInstructions: () => "Base chat instructions",
  });
  expect(await session.start("What is two plus forty?", "lmstudio:local")).toBe("done");
  expect(state.requests.some(r => r.messages.some(m => m.role === "system" && m.content.includes("PRIVATE_ARCHIVE_SOURCE_SENTINEL")))).toBe(true);
  expect(JSON.stringify({ history, checkpoints, events })).not.toContain("PRIVATE_ARCHIVE_SOURCE_SENTINEL");
  state.requests = []; context = "";
  await session.start("Hello again", "lmstudio:local");
  expect(JSON.stringify(state.requests)).not.toContain("PRIVATE_ARCHIVE_SOURCE_SENTINEL");
});
