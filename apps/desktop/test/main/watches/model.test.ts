import { describe, expect, it } from "vitest";
import type { ChatModel } from "@vunemi/agent-core";
import { chosenModel, type ChosenModelDeps } from "../../../src/main/watches/model.js";

const usage = { promptTokens: null, completionTokens: null, ttftMs: null, tokensPerSec: null };

function deps(more: Partial<ChosenModelDeps> & { isLoaded?: boolean } = {}) {
  const did: string[] = [];
  const d: ChosenModelDeps = {
    spec: () => "local:lamp-model",
    loaded: async () => { did.push("loaded?"); return more.isLoaded ?? false; },
    create: (spec): ChatModel => { did.push(`create ${spec}`); return { id: spec, chat: async () => { did.push("chat"); return { text: "ok", toolCalls: [], usage }; } }; },
    start: async (spec) => { did.push(`start ${spec}`); },
    hold: async (work) => { did.push("hold"); return work(); },
    ...more,
  };
  return { d, did };
}
const ask = (m: ChatModel) => m.chat({ messages: [{ role: "user", content: "x" }], tools: [] } as never, () => {});

describe("the model a watch asks (R55)", () => {
  it("is none only when none is chosen", async () => {
    const { d, did } = deps({ spec: () => undefined });
    expect(await chosenModel(d)).toBeNull();
    expect(did).toEqual([]);
  });

  it("loaded: asked as it is, nothing started", async () => {
    const { d, did } = deps({ isLoaded: true });
    const m = await chosenModel(d);
    expect(m).toMatchObject({ loaded: true });
    await ask(m!);
    expect(did).toEqual(["loaded?", "create local:lamp-model", "chat"]);
  });

  it("chosen but not loaded: getting it starts nothing; asking it starts it first, held while it answers", async () => {
    const { d, did } = deps();
    const m = await chosenModel(d);
    expect(m).toMatchObject({ id: "local:lamp-model", loaded: false });
    expect(did).toEqual(["loaded?", "create local:lamp-model"]);
    expect((await ask(m!)).text).toBe("ok");
    expect(did).toEqual(["loaded?", "create local:lamp-model", "hold", "start local:lamp-model", "create local:lamp-model", "chat"]);
  });

  it("a model that fails to start is a failed call, not a missing model", async () => {
    const { d, did } = deps({ start: async () => { throw new Error("The model's file is missing."); } });
    const m = await chosenModel(d);
    expect(m).not.toBeNull();
    await expect(ask(m!)).rejects.toThrow("missing");
    expect(did).not.toContain("chat");
  });

  it("a kind this build can't make: none to ask, whether loaded or not", async () => {
    const throws = () => { throw new Error("no settings for this kind"); };
    expect(await chosenModel(deps({ isLoaded: true, create: throws }).d)).toBeNull();
    expect(await chosenModel(deps({ create: throws }).d)).toBeNull();
  });
});
