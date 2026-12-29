import { beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { tasksFromEvents, type AgentEvent } from "@vunemi/agent-core";
import { LOCALES, setLocale, t } from "@vunemi/i18n";
import { useStore } from "../../src/renderer/src/store.js";
import { Turn } from "../../src/renderer/src/components/Turn.js";
import { foldEvent, type RunView } from "../../src/renderer/src/lib/fold.js";
import { TaskSummary } from "../../src/renderer/src/components/TaskSummary.js";
vi.hoisted(() => { vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} }); });
const events: AgentEvent[] = [
  { type: "run.started", runId: "r", goal: "Rapor hazırla", model: "local", at: 1 },
  { type: "plan.proposed", runId: "r", steps: ["Verileri oku", "Raporu yaz"], at: 2 },
  { type: "plan.resolved", runId: "r", decision: { kind: "go", steps: ["Verileri oku", "Raporu yaz"] } },
  { type: "tool.proposed", runId: "r", stepId: "s", callId: "c", tool: "file_read", actionClass: "read", args: {} },
];
beforeEach(() => { setLocale("tr"); useStore.setState({ runs: [], running: false, sessions: { current: "s_one", sessions: [], projects: [] } }); });

it("projects live task state independently of streamed text", () => {
  for (const event of events) useStore.getState().ingest(event);
  expect(useStore.getState().tasks?.[0]?.steps.map(s => s.title)).toEqual(["Verileri oku", "Raporu yaz"]);
  const tasks = useStore.getState().tasks;
  useStore.getState().ingest({ type: "message.delta", runId: "r", stepId: "s", text: "Bakıyorum" });
  expect(useStore.getState().tasks).toBe(tasks);
  useStore.getState().ingest({ type: "approval.required", runId: "r", stepId: "s", callId: "c", tool: "file_read", actionClass: "read", args: {}, reason: "İzin" });
  expect(useStore.getState().tasks?.[0]?.status).toBe("waiting_approval");
});
it("reconstructs tasks when reopening a legacy session without a tasks snapshot", async () => {
  vi.stubGlobal("window", { vunemi: { openSession: async () => ({ current: "s_two", sessions: [], projects: [], events }) } });
  await useStore.getState().openSession("s_two");
  expect(useStore.getState().tasks?.[0]?.goal).toBe("Rapor hazırla");
  expect(useStore.getState().tasks?.[0]?.steps).toHaveLength(2);
  vi.unstubAllGlobals();
});
it("clears the previous task when a different conversation becomes current", () => {
  for (const event of events) useStore.getState().ingest(event);
  useStore.getState().setSessions({ current: "s_other", sessions: [], projects: [] });
  expect(useStore.getState().tasks).toEqual([]);
});
it("renders waiting state and remaining steps instead of a false completion claim", () => {
  const task = tasksFromEvents([...events, { type: "approval.required", runId: "r", stepId: "s", callId: "c", tool: "file_read", actionClass: "read", args: {}, reason: "İzin" }])[0]!;
  const html = renderToStaticMarkup(<TaskSummary task={task} artefacts={[]} />);
  expect(html).toContain("Onay bekliyor"); expect(html).toContain("Verileri oku"); expect(html).toContain("Raporu yaz");
  expect(html).not.toContain("Adımlar tamamlandı");
});
it("shows produced files with registered actions and disables missing-file opening", () => {
  const task = tasksFromEvents([...events, { type: "tool.finished", runId: "r", callId: "c", ok: true, output: "saved", produced: [{ kind: "file", path: "/tmp/rapor.docx" }], durationMs: 1 }])[0]!;
  const html = renderToStaticMarkup(<TaskSummary task={task} artefacts={[{ id: "c:0", at: 1, goal: task.goal, item: task.outputs[0]!, missing: true, canOpen: false, canReveal: false, canPreview: false, canUndo: false }]} />);
  expect(html).toContain("rapor.docx"); expect(html).toContain("Dosya bulunamadı");
  expect(html).not.toContain("/tmp/rapor.docx"); expect(html).not.toContain(">Aç<");
});

it("shows a produced file once in the task summary instead of repeating it on the tool row", () => {
  const full: AgentEvent[] = [...events.slice(0, 3), { type: "step.started", runId: "r", stepId: "s", index: 0, at: 3 }, events[3]!, { type: "tool.finished", runId: "r", callId: "c", ok: true, output: "Saved", produced: [{ kind: "file", path: "/tmp/rapor.docx" }], durationMs: 1 }, { type: "run.finished", runId: "r", status: "done", detail: "Done", at: 4 }];
  const run = full.reduce(foldEvent, [] as RunView[])[0]!;
  const html = renderToStaticMarkup(<Turn run={run} task={tasksFromEvents(full)[0]!} />);
  expect(html.match(/>rapor\.docx</g)).toHaveLength(1);
});

