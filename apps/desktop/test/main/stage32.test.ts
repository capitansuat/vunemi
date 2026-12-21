import { it, expect, vi } from "vitest";
import {
  EngineService,
  keepWorkerWarm,
  overlapFits,
} from "../../src/main/engine/service.js";
const g = 1024 ** 3;
const readings = vi.hoisted(() => ({
  available: vi.fn(async () => 12 * 1024 ** 3),
  pressure: vi.fn(async () => 1),
}));
vi.mock("../../src/main/models/memory.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/main/models/memory.js")>()),
  macMemory: () => readings,
  linuxMemory: () => readings,
}));
it.each([null, 0, 2, 4])(
  "does not hold a worker at pressure %s",
  (pressure) => {
    expect(keepWorkerWarm(12 * g, pressure, 3 * g)).toBe(false);
  },
);
it.each([null, NaN, Infinity, 7 * g])(
  "does not cache with insufficient or unknown RAM %s",
  (available) => {
    expect(keepWorkerWarm(available, 1, 3 * g)).toBe(false);
  },
);
it("caps weight and checks available memory", () => {
  expect(keepWorkerWarm(8 * g, 1, 4 * g)).toBe(true);
  expect(keepWorkerWarm(12 * g, 1, 4 * g + 1)).toBe(false);
  expect(keepWorkerWarm(10 * g, 1, 0)).toBe(false);
});
function setup() {
  return {
    subagentResident: () => ({ pid: 42, model: "test", mapped: 3 * g }),
    busy: () => false,
    engine: { loaded: vi.fn(() => null as null | object) },
    subagent: { pid: vi.fn(() => 42), touch: vi.fn() },
    releaseSubagent: vi.fn(),
    retainedWorker: false,
  };
}
it("only keeps a successful isolated automatic worker with a bounded timeout", async () => {
  const service = setup();
  await EngineService.prototype.settleWorker.call(
    service as unknown as EngineService,
    true,
  );
  expect(service.subagent.touch).toHaveBeenCalledWith(15000);
  expect(service.retainedWorker).toBe(true);
  expect(service.releaseSubagent).not.toHaveBeenCalled();
});
it("does not keep a changed pid or a worker next to a loaded parent", async () => {
  const service = setup();
  service.subagent.pid.mockReturnValueOnce(43);
  await EngineService.prototype.settleWorker.call(
    service as unknown as EngineService,
    true,
  );
  service.engine.loaded.mockReturnValueOnce({});
  await EngineService.prototype.settleWorker.call(
    service as unknown as EngineService,
    true,
  );
  await EngineService.prototype.settleWorker.call(
    service as unknown as EngineService,
    false,
  );
  expect(service.releaseSubagent).toHaveBeenCalledTimes(3);
  expect(service.subagent.touch).not.toHaveBeenCalled();
});
it("drops the cache on telemetry failure", async () => {
  const service = setup();
  readings.pressure.mockRejectedValueOnce(Error("unavailable"));
  await EngineService.prototype.settleWorker.call(
    service as unknown as EngineService,
    true,
  );
  expect(service.releaseSubagent).toHaveBeenCalledOnce();
});
it("avoids a second server beside large weights and checks overlap for smaller ones", async () => {
  const canOverlap = vi.fn(async () => true);
  for (const size of [16, 24, 4]) {
    const service = { mapped: () => size * g, canOverlap };
    expect(
      await EngineService.prototype.allowReviewer.call(
        service as unknown as EngineService,
        "test",
      ),
    ).toBe(size < 16);
  }
  expect(canOverlap).toHaveBeenCalledOnce();
});
it("allows parallel inference only with CPU and memory headroom", () => {
  expect(overlapFits(12 * g, 1, 1, 8, 6 * g, 0.2)).toBe(true);
  expect(overlapFits(6 * g, 1, 1, 8, 6 * g, 0.2)).toBe(false);
  expect(overlapFits(12 * g, 2, 1, 8, 6 * g, 0.2)).toBe(false);
});
