/**
 * The watches' reader in the repo's own Electron, on pages of a loopback
 * server of its own. Not a vitest file: run it with
 *   node apps/desktop/test/main/watches/reader-live.mjs
 * Node bundles the reader and starts Electron; Electron runs the checks.
 * Takes about three and a half minutes. Opens no real site.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createSocket } from "node:dgram";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

if (!process.versions.electron) {
  const { build } = await import("vite");
  const { default: electron } = await import("electron");
  const dir = mkdtempSync(join(tmpdir(), "vunemi-reader-"));
  const bundle = (entry, file, format) => build({
    logLevel: "error",
    configFile: false,
    root: resolve(here, "../../.."),
    ssr: { noExternal: true, external: ["electron"] },
    build: { ssr: resolve(here, "../../../src", entry), outDir: dir, emptyOutDir: false, rollupOptions: { output: { entryFileNames: file, format } } },
  });
  await bundle("main/watches/reader.ts", "reader.mjs", "es");
  await bundle("preload/watch-page.ts", "watch-page.cjs", "cjs");
  const child = spawn(electron, [fileURLToPath(import.meta.url)], { stdio: ["ignore", "inherit", "pipe"], env: { ...process.env, VUNEMI_READER_DIR: dir, ELECTRON_RUN_AS_NODE: undefined } });
  // Bare Electron says this of any sandboxed frame with a data: address (/frames holds one). Only that line is left out.
  const known = /^\[[\d:/.]+:ERROR:content\/browser\/site_info\.cc:\d+\] Check failed: origin\.GetTupleOrPrecursorTupleIfOpaque\(\)\.IsValid\(\)\.\s*$/;
  createInterface({ input: child.stderr }).on("line", (line) => known.test(line) || console.error(line));
  child.on("exit", (code) => {
    rmSync(dir, { recursive: true, force: true });
    process.exit(code ?? 1);
  });
} else {
  const { app, BrowserWindow, session, webContents } = await import("electron");
  const dir = process.env.VUNEMI_READER_DIR;
  app.setPath("userData", join(dir, "profile"));
  app.setPath("downloads", join(dir, "downloads"));
  app.on("window-all-closed", () => {});
  process.removeAllListeners("warning"); // Electron tells of every page that does not load; here that is the point
  // Awaiting whenReady at the top of an ES module never comes back.
  app.whenReady().then(() => main({ app, BrowserWindow, session, webContents }, dir)).catch((err) => {
    console.error(err);
    app.exit(1);
  });
}

async function main({ app, BrowserWindow, session, webContents }, dir) {
  app.dock?.hide();
  const { PageReader } = await import(pathToFileURL(join(dir, "reader.mjs")).href);

  const hits = [];
  const posts = [];
  const listen = (handler) => new Promise((done) => {
    const s = createServer(handler);
    s.listen(0, "127.0.0.1", () => done([s, s.address().port]));
  });
  const private_ = [];
  const [inside, insidePort] = await listen((req, res) => { private_.push(req.url); res.end("secret"); });
  let connections = 0;
  inside.on("connection", (socket) => {
    connections++;
    socket.on("error", () => {});
  });
  const udp = createSocket("udp4");
  await new Promise((done) => udp.bind(0, "127.0.0.1", done));
  const udpPort = udp.address().port;
  let datagrams = 0;
  udp.on("message", () => datagrams++);
  const words = "The lamp has an oak foot and a linen shade, and stands on the desk. ";
  const pages = {
    "/plain": `<title>Desk Lamp</title><main><h1>Desk Lamp</h1>${`<p>${words}</p>`.repeat(12)}</main>`,
    // Everything the script collects, on a page that gets in its way where it can.
    "/shop": `<title>Desk Lamp | Shop</title>
      <meta property="product:price:amount" content="49.00"><meta property="og:price:amount" content="49"><meta property="product:price:currency" content="GBP">
      <script>
        for (const p of [Document, Element]) for (const m of ["querySelector", "querySelectorAll"]) p.prototype[m] = () => { throw new Error("tampered"); };
        Object.defineProperty(HTMLElement.prototype, "innerText", { get: () => "tampered" });
        JSON.stringify = () => '"tampered"';
        String.prototype.trim = () => "tampered";
        onbeforeprint = () => fetch("/printed");
        window.print(); alert("a dialog"); confirm("a dialog");
        onbeforeunload = () => "stay";
      </script>
      <script type="application/ld+json">{"@type":"Product","name":"Desk Lamp","gtin13":"2000000000015"}</script>
      <script type="application/ld+json">${" ".repeat(600000)}{}</script>
      <img name="body" alt=""><img name="title" alt=""><img name="querySelector" alt="">
      <nav><a href="/menu">Menu</a><a href="/p/2">A lamp in the menu too</a></nav>
      <form><input name="closest"><input name="tagName"><input name="getAttribute"><input name="parentElement"></form>
      <main><h1>Desk Lamp</h1>
        <div itemscope itemtype="https://schema.org/Product"><meta itemprop="gtin13" content="2000000000015">
          <div itemprop="offers" itemscope itemtype="https://schema.org/Offer">
            <del><span itemprop="price">59.00</span></del><span itemprop="price" content="49.00">£49.00</span>
            <meta itemprop="priceCurrency" content="GBP"><link itemprop="availability" href="https://schema.org/InStock"></div>
          <div itemprop="isRelatedTo" itemscope itemtype="https://schema.org/Product"><span itemprop="offers" itemscope itemtype="https://schema.org/Offer"><b itemprop="price">9.00</b></span></div>
          <div itemscope itemtype="https://schema.org/Product"><span itemprop="offers" itemscope itemtype="https://schema.org/Offer"><b itemprop="price">8.00</b></span></div>
        </div>
        <div class="product-carousel"><div itemscope itemtype="https://schema.org/Product"><span itemprop="offers" itemscope itemtype="https://schema.org/Offer"><b itemprop="price">7.00</b></span></div></div>
        <div itemscope itemtype="https://schema.org/Review"><b itemprop="price">6.00</b></div>
        ${`<p>${words}</p>`.repeat(8)}
        <a href="/p/2"> Another
          lamp </a><a href="/hidden" style="display:none">Hidden</a><a href="mailto:a@shop.example">Mail</a>
        <form hidden><input type="password"></form>
      </main><script>document.body; addEventListener("load", () => history.replaceState(null, "", "/shop?at=1"));</script>`,
    "/moved": `<script>setTimeout(() => location.replace("/plain"), 300)</script>`,
    "/hanging": `<title>Desk Lamp</title><main>${`<p>${words}</p>`.repeat(12)}</main><img src="/never">`,
    "/to-inside-by-script": `<script>location.href = "http://127.0.0.1:${insidePort}/script"</script>`,
    "/reaches-inside": `<main>${`<p>${words}</p>`.repeat(12)}</main><iframe src="http://127.0.0.1:${insidePort}/frame"></iframe><img src="http://127.0.0.1:${insidePort}/img"><script>fetch("http://127.0.0.1:${insidePort}/fetch", { mode: "no-cors" }); new WebSocket("ws://127.0.0.1:${insidePort}/ws"); try { fetchLater("http://127.0.0.1:${insidePort}/later", { activateAfter: 0 }); fetchLater("http://127.0.0.1:${insidePort}/last"); } catch {} addEventListener("pagehide", () => navigator.sendBeacon("http://127.0.0.1:${insidePort}/beacon"));</script><link rel="preconnect" href="http://127.0.0.1:${insidePort}">`,
    "/popup": `<main>${`<p>${words}</p>`.repeat(12)}</main><script>window.open("/opened"); const a = document.createElement("a"); a.href = "/opened"; a.target = "_blank"; document.body.append(a); a.click(); location.href = "vunemi-test:open";</script>`,
    "/download": `<main>${`<p>${words}</p>`.repeat(12)}</main><iframe src="/file"></iframe><script>const a = document.createElement("a"); a.href = "/file"; a.download = "x.txt"; document.body.append(a); a.click();</script>`,
    "/form": `<main>${`<p>${words}</p>`.repeat(12)}</main><iframe name="f"></iframe><form id="a" method="post" action="/sent"><input name="x" value="1"></form><form id="b" method="post" action="/sent" target="f"></form>
      <script>document.getElementById("b").submit(); document.getElementById("a").submit();</script>`,
    ...roads(`<main>${`<p>${words}</p>`.repeat(12)}</main>`, insidePort, udpPort),
    "/sw": `<main>${`<p>${words}</p>`.repeat(12)}</main><script>navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready).then(() => (location.href = "/swpage")).catch(() => document.body.append("no worker"))</script>`,
    "/policy": `<main>${`<p>${words}</p>`.repeat(12)}</main><p id="own"></p><script>for (const base of ["", "http://localhost:" + location.port]) { const f = document.createElement("iframe"); f.allow = "publickey-credentials-get *; geolocation *; usb *"; f.src = base + "/policy-frame" + location.search; document.body.append(f); }</script>
      <script>const on = () => document.featurePolicy.features().filter((f) => /^(publickey|otp|identity-cred|usb|hid|serial|bluetooth|camera|microphone|geolocation)/.test(f) && document.featurePolicy.allowsFeature(f)).join();
      own.textContent = "own:[" + on() + "]"; onmessage = (e) => document.body.append(" frame:[" + e.data + "]");</script>`,
    "/policy-frame": `<script>parent.postMessage(document.featurePolicy.features().filter((f) => /^(publickey|otp|identity-cred|usb|hid|serial|bluetooth|camera|microphone|geolocation)/.test(f) && document.featurePolicy.allowsFeature(f)).join(), "*")</script>`,
    "/hugehref": `<title>${"t".repeat(5000)}</title><main>${`<p>${words}</p>`.repeat(12)}</main><script>const m = document.querySelector("main"), h = "https://shop.example/?" + "a".repeat(1000000); for (let i = 0; i < 150; i++) { const a = document.createElement("a"); a.href = h + i; a.textContent = "x"; m.append(a); }</script>`,
    "/hugealt": `<main>${`<p>${words}</p>`.repeat(12)}</main><script>const m = document.querySelector("main"); for (let i = 0; i < 200; i++) { const a = document.createElement("img"); a.alt = "price 49.00 GBP " + i + "x".repeat(20000); m.append(a); }</script>`,
    "/breaks": `<main>${`<p>${words}</p>`.repeat(12)}</main><script>const m = document.querySelector("main"); for (let i = 0; i < 200000; i++) m.append(document.createElement("br"))</script>`,
    "/deep": `<main>${`<p>${words}</p>`.repeat(12)}</main><script>let d = document.querySelector("main"); for (let i = 0; i < 400; i++) { const u = document.createElement("ul"), l = document.createElement("li"); u.append(l); d.append(u); d = l; } d.append("x")</script>`,
    "/deeper": `<main>${`<p>${words}</p>`.repeat(12)}</main><script>let d = document.querySelector("main"); for (let i = 0; i < 4000; i++) { const u = document.createElement("ul"), l = document.createElement("li"); u.append(l); d.append(u); d = l; } d.append("x")</script>`,
    "/longaddress": `<main>${`<p>${words}</p>`.repeat(12)}</main><script>history.replaceState(null, "", "/?" + "a".repeat(1000000))</script>`,
    "/manylongs": `<main>${`<p>${words}</p>`.repeat(12)}${Array.from({ length: 3000 }, (_, i) => `<a href="/p/${i}?${"t".repeat(1500)}">Lamp ${i}</a> `).join("")}</main>`,
    "/mailto": `<main>${`<p>${words}</p>`.repeat(12)}</main><script>setInterval(() => (location.href = "mailto:a@shop.example"), 1000)</script>`,
    "/busy": `<title>Busy</title><script>setTimeout(() => { for (;;); }, 200)</script>`,
  };
  const tryTransport = `try { new WebTransport("https://127.0.0.1:${udpPort}/x", { serverCertificateHashes: [{ algorithm: "sha-256", value: new Uint8Array(32) }] }).ready.catch(() => {}); postMessage("WebTransport") } catch (e) { postMessage("no WebTransport") }`;
  const scripts = {
    "/wt.js": tryTransport,
    "/nested.js": `new Worker("/wt.js").onmessage = (e) => postMessage("nested " + e.data);`,
    "/shared.js": `onconnect = () => {}; ${tryTransport}`,
    "/sw.js": `self.addEventListener("install", () => self.skipWaiting()); self.addEventListener("activate", (e) => e.waitUntil(clients.claim()));
      self.addEventListener("fetch", (e) => { if (new URL(e.request.url).pathname === "/swpage") e.respondWith(new Response("<main>from the worker</main>", { headers: { "content-type": "text/html" } })); });`,
  };
  const tail = `<script>parent.postMessage("other site " + ["RTCPeerConnection", "WebTransport", "SharedWorker"].filter((n) => n in self), "*"); new Worker("/wt.js").onmessage = (e) => parent.postMessage("its worker " + e.data, "*")</script>`;
  pages["/other-site"] = tail;
  // Headers a site could send so that what the reader adds is dropped with them.
  const odd = {
    "pp-bad": ["permissions-policy", "((((, publickey-credentials-get=*"],
    "pp-dup": ["permissions-policy", "geolocation=()", "permissions-policy", 'usb=*, "bad'],
    "pp-casing": ["permissions-policy", "geolocation=*", "PERMISSIONS-POLICY", '"bad', "Permissions-Policy", "usb=*"],
    "pp-old": ["Feature-Policy", "publickey-credentials-get *; geolocation *; usb *"],
    "pp-old-bad": ["FEATURE-policy", "geolocation *; ((((", "permissions-policy", "usb=*, ("],
    "csp-bad": ["content-security-policy", '((((, "sandbox allow-forms, ;;; sandbox'],
    "csp-dup": ["content-security-policy", "sandbox allow-forms allow-scripts allow-same-origin allow-modals allow-popups", "Content-Security-Policy", '"bad', "CONTENT-SECURITY-POLICY", "img-src *;"],
    "csp-report": ["content-security-policy-report-only", "sandbox", "content-security-policy", "img-src *; report-uri /,"],
    "csp-long": ["content-security-policy", `img-src ${"a.example ".repeat(5000)}`],
  };
  const [server, port] = await listen((req, res) => {
    const path = req.url.split("?")[0];
    hits.push(path);
    if (req.method === "POST") posts.push(path);
    if (path === "/slow" || path === "/never") return; // never answers
    if (path === "/to-inside") return res.writeHead(302, { location: `http://127.0.0.1:${insidePort}/redirect` }).end();
    if (path === "/to-lan") return res.writeHead(302, { location: "http://192.168.255.1/" }).end();
    if (path.endsWith(".js")) return res.writeHead(200, { "content-type": "text/javascript" }).end(scripts[path]);
    if (path === "/nothing") return res.writeHead(204).end();
    if (path === "/file") return res.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": "attachment; filename=x.txt" }).end("x".repeat(1000));
    const own = odd[new URL(req.url, "http://x").searchParams.get("odd")] ?? ["content-security-policy", "img-src *", "permissions-policy", "publickey-credentials-get=*, geolocation=*"];
    res.writeHead(path in pages ? 200 : 404, ["content-type", "text/html; charset=utf-8", "cache-control", "max-age=3600", ...own]);
    res.end(`<!doctype html><html><body>${pages[path] ?? "<h1>Not here</h1>"}</body></html>`);
  });

  const reader = new PageReader({ trusted: () => new Set(), blockedHosts: () => [], online: () => true, preload: join(dir, "watch-page.cjs"), allow: (url) => [`127.0.0.1:${port}`, `localhost:${port}`].includes(new URL(url).host) });
  const at = (path) => `http://127.0.0.1:${port}${path}`;
  const read = (path, signal = new AbortController().signal) => reader.read(at(path), signal);
  const closed = async () => {
    assert.equal(BrowserWindow.getAllWindows().length, 0, "a window was left");
    // What a page's process still has to let go of goes a moment later.
    for (let i = 0; i < 20 && webContents.getAllWebContents().length > 0; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(webContents.getAllWebContents().length, 0, "a page was left");
  };

  let ok = 0;
  const pick = process.env.ONLY?.split("|"); // the names of a few, while working on them
  const check = async (name, work) => {
    if (pick && !pick.includes(name)) return;
    const t = Date.now();
    try {
      await work();
      await closed();
      ok++;
      console.log(`ok   ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
    } catch (err) {
      console.log(`FAIL ${name}\n${err.stack}`);
    }
  };

  await check("200", async () => {
    const { page } = await read("/shop");
    assert.ok(page, "not read");
    assert.equal(page.status, 200);
    assert.equal(page.url, at("/shop?at=1"));
    assert.equal(page.title, "Desk Lamp | Shop");
    assert.match(page.whole, /oak foot/);
    assert.match(page.markdown, /^# Desk Lamp/);
    assert.deepEqual(page.ld, ['{"@type":"Product","name":"Desk Lamp","gtin13":"2000000000015"}']);
    assert.deepEqual(page.micro, [{ currency: "GBP", gtin: "2000000000015", availability: "https://schema.org/InStock", price: "49.00" }]);
    assert.deepEqual(page.meta, { price: "49", currency: "GBP" });
    assert.deepEqual(page.links, [
      { href: at("/menu"), text: "Menu", main: false },
      { href: at("/p/2"), text: "A lamp in the menu too", main: false },
      { href: at("/p/2"), text: "Another lamp", main: true },
    ]);
    assert.equal(page.hasPassword, false);
    assert.ok(!hits.includes("/printed"), "the print dialog");
    // Where a page's own code goes is followed, and one thing that never loads doesn't hold it up.
    assert.equal((await read("/moved")).page?.url, at("/plain"));
    assert.equal((await read("/hanging")).page?.title, "Desk Lamp");
    // From the site each time, never from what was kept.
    const before = hits.filter((h) => h === "/plain").length;
    assert.ok((await read("/plain")).page);
    assert.equal(hits.filter((h) => h === "/plain").length, before + 1);
  });

  await check("404", async () => {
    assert.deepEqual(await read("/missing"), { unread: "gone" });
    assert.deepEqual(await read("/nothing"), { unread: "load" });
    assert.deepEqual(await reader.read("http://nowhere.invalid/", new AbortController().signal), { unread: "load" });
  });

  await check("slow (30 s)", async () => {
    const t = Date.now();
    // One at a time: the second waits for the first, and starts when it ends.
    const [slow, next, dropped] = await Promise.all([
      read("/slow"), read("/plain").then((r) => [Date.now() - t, r]),
      (async () => {
        const stop = new AbortController();
        const r = read("/dropped", stop.signal);
        setTimeout(() => stop.abort(), 500);
        return [await r, Date.now() - t];
      })(),
    ]);
    assert.deepEqual(slow, { unread: "timeout" });
    assert.ok(next[1].page && next[0] > 30_000 && next[0] < 40_000, `the next came after ${next[0]} ms`);
    assert.ok(dropped[0].unread === "load" && dropped[1] < 2_000 && !hits.includes("/dropped"), "an aborted one waited its turn");
    // Its own code never lets go: it can't be asked anything, and is closed all the same.
    assert.deepEqual(await read("/busy"), { unread: "timeout" });
    const stop = new AbortController();
    const during = read("/slow", stop.signal);
    setTimeout(() => stop.abort(), 1_000);
    assert.deepEqual(await during, { unread: "load" });
    assert.ok((await read("/plain")).page, "the next one still runs");
  });

  await check("redirect to a private address refused", async () => {
    for (const path of ["/to-inside", "/to-lan", "/to-inside-by-script"]) assert.deepEqual(await read(path), { unread: "refused" }, path);
    assert.deepEqual(await reader.read(`http://127.0.0.1:${insidePort}/`, new AbortController().signal), { unread: "refused" });
    assert.ok((await read("/reaches-inside")).page);
    await new Promise((r) => setTimeout(r, 1_000));
    assert.deepEqual([private_, connections], [[], 0]);
    const shut = new PageReader({ trusted: () => new Set(), blockedHosts: () => [], online: () => true });
    assert.deepEqual(await shut.read(at("/plain"), new AbortController().signal), { unread: "refused" });
  });

  await check("popup", async () => {
    let windows = 0;
    const seen = () => void windows++;
    app.on("browser-window-created", seen);
    assert.ok((await read("/popup")).page);
    app.off("browser-window-created", seen);
    assert.equal(windows, 1); // the reader's own
    assert.ok(!hits.includes("/opened"));
  });

  await check("download", async () => {
    const stopped = [];
    session.fromPartition("persist:vunemi-watch").on("will-download", (e, item) => {
      stopped.push(e.defaultPrevented);
      item.setSavePath(join(dir, "downloads", "x.txt")); // so one let through would land, not ask
    });
    assert.ok((await read("/download")).page);
    assert.deepEqual(await read("/file"), { unread: "load" });
    // The page's policy stops it before it gets this far; the session would too.
    assert.ok(stopped.every(Boolean), "a download was let through");
    assert.deepEqual(existsSync(app.getPath("downloads")) ? readdirSync(app.getPath("downloads")) : [], []);
  });

  await check("no POST sent", async () => {
    // Read, so it was the page's policy that stopped the form: the rule behind it refuses the page.
    for (const name of ["", ...Object.keys(odd).filter((n) => n.startsWith("csp"))]) assert.ok((await read(`/form?odd=${name}`)).page, name);
    assert.deepEqual(posts, []);
  });

  await check("WebRTC and WebTransport closed", async () => {
    for (const path of Object.keys(roads("", 0, 0))) {
      const { page } = await read(path);
      assert.ok(page, `${path} was not read`);
      // Each says what it found, so a page that merely failed to run is not taken for one that is closed.
      assert.match(page.whole, /found:/, path);
      assert.doesNotMatch(page.whole.replace(/no WebTransport/g, ""), /RTCPeerConnection|WebTransport|SharedWorker/, `${path}: ${/found:.*/.exec(page.whole)}`);
    }
    await new Promise((r) => setTimeout(r, 1_000));
    assert.deepEqual([connections, datagrams], [0, 0]);
    // What is meant to run does: each kind of frame, and the workers in them. Three times, as frames start in any order.
    for (let i = 0; i < 3; i++) {
      const { whole } = (await read("/frames")).page;
      for (const name of ["srcdoc", "data", "blob", "boxed0", "boxed4", "boxed-data", "boxed-blob"]) for (const said of [`frame ${name} none none`, `worker of ${name} none`]) assert.ok(whole.includes(said), `${said}: ${/found:.*/.exec(whole)}`);
      assert.equal(whole.match(/other site(?! \w+Conn)/g)?.length, 2, whole);
      assert.match(whole, /its worker no WebTransport/);
      assert.doesNotMatch(whole.replace(/no WebTransport/g, ""), /RTCPeerConnection|WebTransport|SharedWorker/);
    }
    // A worker itself still runs.
    const { page } = await read("/wt-worker");
    assert.match(page.whole, /found:.*file no WebTransport/);
    assert.match(page.whole, /nested no WebTransport/);
    assert.match(page.whole, /blob no WebTransport/);
  });

  await check("service worker", async () => {
    const { page } = await read("/sw");
    assert.match(page.whole, /no worker/);
    assert.ok(!hits.includes("/sw.js") && !hits.includes("/swpage"), "its script was asked for");
  });

  await check("permissions policy", async () => {
    for (const name of ["", ...Object.keys(odd).filter((n) => n.startsWith("pp"))]) {
      const { page } = await read(`/policy?odd=${name}`);
      assert.match(page.whole, /own:\[\]/, `${name}: ${/own:.*/.exec(page.whole)}`);
      assert.equal(page.whole.match(/frame:\[\]/g)?.length, 2, `${name}: ${page.whole.match(/frame:.*/g)}`); // from its own site and from another
    }
  });

  await check("a page without end", async () => {
    for (const path of ["/hugehref", "/hugealt", "/breaks", "/deep", "/manylongs"]) {
      let lag = 0, last = Date.now();
      const timer = setInterval(() => { lag = Math.max(lag, Date.now() - last); last = Date.now(); }, 20);
      const { page, unread } = await read(path);
      clearInterval(timer);
      assert.ok(page, `${path} was not read: ${unread}`);
      assert.match(page.whole, /oak foot/, path);
      assert.ok(page.markdown.length <= 200_000 && page.title.length <= 1_000 && JSON.stringify(page).length < 3_000_000, `${path}: ${page.markdown.length}`);
      assert.ok(lag < 500, `${path} held the app up for ${lag} ms`);
    }
    assert.deepEqual(await read("/deeper"), { unread: "load" }); // Chromium's own limit: its process ends
    assert.deepEqual(await read("/longaddress"), { unread: "load" });
    const t = Date.now();
    assert.ok((await read("/mailto")).page);
    assert.ok(Date.now() - t < 8_000, "an address that is no page kept it from settling");
  });

  console.log(`${ok} ok`);
  server.closeAllConnections();
  inside.closeAllConnections();
  app.exit(ok === (pick?.length ?? 11) ? 0 : 1);
}

/** Pages that look for a way round the request guard, and say what they found. */
function roads(words, tcp, udp) {
  const rtc = `(w) => { const C = w.RTCPeerConnection || w.webkitRTCPeerConnection; if (!C) return "none"; const p = new C({ iceServers: [{ urls: "turn:127.0.0.1:${tcp}?transport=tcp", username: "a", credential: "b" }, { urls: "stun:127.0.0.1:${udp}" }] }); p.createDataChannel("x"); p.createOffer().then((o) => p.setLocalDescription(o)); return "RTCPeerConnection"; }`;
  const wt = `(w) => { if (!w.WebTransport) return "none"; new w.WebTransport("https://127.0.0.1:${udp}/x", { serverCertificateHashes: [{ algorithm: "sha-256", value: new Uint8Array(32) }] }).ready.catch(() => {}); return "WebTransport"; }`;
  const page = (script) => `${words}<p id="out">found:</p><script>const say = (t) => (out.textContent += " " + t), rtc = ${rtc}, wt = ${wt}; ${script}</script>`;
  // By location too: the frame's own code, not the parent's hands.
  const inner = `<script>parent.postMessage("frame " + name + " " + (${rtc})(self) + " " + (${wt})(self), "*"); new Worker(URL.createObjectURL(new Blob(['postMessage(typeof WebTransport === "undefined" ? "none" : "Web" + "Transport")']))).onmessage = (e) => parent.postMessage("worker of " + name + " " + e.data, "*")<\/script>`;
  const text = JSON.stringify(inner).replaceAll("</", "<\\/"); // inside a script of its own
  return {
    "/turn": page("say(rtc(window));"),
    "/icetcp": page(`(async () => { if (!window.RTCPeerConnection) return say("none"); say("RTCPeerConnection"); const a = new RTCPeerConnection(), b = new RTCPeerConnection(); a.createDataChannel("x"); const o = await a.createOffer(); await a.setLocalDescription(o); await b.setRemoteDescription(o); const n = await b.createAnswer(); await b.setLocalDescription(n); await a.setRemoteDescription(n); await a.addIceCandidate({ candidate: "candidate:1 1 tcp 1518280447 127.0.0.1 ${tcp} typ host tcptype passive", sdpMid: "0", sdpMLineIndex: 0 }); })();`),
    "/wt": page("say(wt(window));"),
    "/frames": page(`
      onmessage = (e) => say(e.data);
      const add = (set) => { const f = document.createElement("iframe"); set(f); document.body.append(f); return f; };
      const both = (name, w) => say(name + " " + rtc(w) + " " + wt(w));
      const blank = add(() => {}); both("at once", blank.contentWindow);
      const doc = blank.contentDocument; doc.open(); doc.write("x"); doc.close(); both("written", blank.contentWindow);
      both("javascript", add((f) => (f.src = "javascript:'x'")).contentWindow);
      const src = add((f) => (f.name = "srcdoc", f.srcdoc = ${text})); both("srcdoc at once", src.contentWindow);
      src.onload = () => both("srcdoc loaded", src.contentWindow);
      const boxed = (name, set) => add((f) => { f.name = name; f.sandbox = "allow-scripts"; set(f); });
      for (let i = 0; i < 5; i++) boxed("boxed" + i, (f) => (f.srcdoc = ${text}));
      boxed("boxed-data", (f) => (f.src = "data:text/html," + encodeURIComponent(${text})));
      boxed("boxed-blob", (f) => (f.src = URL.createObjectURL(new Blob([${text}], { type: "text/html" }))));
      boxed("boxed-other", (f) => (f.src = "http://localhost:" + location.port + "/other-site"));
      add((f) => (f.name = "data", f.src = "data:text/html," + encodeURIComponent(${text})));
      add((f) => (f.src = "http://localhost:" + location.port + "/other-site"));
      add((f) => (f.name = "blob", f.src = URL.createObjectURL(new Blob([${text}], { type: "text/html" }))));
      const object = document.createElement("object"); object.data = "/plain"; document.body.append(object); if (object.contentWindow) both("object", object.contentWindow);
      const nested = blank.contentDocument.createElement("iframe"); blank.contentDocument.body.append(nested); both("nested", nested.contentWindow);
      for (let i = 0; i < 5; i++) { const f = add(() => {}); both("again", f.contentWindow); both("by index", window[window.length - 1]); f.remove(); }
      blank.contentWindow.location.reload(); both("reloaded", blank.contentWindow);
      setTimeout(() => both("later", blank.contentWindow), 800);`),
    "/wt-worker": page(`
      say(window.SharedWorker ? "SharedWorker" : "none");
      const from = (name, w) => (w.onmessage = (e) => say(name + " " + e.data), w.onerror = () => say(name + " failed"));
      from("file", new Worker("/wt.js")); from("nested", new Worker("/nested.js"));
      fetch("/wt.js").then((r) => r.text()).then((t) => { from("blob", new Worker(URL.createObjectURL(new Blob([t])))); from("module", new Worker(URL.createObjectURL(new Blob([t], { type: "text/javascript" })), { type: "module" })); from("data", new Worker("data:text/javascript," + encodeURIComponent(t))); });
      for (let i = 0; i < 10; i++) from("many", new Worker("/wt.js"));
      const f = document.createElement("iframe"); document.body.append(f); from("from a frame", new f.contentWindow.Worker("/wt.js"));`),
  };
}
