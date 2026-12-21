import { expect, it, vi } from "vitest";
import { ToolRegistry } from "@vunemi/agent-core";
import { AgentSession } from "../../src/main/session.js";

const memory = vi.hoisted(() => ({ gb: 5 }));
vi.mock("../../src/main/models/memory.js", () => {
  const monitor = () => ({
    pressure: async () => 1,
    available: async () => memory.gb * 1024 ** 3,
  });
  return { macMemory: monitor, linuxMemory: monitor };
});
const compact = "vunemi:gemma-3-1b-it",
  large = "vunemi:gemma-3-4b-it";
const goal =
  '"/tmp/in" klasöründeki 200 CSV dosyasını analiz et. Sadece status=approved satırlarını item alanına göre grupla. kg için minimum ve maksimum değerleri farklı olan grupları artan grup sırasıyla "/tmp/out.csv" dosyasına kaydet ve doğrula. Sonucu otomatik olarak değerlendir. En büyük farkı paylaşan grupları belirt, eşitlikte minimumu düşük olana öncelik ver ve nedenini açıkla.';
function session(gb: number) {
  memory.gb = gb;
  const tools = new ToolRegistry();
  for (const name of ["files_read", "files_write", "files_list"])
    tools.register({
      name,
      description: name,
      parameters: {
        type: "object",
        properties: {
          path: { type: "string" },
          checks: {
            type: "object",
            properties: { nonempty: { type: "boolean" } },
          },
        },
      },
      actionClass: name === "files_write" ? "write-local" : "read",
      run: async () => {
        throw Error("unavailable source");
      },
    });
  const prepareModel = vi.fn(async () => {});
  const modelFactory = (id: string) => ({
    id,
    chat: async () => {
      throw Error("no inference expected");
    },
  });
  const subagentFactory = vi.fn(modelFactory);
  const agent = new AgentSession({
    tools,
    modelFactory,
    subagentFactory,
    subagentSpec: () => "auto-local",
    tableModels: () => [large, compact],
    prepareModel,
    emit: () => {},
    authorize: async () => ({ kind: "allow" }),
    onUntrustedOutput: () => {},
    grants: new Set(),
  });
  return { agent, subagentFactory, prepareModel };
}
it.each([
  [5, compact],
  [12, large],
] as const)("chooses a review worker at %i GiB", async (gb, expected) => {
  const { agent, subagentFactory } = session(gb);
  expect(await agent.start(goal, "vunemi:test")).toBe("failed");
  expect(subagentFactory).toHaveBeenCalledWith(expected);
});
it("does not load the parent before a failed constrained source read", async () => {
  const { agent, prepareModel } = session(5);
  expect(
    await agent.start(
      '"/tmp/t.csv" her grup için fiyat toplamını ve ortalamasını hesapla.',
      "vunemi:test",
    ),
  ).toBe("failed");
  expect(prepareModel).not.toHaveBeenCalled();
});
