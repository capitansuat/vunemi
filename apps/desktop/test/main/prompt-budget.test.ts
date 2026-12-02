// Prompt budget: what every request carries before the conversation starts.
// On a local model each 1,000 tokens of prompt costs about three seconds
// whenever the cache misses, and the prompt grew from ~4k to ~12k tokens
// without anyone noticing. These limits make growth a decision: if a test
// here fails, shorten the text, or raise the limit in the same commit and
// say why. Nothing here limits the app at run time.
//
// PROMPT_REPORT=1 prints the whole composition.
import { describe, expect, it, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

vi.mock("electron", () => {
  const anything: any = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : anything), apply: () => anything, construct: () => anything });
  return { default: anything, app: anything, BrowserWindow: anything, session: anything, shell: anything, net: anything, Notification: anything };
});

/**
 * Characters, not tokens: no tokenizer needed; about 3.6 characters a token.
 * Set just above what was there on 2 October 2026, so nothing grows unseen;
 * lower them as the prompt is trimmed.
 */
const LIMITS = {
  /** The system prompt itself (1,991: 1,806 and the rule for choice and option cards). */
  core: 2_000,
  /** One tool's definition: name, description and parameters (largest 782, travel_search_flights). */
  tool: 800,
  /**
   * One tool that is shown on request only: its definition is paid for in
   * the conversations that need it, not in every one. Above the limit for the
   * others because a presentation is a nested thing to describe: slides, each
   * with lines or a chart, each chart with its series (959, slides_make).
   */
  toolOnRequest: 1_000,
  /** One connection's instructions (largest 1,999, apps). */
  guide: 2_000,
  /**
   * System prompt, every connection's instructions and every tool shown, all
   * switched on (41,162; 40,392 before the archive tools, kept short because
   * every conversation pays for them; 39,037 before the History connection, which is off
   * until the user switches it on, and 40,045 before add-ons: with none
   * downloaded, one line names them and where to get them, so a request for
   * a presentation is answered with that and not with "I can't". 40,263
   * before that line also named the add-ons being updated, which it does
   * only in the minutes after Vunemi itself was updated). 41,588 with
   * web_finding_add (24 Nov): on with the browser, it keeps a lookup's
   * matching items, so old pages can leave a small window without losing
   * them; about 110 tokens, paid back by the first page that leaves.
   * 43,621 with watches (2 Dec): four tools and their guide, about 570
   * tokens, on with scheduled tasks.
   */
  total: 43_650,
  /**
   * With areas: a conversation's first prompt with one area picked, the
   * largest (13,171, browser). Was 11,743 before the browser's rule on
   * handing sign-in and passenger forms to the user grew in 0.1.9, and
   * 12,025 before ask_choice and present_options, which every
   * conversation lists (about 280 tokens), and 13,171 before the History
   * connection: switched on, its two tools and its guide are in every
   * conversation (about 300 tokens), since a request at any point of one may
   * come with lines that name an earlier conversation to open. 14,694 with
   * add-ons: each one downloaded is an area, and an area is a line in every
   * request (about ten tokens each; measured with all seven downloaded). A
   * new add-on will not fit: that is the moment to decide what its line costs.
   * 15,924 with watches (2 Dec): "tell me when it's back in stock" is asked in
   * passing, as a schedule is, so watch_create and its guide are in every
   * conversation beside automation_create (about 340 tokens).
   */
  oneArea: 15_950,
};

