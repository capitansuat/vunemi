/** Disposable Electron check. Virtual authenticator proves plumbing, never physical Touch ID or Google acceptance. */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(join(root, "package.json"));
const { build } = await import(require.resolve("vite"));
const electron = require("electron");
const dir = mkdtempSync(join(tmpdir(), "vunemi-webauthn-"));
await build({ configFile: false, logLevel: "error", root, ssr: { noExternal: true }, build: { ssr: join(root, "src/main/browser-webauthn.ts"), outDir: dir, emptyOutDir: false, rollupOptions: { output: { entryFileNames: "native.cjs", format: "cjs" } } } });
writeFileSync(join(dir, "main.cjs"), `
const {app,BrowserWindow}=require('electron');
const {createServer}=require('node:http');
const assert=require('node:assert/strict');
const {webAuthnGroup,configureBrowserWebAuthn,signedBrowserEntitlements}=require('./native.cjs');
app.setPath('userData',require('node:path').join(__dirname,'profile'));
app.whenReady().then(async()=>{
 let server,win;
 try {
  let entitlements;try{entitlements=signedBrowserEntitlements('/Applications/Vunemi.app')}catch{}
  const group=webAuthnGroup(entitlements);
  console.log(JSON.stringify({electron:process.versions.electron,chromium:process.versions.chrome,configureAPI:typeof app.configureWebAuthn,installedSigningReady:!!group}));
  // Do not configure this unsigned fixture with another app's identity.
  assert.equal(configureBrowserWebAuthn({platform:process.platform,entitlements:()=>null,configure:o=>app.configureWebAuthn(o)}),false);
  server=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<title>Synthetic passkey fixture</title>')});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  win=new BrowserWindow({show:false,webPreferences:{partition:'persist:synthetic-webauthn',sandbox:true,contextIsolation:true,nodeIntegration:false}});
  await win.loadURL('http://localhost:'+server.address().port);
  console.log(JSON.stringify({platformAuthenticatorAvailable:await win.webContents.executeJavaScript('PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()')}));
  const dbg=win.webContents.debugger;dbg.attach('1.3');await dbg.sendCommand('WebAuthn.enable');
  const {authenticatorId}=await dbg.sendCommand('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
  const proof=await win.webContents.executeJavaScript("(async()=>{const c=await navigator.credentials.create({publicKey:{rp:{id:'localhost',name:'Synthetic fixture'},user:{id:new Uint8Array([1]),name:'demo@shop.example',displayName:'Synthetic account'},challenge:crypto.getRandomValues(new Uint8Array(32)),pubKeyCredParams:[{type:'public-key',alg:-7}],authenticatorSelection:{residentKey:'required',userVerification:'required'},timeout:5000}});const a=await navigator.credentials.get({publicKey:{rpId:'localhost',challenge:crypto.getRandomValues(new Uint8Array(32)),allowCredentials:[{type:'public-key',id:c.rawId}],userVerification:'required',timeout:5000}});return {created:!!c,asserted:!!a,same:c.id===a.id,origin:JSON.parse(new TextDecoder().decode(a.response.clientDataJSON)).origin}})()");
  assert.equal(proof.created,true);assert.equal(proof.asserted,true);assert.equal(proof.same,true);
  assert.equal(proof.origin,'http://localhost:'+server.address().port);
  await dbg.sendCommand('WebAuthn.removeVirtualAuthenticator',{authenticatorId});
  console.log('PASS: synthetic registration and assertion in the same embedded session; physical Touch ID and Google NOT tested');
  win.destroy();server.close();app.exit(0);
 }catch(e){console.error(e);win?.destroy();server?.close();app.exit(1)}
});
`);
const child = spawn(electron, [join(dir, "main.cjs")], { env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined }, stdio: "inherit" });
const timeout = setTimeout(() => child.kill("SIGKILL"), 30000);
child.on("exit", code => { clearTimeout(timeout); rmSync(dir, { recursive: true, force: true }); process.exitCode = code ?? 1; });
