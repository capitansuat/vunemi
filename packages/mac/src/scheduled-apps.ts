/**
 * Which installed app a scheduled task is being set up for. Stored by bundle id:
 * the name in chat can be "Excel" or "Notlar", and the app need not be open.
 */
import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { t } from "@vunemi/i18n";
import type { MacApp } from "./helper.js";
import { blockedReason, notScheduledReason } from "./policy.js";

const run = promisify(execFile);

export interface InstalledApp { name: string; bundleId: string; category?: string }

const FOLDERS = ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities", join(homedir(), "Applications")];

async function readBundle(path: string): Promise<InstalledApp | null> {
  try {
    const { stdout } = await run("/usr/bin/plutil", ["-convert", "json", "-o", "-", join(path, "Contents/Info.plist")]);
    const plist = JSON.parse(stdout) as Record<string, unknown>;
    if (typeof plist.CFBundleIdentifier !== "string") return null;
    return { name: basename(path, ".app"), bundleId: plist.CFBundleIdentifier, ...(typeof plist.LSApplicationCategoryType === "string" && { category: plist.LSApplicationCategoryType }) };
  } catch {
    return null;
  }
}

function bundlesNamed(wanted: string, folders: readonly string[]): string[] {
  const lower = wanted.toLocaleLowerCase("tr");
  const all = folders.filter(existsSync).flatMap((dir) => readdirSync(dir).filter((f) => f.endsWith(".app")).map((f) => join(dir, f)));
  const named = (match: (name: string) => boolean): string[] => all.filter((p) => match(basename(p, ".app").toLocaleLowerCase("tr")));
  const exact = named((n) => n === lower);
  return exact.length ? exact : named((n) => n.includes(lower));
}