it("does not present a working animation while the task is blocked on approval", () => {
  const task = tasksFromEvents([...events, { type: "task.progress", runId: "r", step: 1, status: "working", evidenceCallIds: [], at: 3 }, { type: "approval.required", runId: "r", stepId: "s", callId: "c", tool: "file_read", actionClass: "read", args: {}, reason: "İzin" }])[0]!;
  const html = renderToStaticMarkup(<TaskSummary task={task} artefacts={[]} />);
  expect(html).toContain("Onay bekliyor");
  expect(html).not.toContain('aria-label="Çalışıyor"');
});

it('browser source attribution in a completed turn is bounded plaintext, never a navigation link',()=>{
 const title='<b>Page</b>'+ 'x'.repeat(400),url='https://example.com/'+ 'y'.repeat(2500);
 const quote={version:1 as const,kind:'browser' as const,selectionId:'selection',sessionId:'s_one',title,url,text:'<script>selected</script>'};
 const list=foldEvent([],{type:'run.started',runId:'browser-quote',goal:'Explain it',model:'local',at:1,quotedSource:quote});
 const run=foldEvent(list,{type:'run.finished',runId:'browser-quote',status:'done',detail:'',at:2})[0]!;
 const html=renderToStaticMarkup(<Turn run={run}/>),source=html.match(/<div data-browser-quote-source=""[^>]*>([\s\S]*?)<\/div>/)?.[1];
 expect(source).toBeDefined();expect(source).toContain('&lt;b&gt;Page&lt;/b&gt;');expect(source).not.toContain('x'.repeat(301));
 expect(source).toContain(url.slice(0,2048));expect(source).not.toContain(url.slice(0,2049));expect(source).not.toContain('<a');
 expect(html).toContain('&lt;script&gt;selected&lt;/script&gt;');
});

for (const {code} of LOCALES) it(`renders evidence and response checks separately in ${code}`, () => {
  setLocale(code);
  const task = tasksFromEvents([
    { type: "run.started", runId: "r", goal: "JSON only", at: 1, model: "local" },
    ...events.slice(1),
    { type: "tool.finished", runId: "r", callId: "c", ok: true, output: "ok", durationMs: 1 },
    { type: "run.finished", runId: "r", status: "done", detail: "oops", at: 3 },
  ])[0]!;
  const html = renderToStaticMarkup(<TaskSummary task={task} artefacts={[]} />);
  for (const key of ["completed", "plan", "invalid", "unrated"] as const) {
    const label = t(`chatTask.quality.${key}`);
    expect(label).not.toContain("chatTask.");
    expect(html).toContain(label);
  }
  expect(html).toContain("0/2");
  expect(renderToStaticMarkup(<TaskSummary task={{...task,quality:undefined}} artefacts={[]} />))
    .not.toContain(t("chatTask.quality.unrated"));
});

it("shows a compact format check only for explicitly constrained chat", () => {
  const render = (goal: string) => {
    const task = tasksFromEvents([
      {type:"run.started", runId:"chat", goal, model:"local", at:1},
      {type:"run.finished", runId:"chat", status:"done", detail:"- A\n- B", at:2},
    ])[0]!;
    return renderToStaticMarkup(<TaskSummary task={task} artefacts={[]} />);
  };
  expect(render("3 maddeyle özetle")).toContain("2/3");
  expect(render("Merhaba")).not.toContain("<details");
});

for (const {code} of LOCALES) it(`shows the conversation owner and actual worker calls in ${code}`, () => {
  setLocale(code);
  const task = tasksFromEvents([...events, {
    type:"run.finished",runId:"r",status:"done",detail:"ok",at:5,
    modelRoles:{primary:"large-model",workers:[{model:"small-model",calls:2}]},
  }])[0]!;
  const html = renderToStaticMarkup(<TaskSummary task={task} artefacts={[]} />);
  for (const key of ["primary","worker","calls"] as const) {
    const label=t(`chatTask.models.${key}`);
    expect(label).not.toContain("chatTask.");
    expect(html).toContain(label);
  }
  expect(html).toContain("large-model");
  expect(html).toContain("small-model");
  expect(html).toContain(t("chatTask.models.calls")+" 2");
  expect(renderToStaticMarkup(<TaskSummary task={{...task,modelRoles:undefined}} artefacts={[]} />))
    .not.toContain(t("chatTask.models.worker"));
});

for (const {code} of LOCALES) it(`shows the localized switch command and model change in ${code}`,()=>{
  setLocale(code);
  const prior:AgentEvent[]=[...events,{type:"run.finished",runId:"r",status:"failed",detail:"",at:3}];
  const task=tasksFromEvents(prior)[0]!;
  expect(renderToStaticMarkup(<TaskSummary task={task} artefacts={[]} />)).toContain(t("chatTask.switchModel.command"));
  const next=tasksFromEvents([...prior,{type:"run.started",runId:"next",taskId:"r",model:"vunemi:other",at:4,goal:t("chatTask.switchModel.command")}])[0]!;
  const html=renderToStaticMarkup(<TaskSummary task={next} artefacts={[]} />);
  expect(html).toContain(t("chatTask.switchModel.label"));
  expect(html).toContain("vunemi:other");
  expect(html).not.toContain(t("chatTask.switchModel.command"));
});
