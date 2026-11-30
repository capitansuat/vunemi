/**
 * The watches' reader in the repo's own Electron, on pages of a loopback
 * server of its own. Not a vitest file: run it with
 *   node apps/desktop/test/main/watches/reader-live.mjs
 * Node bundles the reader and starts Electron; Electron runs the checks.
 * Takes about a minute and a half. Opens no real site.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

if (!process.versions.electron) {
  const { build } = await import("vite");
  const { default: electron } = await import("electron");
  const dir = mkdtempSync(join(tmpdir(), "vunemi-reader-"));
  await build({
    logLevel: "error",
    configFile: false,
    root: resolve(here, "../../.."),
    ssr: { noExternal: true, external: ["electron"] },
    build: { ssr: resolve(here, "../../../src/main/watches/reader.ts"), outDir: dir, rollupOptions: { output: { entryFileNames: "reader.mjs" } } },
  });
  const child = spawn(electron, [fileURLToPath(import.meta.url)], { stdio: "inherit", env: { ...process.env, VUNEMI_READER_DIR: dir, ELECTRON_RUN_AS_NODE: undefined } });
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
    "/reaches-inside": `<main>${`<p>${words}</p>`.repeat(12)}</main><iframe src="http://127.0.0.1:${insidePort}/frame"></iframe><img src="http://127.0.0.1:${insidePort}/img"><script>fetch("http://127.0.0.1:${insidePort}/fetch", { mode: "no-cors" }); new WebSocket("ws://127.0.0.1:${insidePort}/ws");</script>`,
    "/popup": `<main>${`<p>${words}</p>`.repeat(12)}</main><script>window.open("/opened"); const a = document.createElement("a"); a.href = "/opened"; a.target = "_blank"; document.body.append(a); a.click(); location.href = "vunemi-test:open";</script>`,
    "/download": `<main>${`<p>${words}</p>`.repeat(12)}</main><iframe src="/file"></iframe><script>const a = document.createElement("a"); a.href = "/file"; a.download = "x.txt"; document.body.append(a); a.click();</script>`,
    "/form": `<main>${`<p>${words}</p>`.repeat(12)}</main><iframe name="f"></iframe><form id="a" method="post" action="/sent"><input name="x" value="1"></form><form id="b" method="post" action="/sent" target="f"></form>
      <script>document.getElementById("b").submit(); document.getElementById("a").submit();</script>`,
    "/busy": `<title>Busy</title><script>setTimeout(() => { for (;;); }, 200)</script>`,
  };
  const [server, port] = await listen((req, res) => {
    const path = req.url.split("?")[0];
    hits.push(path);
    if (req.method === "POST") posts.push(path);
    if (path === "/slow" || path === "/never") return; // never answers
    if (path === "/to-inside") return res.writeHead(302, { location: `http://127.0.0.1:${insidePort}/redirect` }).end();
    if (path === "/to-lan") return res.writeHead(302, { location: "http://192.168.255.1/" }).end();
    if (path === "/nothing") return res.writeHead(204).end();
    if (path === "/file") return res.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": "attachment; filename=x.txt" }).end("x".repeat(1000));
    res.writeHead(path in pages ? 200 : 404, { "content-type": "text/html; charset=utf-8", "content-security-policy": "img-src *", "cache-control": "max-age=3600" });
    res.end(`<!doctype html><html><body>${pages[path] ?? "<h1>Not here</h1>"}</body></html>`);
  });

  const reader = new PageReader({ trusted: () => new Set(), blockedHosts: () => [], online: () => true, allow: (url) => new URL(url).host === `127.0.0.1:${port}` });
  const at = (path) => `http://127.0.0.1:${port}${path}`;
  const read = (path, signal = new AbortController().signal) => reader.read(at(path), signal);
  const closed = async () => {
    assert.equal(BrowserWindow.getAllWindows().length, 0, "a window was left");
    // What a page's process still has to let go of goes a moment later.
    for (let i = 0; i < 20 && webContents.getAllWebContents().length > 0; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(webContents.getAllWebContents().length, 0, "a page was left");
  };

  let ok = 0;
  const check = async (name, work) => {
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
    assert.deepEqual(private_, []);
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
    assert.ok((await read("/form")).page);
    assert.deepEqual(posts, []);
  });

  console.log(`${ok} ok`);
  server.closeAllConnections();
  inside.closeAllConnections();
  app.exit(ok === 7 ? 0 : 1);
}