async function compose() {
  const { ToolRegistry, toolSpecsOf, SYSTEM_PROMPT, KeptOutputs, keptOutputTools, choiceTools, listedRequest, areaOf } = await import("@vunemi/agent-core");
  const { toolAreas } = await import("../../src/main/areas.js");
  const { ScriptableCatalog } = await import("@vunemi/apps");
  const { buildConnectors } = await import("../../src/main/connectors.js");
  const { AutomationStore } = await import("../../src/main/automations.js");
  const { Library } = await import("../../src/main/library/library.js");
  const { LibraryStore } = await import("../../src/main/library/store.js");
  const dir = mkdtempSync(join(tmpdir(), "vunemi-budget-"));
  const tools = new ToolRegistry();
  const sources = { conversations: () => [], conversation: () => null, meetings: () => [], meeting: () => null };
  // As in main: tools that read long output kept whole.
  for (const tool of keptOutputTools(new KeptOutputs())) tools.register(tool);
  for (const tool of choiceTools()) tools.register(tool);
  const connectors = buildConnectors({
    tools, browser: {} as never, roots: { list: () => [] } as never, appCatalog: new ScriptableCatalog(join(dir, "apps")),
    shadowDir: join(dir, "shadow"), helper: {} as never, shotDir: join(dir, "shots"),
    automations: new AutomationStore(join(dir, "automations.json")), mailAccounts: [],
    // As in main: watches ride with scheduled tasks.
    watches: { store: new (await import("../../src/main/watches/store.js")).WatchStore(join(dir, "watches.json")), service: {} as never },
    library: { library: new Library(new LibraryStore(dir), sources), sources, current: () => "" },
    // As in main: the tools that keep what a lookup found ride with the browser.
    findingTools: (await import("../../src/main/work/findings.js")).createFindingTools({
      work: new (await import("../../src/main/work/store.js")).WorkStore(join(dir, "work")), topics: null,
      where: () => ({ conversationId: "c" }), request: () => "", page: async () => null, sources: () => [], redact: (x) => x,
      onSaved: () => {}, onFinding: () => {},
    }).tools,
  });
  // Add-ons, all installed: their tools are areas of their own, shown on request.
  const { addonAreas, addonInstructions, registerAddonTools } = await import("../../src/main/addons/packs.js");
  registerAddonTools({ tools, roots: { list: () => [] } as never, shotDir: join(dir, "shots"), backupDir: join(dir, "office-backups"), engines: (async () => undefined) as never, paper: () => "A4", installed: () => true });
  // Off until the user switches it on, and then its two tools are there.
  const history = { offAtFirst: !connectors.isOn("history"), hiddenWhileOff: tools.get("library_open") === undefined };
  // Everything switched on: the most a user can carry.
  for (const view of await connectors.list()) {
    // Not on this system (macOS-only connections on Linux): they can't be switched on.
    if (view.unavailable) continue;
    connectors.setOn(view.id, true);
    for (const part of view.parts) connectors.setPartOn(view.id, part.id, true);
  }
  const guides = connectors.onIds().flatMap((id) => {
    const text = (connectors.get(id) as { instructions?: string } | undefined)?.instructions ?? "";
    return text ? [{ id, chars: text.length }] : [];
  });
  // As a run starts: on-demand groups closed, switched-off tools offered.
  const shown = toolSpecsOf(tools, new Set<string>(), (name) => !!connectors.partOf(name));
  const specs = shown.map((s) => ({ name: s.name, chars: JSON.stringify(s).length }));
  const onDemand = toolSpecsOf(tools).filter((s) => !shown.some((x) => x.name === s.name)).map((s) => ({ name: s.name, chars: JSON.stringify(s).length }));
  // The lines about add-ons are longest with none downloaded, all being updated, or half of each.
  const addonNote = Math.max(...(["absent", "updating"] as const).map((state) => addonInstructions(() => state).length), addonInstructions((id) => (id.length % 2 ? "absent" : "updating")).length);
  const instructions = connectors.instructions().length + addonNote;
  // As a conversation starts with areas: built-in tools, the few every
  // conversation lists, and one picked area; each area tried, the largest kept.
  const areas = [...toolAreas(connectors.reachable()), ...addonAreas(["/Users/someone/Desktop", "/Users/someone/Documents", "/Users/someone/Downloads"])];
  const always = new Set(areas.flatMap((a) => a.alwaysShown ?? []));
  const shared = connectors.instructions({ guides: false });
  const listedFor = (area: string) => {
    const names = new Set(shown.filter((s) => { const def = tools.getAny(s.name); const a = def ? areaOf(tools, def) : undefined; return a === undefined || a === area || always.has(s.name); }).map((s) => s.name));
    const r = listedRequest(tools, areas, names, shared);
    return { area, chars: r.system.length + JSON.stringify(r.tools).length };
  };
  const perArea = areas.filter((a) => a.routed !== false).map((a) => listedFor(a.id)).sort((a, b) => b.chars - a.chars);
  const none = listedFor("");
  return { history, always: [...always].sort(), shownWhenOn: tools.get("library_open") !== undefined, perArea, none, core: SYSTEM_PROMPT.length, guides, specs, onDemand, instructions, total: SYSTEM_PROMPT.length + instructions + specs.reduce((n, s) => n + s.chars, 0) };
}

