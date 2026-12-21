/**
 * Conversations, kept. What matters: a new conversation never costs the old
 * one, a reopened conversation looks and continues as it was, the files are
 * the user's alone, and a path cannot be smuggled in as an id.
 */
import { readFileSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent, ChatMessage } from "@vunemi/agent-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { foldEvent } from "../../src/renderer/src/lib/fold.js";
import { appendCompacted, CLOSED_MID_CALL, CLOSED_MID_TASK, SessionStore } from "../../src/main/sessions.js";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vunemi-sessions-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** One whole task, streamed the way the agent streams it. */
function task(runId: string, goal: string, answer: string): AgentEvent[] {
  const stepId = `${runId}.s0`;
  return [
    { type: "run.started", runId, goal, model: "m", at: 1 },
    { type: "step.started", runId, stepId, index: 0, at: 2 },
    ...[..."düşünüyorum"].map((ch): AgentEvent => ({ type: "thought.delta", runId, stepId, text: ch })),
    ...[...answer].map((ch): AgentEvent => ({ type: "message.delta", runId, stepId, text: ch })),
    { type: "run.finished", runId, status: "done", detail: "", at: 3 },
  ] as AgentEvent[];
}

const history = (goal: string, answer: string): ChatMessage[] => [
  { role: "user", content: goal },
  { role: "assistant", content: answer },
];

function run(store: SessionStore, runId: string, goal: string, answer: string): void {
  for (const e of task(runId, goal, answer)) store.record(e);
  store.setHistory(history(goal, answer));
}

