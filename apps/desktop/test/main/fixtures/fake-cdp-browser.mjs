// A stand-in for Chrome started with --remote-debugging-pipe: commands arrive on fd 3,
// answers and events leave on fd 4, each message is JSON followed by a NUL byte.
import { Socket } from "node:net";

// Sockets, not fs streams: a blocking fs read on a pipe keeps the process from exiting.
const input = new Socket({ fd: 3, readable: true, writable: false });
const output = new Socket({ fd: 4, readable: false, writable: true });
const send = (msg) => output.write(JSON.stringify(msg) + "\0");
let buffer = "";

input.on("data", (chunk) => {
  buffer += chunk.toString("utf8");
  let end;
  while ((end = buffer.indexOf("\0")) !== -1) {
    const msg = JSON.parse(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    if (msg.method === "Browser.getVersion") send({ id: msg.id, result: { product: "FakeChrome/1" } });
    else if (msg.method === "Storage.getCookies") send({ id: msg.id, result: { cookies: [{ name: "sid", value: "invented", domain: ".shop.example", path: "/", expires: 1900000000, httpOnly: true, secure: true, session: false, sameSite: "Lax" }] } });
    else if (msg.method === "Fail.me") send({ id: msg.id, error: { code: -32000, message: "it failed" } });
    else if (msg.method === "Target.setDiscoverTargets") {
      send({ id: msg.id, result: {} });
      send({ method: "Target.targetInfoChanged", params: { targetInfo: { targetId: "t1", type: "page", url: "https://example.com/" } } });
    } else if (msg.method === "Browser.close") {
      send({ id: msg.id, result: {} });
      setTimeout(() => process.exit(0), 20);
    } else send({ id: msg.id, result: {} });
  }
});
