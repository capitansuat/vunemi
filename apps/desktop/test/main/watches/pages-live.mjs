/**
 * The watches' reader on real pages, inside a packaged Vunemi: the 15-page
 * measurement (evals/watches/README.md). Not a vitest file, and it opens real
 * sites, so it is run by hand:
 *   node apps/desktop/test/main/watches/pages-live.mjs <Vunemi.app> <urls.txt> [profile folder]
 * <Vunemi.app> is a build of `pnpm --filter @vunemi/desktop package` (unsigned is
 * fine; the copy is signed ad hoc). It is left as it is: a copy is made, whose app.asar keeps the built
 * app and its preload and gets one more entry, this measurement, as its main;
 * the copy's asar check is brought up to date. So the pages are read by the
 * packaged binary with its fuses, under the app's name, with the preload from
 * the asar, the sandbox header and WebRTC taken away as shipped. The reader
 * itself is bundled from this checkout's source, as the app's main bundle does
 * not export it. Without the profile folder a throw-away one is used; never
 * the user's. A page whose first read timed out is read once more at the end.
 */
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

// Awaiting whenReady at the top of an ES module never comes back: not awaited here.
if (process.env.VUNEMI_PAGES_URLS) measure().catch(async (err) => { console.error(err); (await import("electron")).app.exit(1); });
else await prepare();

async function prepare() {
  const [appPath, urls, profileArg] = process.argv.slice(2);
  if (!appPath || !urls) throw new Error("usage: pages-live.mjs <Vunemi.app> <urls.txt> [profile folder]");
  const require = createRequire(import.meta.url);
  const asar = require(require.resolve("@electron/asar", { paths: [require.resolve("electron-builder")] }));
  const { build } = await import("vite");
  const work = mkdtempSync(join(tmpdir(), "vunemi-pages-"));
  const copy = join(work, basename(appPath));
  cpSync(resolve(appPath), copy, { recursive: true, verbatimSymlinks: true });
  const archive = join(copy, "Contents/Resources/app.asar");
  const tree = join(work, "app");
  asar.extractAll(archive, tree);
  await build({
    logLevel: "error",
    configFile: false,
    root: resolve(here, "../../.."),
    ssr: { noExternal: true, external: ["electron"] },
    build: {
      ssr: true,
      outDir: join(tree, "measure"),
      rollupOptions: {
        input: { reader: resolve(here, "../../../src/main/watches/reader.ts"), product: resolve(here, "../../../src/main/watches/product.ts"), reading: resolve(here, "../../../src/main/watches/reading.ts") },
        output: { format: "es", entryFileNames: "[name].mjs", chunkFileNames: "[name]-[hash].mjs" },
      },
    },
  });
  cpSync(fileURLToPath(import.meta.url), join(tree, "measure/main.mjs"));
  const pkg = JSON.parse(readFileSync(join(tree, "package.json"), "utf8"));
  writeFileSync(join(tree, "package.json"), JSON.stringify({ ...pkg, main: "measure/main.mjs" }));
  rmSync(archive);
  await asar.createPackage(tree, archive);
  // The fuse that checks the archive reads its header's hash from Info.plist.
  const hash = createHash("sha256").update(asar.getRawHeader(archive).headerString).digest("hex");
  execFileSync("/usr/libexec/PlistBuddy", ["-c", `Set :ElectronAsarIntegrity:Resources/app.asar:hash ${hash}`, join(copy, "Contents/Info.plist")]);
  // An unsigned build does not start on Apple silicon (its fuses changed the framework after linking). Signed ad hoc as
  // scripts/package.sh signs a build without an identity, with the app's entitlements; no keychain is asked.
  execFileSync("codesign", ["--force", "--deep", "--options", "runtime", "--timestamp=none", "--entitlements", resolve(here, "../../../build/entitlements.mac.plist"), "--sign", "-", copy], { stdio: "ignore" });
  const profile = profileArg ? resolve(profileArg) : join(work, "profile");
  mkdirSync(profile, { recursive: true });
  const binary = join(copy, "Contents/MacOS", basename(appPath, ".app"));
  const child = spawn(binary, [`--user-data-dir=${profile}`], { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, VUNEMI_PAGES_URLS: resolve(urls), VUNEMI_PAGES_PROFILE: profile } });
  child.on("exit", (code, signal) => {
    if (code !== 0) console.error(`exit ${code ?? signal}`);
    if (process.env.KEEP) console.error(`kept: ${work}`);
    else rmSync(work, { recursive: true, force: true });
    process.exit(code ?? 1);
  });
}

async function measure() {
  const { app } = await import("electron");
  app.setPath("userData", process.env.VUNEMI_PAGES_PROFILE);
  // Cookies are not encrypted in this build (no cookie-encryption fuse); this keeps any other use off the login keychain too.
  app.commandLine.appendSwitch("use-mock-keychain");
  app.on("window-all-closed", () => {});
  await app.whenReady();
  app.dock?.hide();
  const { PageReader } = await import("./reader.mjs");
  const { mainOffer } = await import("./product.mjs");
  const { mainText } = await import("./reading.mjs");
  const reader = new PageReader({ trusted: () => new Set(), blockedHosts: () => [], online: () => true, preload: join(app.getAppPath(), "out/preload/watch-page.cjs") });
  const urls = readFileSync(process.env.VUNEMI_PAGES_URLS, "utf8").split("\n").map((u) => u.trim()).filter(Boolean);
  console.log(`${app.getName()} ${app.getVersion()}, Electron ${process.versions.electron}, packaged: ${app.isPackaged}`);
  const read = async (url, pass) => {
    const t = Date.now();
    const r = await reader.read(url, new AbortController().signal);
    const s = ((Date.now() - t) / 1000).toFixed(1);
    const host = new URL(url).hostname;
    if ("unread" in r) {
      console.log(`${pass} NO  ${host} ${r.unread} ${s} s`);
      return r.unread;
    }
    let offer = "no offer";
    try {
      const o = mainOffer(r.page);
      if (o) offer = "variants" in o ? `${o.variants.length} variants` : `${o.price} ${o.currency} ${o.stock} (${o.source})`;
    } catch (err) {
      offer = `offer: ${err.message}`;
    }
    console.log(`${pass} YES ${host} ${s} s, status ${r.page.status}, text ${mainText(r.page).length}, links ${r.page.links.length}, ${offer}`);
    return null;
  };
  const late = [];
  let n = 0;
  for (const url of urls) {
    const why = await read(url, "1st");
    if (why === null) n++;
    else if (why === "timeout") late.push(url);
  }
  console.log(`read the first time: ${n} of ${urls.length}`);
  for (const url of late) if ((await read(url, "2nd")) === null) n++;
  console.log(`read in all: ${n} of ${urls.length}`);
  app.exit(0);
}
