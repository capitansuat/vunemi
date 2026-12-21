import { expect, it, vi } from "vitest";
import { setLocale, t } from "@vunemi/i18n";
import { ModelSources } from "../../src/renderer/src/components/ModelSources.js";

const state = vi.hoisted(() => ({
  index: 0, values: [] as unknown[],
  store: { model: "vunemi:large", providers: [
    { reachable: true, models: ["vunemi:large", "vunemi:small"] },
    { reachable: false, models: ["ollama:offline"] },
  ], refreshProviders: vi.fn() },
}));
vi.mock("../../src/renderer/src/store.js", () => ({ useStore: (select: Function) => select(state.store) }));
vi.mock("react", async load => ({
  ...await load<typeof import("react")>(),
  useEffect: () => {},
  useState: (initial: unknown) => {
    const index = state.index++;
    if (!(index in state.values)) state.values[index] = initial;
    return [state.values[index], (value: unknown) => { state.values[index] = value; }];
  },
}));

function render() {
  state.index = 0;
  const children = ModelSources().props.children.flat(Infinity);
  const label = children.find((c: any) => c?.props?.children?.[0] === t("model.sources.subagent"));
  const select = label.props.children.find((c: any) => c.type === "select").props;
  const save = children.find((c: any) => c?.props?.children?.[0]?.type === "button").props.children[0].props;
  return { select, save };
}

it("saves a reachable child and returns to following the main model without changing endpoints", async () => {
  setLocale("tr");
  const initial = { endpoints: { ollama: "http://localhost:11434" }, ollamaContextLength: 8192 };
  state.values = [initial];
  const setModelSettings = vi.fn(async value => value);
  vi.stubGlobal("window", { vunemi: { setModelSettings } });
  try {
    const { select } = render();
    expect(select.value).toBe("");
    expect(select.children.flat().filter(Boolean).map((item: any) => item.props.value)).toEqual(["", "auto-local", "vunemi:small"]);
    for (const [index, value] of ["vunemi:small", "auto-local", ""].entries()) {
      render().select.onChange({ target: { value } });
      render().save.onClick();
      await vi.waitFor(() => expect(state.store.refreshProviders).toHaveBeenCalledTimes(index + 1));
      expect(setModelSettings).toHaveBeenLastCalledWith(value ? { ...initial, subagentModel: value } : initial);
      expect(render().select.value).toBe(value);
    }
  } finally { vi.unstubAllGlobals(); }
});