/** A localized name ("Notlar") isn't in the folder; Spotlight knows the name people see. */
async function bundlesShownAs(wanted: string): Promise<string[]> {
  if (/["\\*]/.test(wanted)) return [];
  try {
    const { stdout } = await run("/usr/bin/mdfind", [`kMDItemContentType == "com.apple.application-bundle" && kMDItemDisplayName == "${wanted}"cd`], { timeout: 5_000 });
    return stdout.split("\n").filter((p) => p.endsWith(".app"));
  } catch {
    return [];
  }
}

/** Spotlight's paths for a bundle id, for an app whose name on screen isn't its folder name. */
async function bundlesWithId(bundleId: string): Promise<string[]> {
  if (!/^[A-Za-z0-9.-]+$/.test(bundleId)) return [];
  try {
    const { stdout } = await run("/usr/bin/mdfind", [`kMDItemContentType == "com.apple.application-bundle" && kMDItemCFBundleIdentifier == "${bundleId}"`], { timeout: 5_000 });
    return stdout.split("\n").filter((p) => p.endsWith(".app"));
  } catch {
    return [];
  }
}

export interface AppLookup { running(): Promise<MacApp[]>; folders?: readonly string[]; withId?: (bundleId: string) => Promise<string[]> }

/**
 * An app's installed bundle, matched by its bundle id. Looked for by name first,
 * then through Spotlight by id: on a Turkish Mac, Notes shows as "Notlar" but its
 * folder is Notes.app. Undefined when neither finds it.
 */
export async function installedBundle(app: Pick<MacApp, "name" | "bundleId">, look: Pick<AppLookup, "folders" | "withId"> = {}): Promise<InstalledApp | undefined> {
  const named = (await Promise.all(bundlesNamed(app.name, look.folders ?? FOLDERS).map(readBundle))).find((b) => b?.bundleId === app.bundleId);
  if (named) return named;
  for (const path of await (look.withId ?? bundlesWithId)(app.bundleId)) {
    const bundle = await readBundle(path);
    if (bundle?.bundleId === app.bundleId) return bundle;
  }
  return undefined;
}

/** The LSApplicationCategoryType in the app's bundle. */
export async function appCategory(app: Pick<MacApp, "name" | "bundleId">, look: Pick<AppLookup, "folders" | "withId"> = {}): Promise<string | undefined> {
  return (await installedBundle(app, look))?.category;
}

/** The app these words mean, if a scheduled task may act in it; throws a plain reason. */
export async function scheduledApp(wanted: string, look: AppLookup): Promise<{ name: string; bundleId: string }> {
  const name = wanted.trim();
  if (!name) throw new Error(t("mac.desktop.whichApp"));
  const lower = name.toLocaleLowerCase("tr");
  const open = await look.running().catch((): MacApp[] => []);
  const opened = open.filter((a) => a.bundleId.toLowerCase() === lower || a.name.toLocaleLowerCase("tr") === lower);
  let paths: string[] = [];
  const found: InstalledApp[] = [];
  if (opened.length === 0) {
    paths = bundlesNamed(name, look.folders ?? FOLDERS);
    if (paths.length === 0) paths = await bundlesShownAs(name);
    for (const path of paths) {
      const app = await readBundle(path);
      if (app) found.push(app);
    }
  }
  const unique = [...new Map([...opened.map((a) => ({ name: a.name, bundleId: a.bundleId })), ...found].map((a) => [a.bundleId, a] as const)).values()];
  if (unique.length === 0) throw new Error(t("mac.policy.notInstalled", { app: name }));
  if (unique.length > 1) throw new Error(t("mac.policy.whichOne", { app: name, apps: unique.map((a) => a.name).join(", ") }));
  const app = unique[0]!;
  // An open app's category is in its bundle, like a closed one's.
  const category = found[0]?.category ?? await appCategory(app, look);
  const blocked = notScheduledReason({ ...app, ...(category && { category }) });
  if (blocked) throw new Error(blocked);
  return { name: app.name, bundleId: app.bundleId };
}

// Voice launch is an exact name lookup. Never reuse the scheduled-task
// substring fallback, Spotlight paths, shell input, URLs or caller arguments.
export async function exactVoiceBundle(wanted:string,folders:readonly string[]=FOLDERS) {
  if(!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .&+’'()_-]{0,79}$/u.test(wanted)) return;
  const fold=(s:string)=>s.normalize("NFC").toLowerCase();
  // Accept a spoken vendor prefix only for Apple system bundles. Keep the
  // normal duplicate check, including collisions with the literal name.
  const appleName = /^apple +(.+)$/i.exec(wanted)?.[1];
  const paths=folders.filter(existsSync).flatMap(dir=>readdirSync(dir,{withFileTypes:true})
    .filter(item=>item.isDirectory() && item.name.endsWith(".app") && (
      fold(basename(item.name,".app"))===fold(wanted) ||
      (appleName && fold(basename(item.name,".app"))===fold(appleName))
    ))
    .map(item=>join(dir,item.name)));
  if(paths.length!==1)return;
  const path=paths[0]!;
  const app=await readBundle(path);
  if(!app || !app.bundleId || blockedReason(app))return;
  if (appleName && fold(app.name) !== fold(wanted) &&
      (!path.startsWith("/System/Applications/") || !app.bundleId.startsWith("com.apple."))) return;
  return {...app,path};
}

export async function openVoiceBundle(name:string,apps:()=>Promise<MacApp[]>,permitted:()=>boolean) {
  if(process.platform!=="darwin" || !permitted())return;
  const app=await exactVoiceBundle(name);
  if(!app || !permitted())return;
  // A spoken request to open an app should bring its window forward, even
  // if already running. No file, URL, keystroke or secondary action is sent.
  await run("/usr/bin/open",[app.path],{timeout:6000});
  for(let i=0;i<25;i++){
    if((await apps()).some(a=>a.bundleId===app.bundleId && a.frontmost))return app.name;
    await new Promise(resolve=>setTimeout(resolve,120));
  }
  throw Error("Could not verify the active application.");
}
