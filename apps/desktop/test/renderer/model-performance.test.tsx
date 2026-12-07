import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it } from "vitest";
import { setLocale } from "@vunemi/i18n";
import { ModelPerformance } from "../../src/renderer/src/components/ModelPerformance.js";
import type { InstalledView } from "../../src/shared/ipc.js";
const model: InstalledView = { id: "tiny", name: "Tiny", size: 4, license: "local", context: 16384, maxContext: 32768, vision: "no", weights: 4 };
beforeEach(() => setLocale("en"));
it("shows persisted measured speeds and the effective benchmark context", () => {
  const score = { settings: {}, generation: 40, prompt: 200 };
  const html = renderToStaticMarkup(<ModelPerformance model={{ ...model, performance: { context: 4096, baseline: score, best: { ...score, generation: 44 }, at: 1 } }} disabled={false} />);
  expect(html).toContain("40 → 44 tokens/s");
  expect(html).toContain("4K");
});
it("disables tuning for every model during a run and only shows its owner's cancel control", () => {
  const html = renderToStaticMarkup(<ModelPerformance model={model} disabled={false} tuning={{ id: "other", state: "running", completed: 1, total: 7 }} />);
  expect(html).toContain("disabled");
  expect(html).not.toContain(">Cancel<");
  const owner = renderToStaticMarkup(<ModelPerformance model={model} disabled={false} tuning={{ id: "tiny", state: "running", completed: 1, total: 7 }} />);
  expect(owner).toContain("Measuring: 1/7");
  expect(owner).toContain(">Cancel<");
});
it("shows failure rather than a saved-success message", () => {
  const html = renderToStaticMarkup(<ModelPerformance model={model} disabled={false} tuning={{ id: "tiny", state: "failed", completed: 0, total: 7, error: "missing timings" }} />);
  expect(html).toContain("Measurement failed: missing timings");
  expect(html).not.toContain("Settings saved");
});