describe("prompt budget", async () => {
  const c = await compose();
  const tok = (chars: number) => `~${Math.round(chars / 3.6)} tok`;

  if (process.env.PROMPT_REPORT) {
    const lines = [
      `core ${tok(c.core)}`, `instructions ${tok(c.instructions)}`,
      `tools shown: ${c.specs.length}, ${tok(c.specs.reduce((n, s) => n + s.chars, 0))}; on demand: ${c.onDemand.length}, ${tok(c.onDemand.reduce((n, s) => n + s.chars, 0))}`,
      `with areas: nothing picked ${tok(c.none.chars)}; one area, largest ${c.perArea[0]!.area} ${tok(c.perArea[0]!.chars)} (${c.perArea[0]!.chars} chars)`,
      `total ${tok(c.total)} (${c.total} chars; core ${c.core}, largest tool ${Math.max(...[...c.specs, ...c.onDemand].map((s) => s.chars))}, largest guide ${Math.max(...c.guides.map((g) => g.chars))})`, "", "guides:", ...c.guides.sort((a, b) => b.chars - a.chars).map((g) => `  ${g.id.padEnd(16)} ${tok(g.chars)}`),
      "", "largest tools:", ...[...c.specs, ...c.onDemand].sort((a, b) => b.chars - a.chars).slice(0, 15).map((s) => `  ${s.name.padEnd(28)} ${tok(s.chars)}`),
    ];
    process.stdout.write(`\n${lines.join("\n")}\n`);
  }

  it("offers earlier conversations and meetings only once the user switched that on", () => {
    expect(c.history).toEqual({ offAtFirst: true, hiddenWhileOff: true });
    expect(c.shownWhenOn).toBe(true);
    expect(c.always).toEqual(["automation_create", "library_open", "library_search", "watch_create"]);
  });

  it("keeps the system prompt within its budget", () => {
    expect(c.core).toBeLessThanOrEqual(LIMITS.core);
  });

  it("keeps every tool definition within its budget", () => {
    const over = c.specs.filter((s) => s.chars > LIMITS.tool).map((s) => `${s.name} ${s.chars}`);
    expect(over).toEqual([]);
    const overOnRequest = c.onDemand.filter((s) => s.chars > LIMITS.toolOnRequest).map((s) => `${s.name} ${s.chars}`);
    expect(overOnRequest).toEqual([]);
  });

  it("keeps every connection's instructions within budget", () => {
    const over = c.guides.filter((g) => g.chars > LIMITS.guide).map((g) => `${g.id} ${g.chars}`);
    expect(over).toEqual([]);
  });

  it("keeps a conversation's first prompt with one area within budget", () => {
    expect(c.perArea[0]!.chars).toBeLessThanOrEqual(LIMITS.oneArea);
  });

  it("keeps the whole first prompt within budget", () => {
    expect(c.total).toBeLessThanOrEqual(LIMITS.total);
  });
});
