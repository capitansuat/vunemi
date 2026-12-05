// A stand-in for Chrome started with --remote-debugging-pipe: commands arrive on fd 3,
// answers and events leave on fd 4, each message is JSON followed by a NUL byte.
import { createReadStream, createWriteStream } from "node:fs";

const input = createReadStream(null, { fd: 3 });
const output = createWriteStream(null, { fd: 4 });
const send = (msg) => output.write(JSON.stringify(msg) + "\0");
let buffer = "";

input.on("data", (chunk) => {
  buffer += chunk.toString("utf8");
  let end;
  while ((end = buffer.indexOf("\0")) !== -1) {
    const msg = JSON.parse(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    if (msg.method === "Browser.getVersion") send({ id: msg.id, result: { product: "FakeChrome/1" } });
    else if (msg.method === "Fail.me") send({ id: msg.id, error: { code: -32000, message: "it failed" } });
    else if (msg.method === "Target.setDiscoverTargets") {
      send({ id: msg.id, result: {} });
      send({ method: "Target.targetInfoChanged", params: { targetInfo: { targetId: "t1", type: "page", url: "https://example.com/" } } });
    } else if (msg.method === "Browser.close") {
      send({ id: msg.id, result: {} });
      output.end(() => process.exit(0));
    } else send({ id: msg.id, result: {} });
  }
});