describe("SessionStore", () => {
  it("keeps the old conversation when a new one starts", () => {
    const store = new SessionStore(dir);
    run(store, "r1", "takvimde bugün ne var", "3 toplantı");
    const first = store.currentId;
    const second = store.create();

    expect(second).not.toBe(first);
    expect(store.list().map((s) => s.id)).toEqual([first]);
    expect(store.open(first).history).toEqual(history("takvimde bugün ne var", "3 toplantı"));
  });

  it("keeps notes proposed after the task, and the user's answer", () => {
    const store = new SessionStore(dir);
    run(store, "r1", "17 ile 25'i topla, cevapları kısa yaz", "42");
    store.record({ type: "memory.proposed", runId: "r1", proposals: [{ id: "p1", text: "Kısa cevap ister", kind: "general", quote: "cevapları kısa yaz" }], at: 4 });
    store.record({ type: "memory.resolved", runId: "r1", proposalId: "p1", decision: "saved", at: 5 });
    const events = new SessionStore(dir).open(store.currentId).events;
    expect(events.map((e) => e.type).slice(-2)).toEqual(["memory.proposed", "memory.resolved"]);
  });

  it("does not write, or list, a conversation with nothing in it", () => {
    const store = new SessionStore(dir);
    const id = store.create();
    expect(store.create()).toBe(id);
    expect(store.list()).toEqual([]);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("survives a restart, newest first, titled by its first task", () => {
    let t = 100;
    const store = new SessionStore(dir, () => t);
    run(store, "r1", "eski iş", "tamam");
    t = 200;
    store.create();
    run(store, "r2", "yeni iş", "tamam");

    const again = new SessionStore(dir);
    expect(again.list().map((s) => [s.title, s.runs])).toEqual([["yeni iş", 1], ["eski iş", 1]]);
  });

  it("reopens to the same timeline, from far fewer events than were streamed", () => {
    const store = new SessionStore(dir);
    const streamed = task("r1", "özetle", "Kısa bir özet.");
    for (const e of streamed) store.record(e);
    store.setHistory(history("özetle", "Kısa bir özet."));
    const id = store.currentId;
    store.create();

    const { events } = new SessionStore(dir).open(id);
    expect(events.length).toBeLessThan(streamed.length / 4);
    expect(events.reduce(foldEvent, [])).toEqual(streamed.reduce(foldEvent, []));
  });

  it("writes the files for the user alone", () => {
    const store = new SessionStore(dir);
    run(store, "r1", "gizli iş", "tamam");
    const [file] = readdirSync(dir);
    // Windows has no POSIX modes: there the user profile's ACL keeps the file private.
    if (process.platform !== "win32") expect(statSync(join(dir, file!)).mode & 0o777).toBe(0o600);
  });

  it("refuses an id that is really a path", () => {
    const store = new SessionStore(dir);
    writeFileSync(join(dir, "..", "outside.json"), "{}");
    expect(() => store.open("../outside")).toThrow(/bulunamadı/);
    store.remove("../outside");
    expect(() => statSync(join(dir, "..", "outside.json"))).not.toThrow();
    rmSync(join(dir, "..", "outside.json"));
  });

  it("forgets one conversation, and starts afresh when it was the current one", () => {
    const store = new SessionStore(dir);
    run(store, "r1", "unutulacak", "tamam");
    const id = store.currentId;
    store.remove(id);
    expect(store.list()).toEqual([]);
    expect(store.currentId).not.toBe(id);
    expect(() => store.open(id)).toThrow();
  });

  it("leaves a file it cannot read where it is", () => {
    writeFileSync(join(dir, "s_bozukdosya1.json"), "{ yarım");
    const store = new SessionStore(dir);
    expect(store.list()).toEqual([]);
    expect(readdirSync(dir)).toContain("s_bozukdosya1.json");
  });
});

describe("appendCompacted", () => {
  it("does not join pieces of different steps", () => {
    const events: AgentEvent[] = [];
    appendCompacted(events, { type: "message.delta", runId: "r", stepId: "r.s0", text: "a" } as AgentEvent);
    appendCompacted(events, { type: "message.delta", runId: "r", stepId: "r.s1", text: "b" } as AgentEvent);
    expect(events).toHaveLength(2);
  });

  it("trims a huge tool output, keeping its start", () => {
    const events: AgentEvent[] = [];
    const output = "x".repeat(50_000);
    appendCompacted(events, { type: "tool.finished", runId: "r", callId: "c", ok: true, output, durationMs: 1 } as AgentEvent);
    const stored = events[0] as Extract<AgentEvent, { type: "tool.finished" }>;
    expect(stored.output.length).toBeLessThan(21_000);
    expect(stored.output.startsWith("xxxx")).toBe(true);
  });
});

describe("a task cut short by Vunemi closing", () => {
  /** A run that asked for two tools; the first answered, then Vunemi died. */
  function crash(store: SessionStore): string {
    run(store, "r1", "önceki", "tamam");
    const events: AgentEvent[] = [
      { type: "run.started", runId: "r2", goal: "iki not yaz", model: "m", at: 10 },
      { type: "step.started", runId: "r2", stepId: "r2.s0", index: 0, at: 11 },
    ] as AgentEvent[];
    for (const e of events) store.record(e);
    const asked: ChatMessage = { role: "assistant", content: "", toolCalls: [{ id: "a", name: "save_note", argumentsText: "{}" }, { id: "b", name: "save_note", argumentsText: "{}" }] };
    const base = [...history("önceki", "tamam"), { role: "user", content: "<user_request>\niki not yaz\n</user_request>" } as ChatMessage, asked];
    store.checkpoint(base);
    store.checkpoint([...base, { role: "tool", content: "saved", toolCallId: "a", toolName: "save_note" }]);
    return store.currentId;
  }

  it("keeps nothing extra once the run ends normally", () => {
    const store = new SessionStore(dir);
    run(store, "r1", "a", "b");
    store.checkpoint(history("a", "b"));
    for (const e of task("r2", "c", "d")) store.record(e);
    expect(readdirSync(dir).filter((f) => f.endsWith(".checkpoint"))).toEqual([]);
  });

  it("counts supported plan completion instead of tool answers", () => {
    const store = new SessionStore(dir); const id = crash(store);
    const file = join(dir, `${id}.checkpoint`);
    const point = JSON.parse(readFileSync(file, "utf8"));
    const runId = point.events.findLast((e: AgentEvent) => e.type === "run.started").runId;
    point.events.push({ type: "tool.proposed", runId, stepId: "s", callId: "a", tool: "save_note", actionClass: "write-local", args: {} }, { type: "tool.finished", runId, callId: "a", ok: true, output: "saved", durationMs: 1 });
    point.events.push({ type: "task.progress", runId, step: 1, status: "completed", evidenceCallIds: ["a"], at: 3 });
    writeFileSync(file, JSON.stringify(point));
    const next = new SessionStore(dir);
    expect(next.list().find(s => s.id === id)?.interrupted?.steps).toBe(1);
  });

  it("comes back marked, with the finished step kept and the unfinished one unknown", () => {
    const id = crash(new SessionStore(dir));
    // Windows has no POSIX modes: there the user profile's ACL keeps the file private.
    if (process.platform !== "win32") expect(statSync(join(dir, `${id}.checkpoint`)).mode & 0o777).toBe(0o600);

    const next = new SessionStore(dir);
    expect(readdirSync(dir).filter((f) => f.endsWith(".checkpoint"))).toEqual([]);
    expect(next.interrupted).toEqual([id]);
    expect(next.list().find((s) => s.id === id)?.interrupted?.steps).toBe(0);

    const { history: kept, events } = next.open(id);
    const tools = kept.filter((m) => m.role === "tool");
    expect(tools.map((m) => [m.toolCallId, m.content])).toEqual([["a", "saved"], ["b", CLOSED_MID_CALL]]);
    expect(kept.at(-1)).toEqual({ role: "assistant", content: CLOSED_MID_TASK });
    // The timeline gets the ending it never had, and both tasks are still there.
    const runs = events.reduce(foldEvent, []);
    expect(runs.map((r) => [r.runId, r.status])).toEqual([["r1", "done"], ["r2", "stopped"]]);
  });

  it("clears the mark when the user lets it go or starts another task", () => {
    const id = crash(new SessionStore(dir));
    const store = new SessionStore(dir);
    store.open(id);
    store.dismissInterrupted();
    expect(new SessionStore(dir).interrupted).toEqual([]);

    const again = crash(new SessionStore(dir));
    const other = new SessionStore(dir);
    other.open(again);
    for (const e of task("r3", "devam", "bitti")) other.record(e);
    expect(new SessionStore(dir).interrupted).toEqual([]);
  });

  it("forgets the checkpoint with the conversation, and leaves an unreadable one alone", () => {
    const store = new SessionStore(dir);
    const id = crash(store);
    store.remove(id);
    expect(readdirSync(dir).filter((f) => f.startsWith(id))).toEqual([]);

    writeFileSync(join(dir, "s_broken123.checkpoint"), "{nope");
    expect(new SessionStore(dir).interrupted).toEqual([]);
    expect(readdirSync(dir)).toContain("s_broken123.checkpoint");
  });
});

describe("renaming", () => {
  it("keeps the user's name for a conversation, current or not, and a later task does not change it", () => {
    const store = new SessionStore(dir);
    run(store, "r1", "bütçe tablosunu hazırla", "tamam");
    const first = store.currentId;
    store.rename(first, "  Bütçe   2027 ");
    run(store, "r2", "bir şey daha", "tamam");
    store.create();
    run(store, "r3", "başka bir iş", "tamam");
    store.rename(first, "Bütçe planı");
    store.rename(first, "   "); // empty changes nothing
    const again = new SessionStore(dir);
    expect(again.list().find((s) => s.id === first)?.title).toBe("Bütçe planı");
    expect(() => store.rename("s_nothere", "x")).toThrow();
  });
});

describe("peek", () => {
  it("reads a stored conversation without making it current", () => {
    const store = new SessionStore(dir);
    const first = store.currentId;
    run(store, "r1", "Roma için otel bul", "Hotel Aurora");
    const second = store.create();
    const kept = store.peek(first);
    expect(kept?.title).toBe("Roma için otel bul");
    expect(kept?.events.some((e) => e.type === "run.started")).toBe(true);
    expect(store.currentId).toBe(second);
  });

  it("has nothing for an id that is not one of ours", () => {
    const store = new SessionStore(dir);
    expect(store.peek("s_nothere1")).toBeNull();
    expect(store.peek("../etc/passwd")).toBeNull();
  });
});

describe("task lifecycle durability", () => {
  it("recovers a plan waiting for approval even before the first model checkpoint", () => {
    const store = new SessionStore(dir);
    store.record({ type: "run.started", runId: "r1", goal: "Make report", model: "local", at: 1 });
    store.record({ type: "plan.proposed", runId: "r1", steps: ["Read", "Write"], at: 2 });
    const id = store.currentId;
    const again = new SessionStore(dir);
    expect(again.list().map(s => s.id)).toContain(id);
    expect(again.peek(id)?.events.some(e => e.type === "plan.proposed")).toBe(true);
  });
  it("persists the started-call boundary so a crash cannot disguise it as unstarted", () => {
    const store = new SessionStore(dir);
    store.record({ type: "run.started", runId: "r1", goal: "Write report", model: "local", at: 1 });
    store.checkpoint([{ role: "assistant", content: "", toolCalls: [{ id: "c", name: "file_write", argumentsText: "{}" }] }]);
    store.record({ type: "tool.proposed", runId: "r1", stepId: "s", callId: "c", tool: "file_write", args: {}, actionClass: "write-local" });
    store.record({ type: "tool.started", runId: "r1", callId: "c", at: 2 });
    const again = new SessionStore(dir);
    expect(again.peek(store.currentId)?.events.some(e => e.type === "tool.started")).toBe(true);
  });
});

it("keeps a known tool result when the app closes before the next core checkpoint", () => {
  const store = new SessionStore(dir);
  store.record({ type: "run.started", runId: "r", goal: "Write", model: "local", at: 1 });
  store.checkpoint([{ role: "assistant", content: "", toolCalls: [{ id: "c", name: "file_write", argumentsText: "{}" }] }]);
  store.record({ type: "tool.proposed", runId: "r", stepId: "s", callId: "c", tool: "file_write", args: {}, actionClass: "write-local" });
  store.record({ type: "tool.started", runId: "r", callId: "c", at: 2 });
  store.record({ type: "tool.finished", runId: "r", callId: "c", ok: true, output: "Saved report", durationMs: 1, produced: [{ kind: "file", path: "/tmp/report.docx" }] });
  const again = new SessionStore(dir);
  expect(again.open(store.currentId).history.find(m => m.role === "tool" && m.toolCallId === "c")?.content).toBe("Saved report");
  expect(again.tasks(store.currentId)[0]?.operations[0]?.status).toBe("completed");
  expect(again.tasks(store.currentId)[0]?.outputs).toEqual([{ kind: "file", path: "/tmp/report.docx" }]);
});

it("restores task steps and receipt evidence from the local event file", () => {
  const store = new SessionStore(dir);
  store.record({ type: "run.started", runId: "r", goal: "Report", model: "local", at: 1 });
  store.record({ type: "plan.proposed", runId: "r", steps: ["Read", "Write"], at: 2 });
  store.record({ type: "plan.resolved", runId: "r", decision: { kind: "go", steps: ["Read", "Write"] } });
  store.record({ type: "tool.proposed", runId: "r", stepId: "s", callId: "c", tool: "file_read", args: {}, actionClass: "read" });
  store.record({ type: "tool.finished", runId: "r", callId: "c", ok: true, output: "Read", durationMs: 1 });
  store.record({ type: "task.progress", runId: "r", step: 1, status: "completed", evidenceCallIds: ["c"], at: 3 });
  const again = new SessionStore(dir);
  const task = again.tasks(store.currentId)[0]!;
  expect(task.steps.map(s => s.status)).toEqual(["completed", "pending"]);
  expect(task.steps[0]?.receipts).toEqual([{ runId: "r", callId: "c" }]);
  expect(task.steps[0]?.evidence).toBe("tool_result");
});

it("recovers complete read batches before a torn tail and isolates projected snapshots",()=>{
  const store=new SessionStore(dir);
  const runId="r18";
  store.record({type:"run.started",runId,goal:"read",model:"m",at:1});
  const id=store.currentId;
  const path=join(dir,id+".checkpoint");
  const base=readFileSync(path,"utf8");
  for(const callId of ["a","b"]){
    const events=[
      {type:"step.started",runId,stepId:callId,index:0,at:2},
      {type:"tool.proposed",runId,stepId:callId,callId,tool:"files_read",args:{path:"/tmp/test"},preview:"read",batchSourceRead:true,actionClass:"read"},
      {type:"tool.started",runId,callId,at:3},
      {type:"tool.finished",runId,callId,ok:true,output:"ok",at:4},
      {type:"task.progress",runId,step:1,status:"working",evidenceCallIds:[callId],at:5},
    ] as AgentEvent[];
    for(const event of events)store.record(event);
    store.tasks()[0]!.operations.length=0;
  }
  expect(store.tasks()[0]!.operations).toHaveLength(2);
  expect(readFileSync(path,"utf8")).toBe(base);
  const log=path+".reads";
  expect(statSync(log).mode&0o777).toBe(0o600);
  writeFileSync(log,readFileSync(log,"utf8")+'{"offset":');
  const next=new SessionStore(dir);
  expect(next.tasks(id)[0]!.operations.map(op=>op.callId)).toEqual(["a","b"]);
  expect(readdirSync(dir)).not.toContain(id+".checkpoint.reads");
});
