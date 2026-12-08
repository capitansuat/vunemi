import { describe, expect, it } from "vitest";
import { CdpBrowserBackend } from "../src/backend.js";
import { CdpConnection, type SocketLike } from "../src/cdp.js";
function fixture() {
  const sent: any[] = [];
  let receive!: (event: { data: unknown }) => void;
  const socket: SocketLike = {
    addEventListener: ((type: string, listener: any) => { if (type === "message") receive = listener; }) as SocketLike["addEventListener"],
    send(data) { const message = JSON.parse(data); sent.push(message); receive({ data: JSON.stringify({ id: message.id, result: { targetId: "new-target" } }) }); },
    close() {},
  };
  return { backend: new CdpBrowserBackend(new CdpConnection(socket)), sent };
}
describe("backend background targets", () => {
  it("passes explicit background creation to CDP without activation/navigation", async () => {
    const f = fixture(); expect(await f.backend.openTab("https://research.example/", { background: true })).toBe("new-target");
    expect(f.sent.map(({ method, params }) => ({ method, params }))).toEqual([{ method: "Target.createTarget", params: { url: "https://research.example/", background: true } }]);
  });
  it("retains default foreground creation and explicit foreground selection", async () => {
    const f = fixture(); await f.backend.openTab("https://user.example/"); await f.backend.openTab("https://user.example/next", { background: false });
    expect(f.sent.map(({ params }) => params)).toEqual([{ url: "https://user.example/" }, { url: "https://user.example/next", background: false }]);
  });
});
