import { expect, it, vi } from "vitest";
import { warmIdleSpeech } from "../../src/main/voice.js";

it.each([
  [1, 8, true], [1, 7, false], [2, 20, false], [4, 20, false],
  [null, 20, false], [1, null, false],
] as const)("checks pressure %s and free GiB %s before speech startup", async (pressure, free, expected) => {
  const prepare = vi.fn();
  await warmIdleSpeech({
    pressure: async () => pressure,
    available: async () => free === null ? null : free * 1024 ** 3,
  }, () => true, prepare);
  expect(prepare).toHaveBeenCalledTimes(expected ? 1 : 0);
});

it("leaves a busy session alone even if it starts during the memory checks", async () => {
  const prepare = vi.fn();
  const memory = { pressure: vi.fn(async () => 1), available: async () => 16 * 1024 ** 3 };
  await warmIdleSpeech(memory, () => false, prepare);
  expect(memory.pressure).not.toHaveBeenCalled();
  await warmIdleSpeech(memory, vi.fn(() => false).mockReturnValueOnce(true), prepare);
  expect(prepare).not.toHaveBeenCalled();
});
