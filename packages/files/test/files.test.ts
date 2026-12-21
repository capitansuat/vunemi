import { t } from "@vunemi/i18n";
/**
 * The file tools, read as a list of ways out of the sandbox — because that is
 * what they are. Each test is one escape that has to fail, or one change that
 * has to be undoable.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { crc32 } from "node:zlib";
import { chmodSync, existsSync, linkSync, unlinkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Produced, ToolContext, ToolDef } from "@vunemi/agent-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFileTools, defaultRoots, PathRefused, Roots } from "../src/index.js";
import { similarNames, spotlightQuery } from "../src/tools.js";
const onWindows = process.platform === "win32";

// The real production homedir API is unchanged; only this isolated worker gets
// a synthetic home for hidden-path and Trash behavior.
const testHome = vi.hoisted(() => ({ path: "" }));
vi.mock("node:os", async (load) => ({
  ...await load<typeof import("node:os")>(),
  homedir: () => testHome.path,
}));

/** The smallest PDF with one line of real text, enough for PDFKit to read back. */
function minimalPdf(text: string): Buffer {
  const content = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const at of offsets) pdf += `${String(at).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

const mac = process.platform === "darwin";

/**
 * Off macOS there is no textutil: a stand-in with its command line
 * ("-convert <format> <file>" writes <stem>.<format> beside it) lets the
 * system_run tests check the same walls with the system's own rules.
 */
function standInConverter(dir: string): Record<string, { path: string; what: string }> {
  const path = join(dir, "convert-stand-in");
  writeFileSync(path, '#!/bin/sh\nin="$3"\nout="${in%.*}.$2"\nprintf "{\\\\rtf1 %s}" "$(cat "$in")" > "$out"\n');
  chmodSync(path, 0o755);
  return { textutil: { path, what: "convert document formats" }, sips: { path, what: "convert and scale images" } };
}

/** A .docx with one paragraph, zipped here (stored, no compression), so no converter is needed to make one. */
function minimalDocx(text: string): Buffer {
  const files: [string, string][] = [
    ["[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>'],
    ["word/document.xml", `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>hücre</w:t></w:r><w:r><w:tab/><w:t>iki</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>`],
  ];
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, body] of files) {
    const data = Buffer.from(body, "utf8");
    const nameBytes = Buffer.from(name, "utf8");
    const sum = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(0, 8);
    local.writeUInt32LE(sum, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8);
    central.writeUInt32LE(sum, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBytes.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

// Test-only no-clobber hardlink adapter. Native fd-relative atomic rename is tested in Swift.
const testMoveAdapter: import('../src/safe-move.js').AtomicMoveAdapter={async move(r){try{linkSync(r.source,r.destination);unlinkSync(r.source);return {status:'moved'}}catch{return {status:'not-moved',reasonCode:'test-refusal'}}}};
describe("file tools", () => {
  let home = "";
  let root = "";
  let tools: Map<string, ToolDef>;
  let undos: { label: string; undo: () => Promise<void> }[];
  let made: Produced[];

  const ctx = (): ToolContext => ({
    signal: new AbortController().signal,
    runId:"file-unit-run",
    handoff: async () => true,
    offerUndo: (label, undo) => undos.push({ label, undo }),
    attach: () => {},
    produced: (item) => made.push(item),
  });

  const call = async (name: string, args: Record<string, unknown>) => {
    const tool=tools.get(name)!,context=ctx();
    if(name==='files_move'){const why=await tool.check?.(args as never,{runId:context.runId!,signal:context.signal,assertToolActive:()=>{}});if(why)throw new PathRefused(why);}
    return tool.run(args as never,context);
  };

  it("rejects empty edits and missing targets before showing an approval", async () => {
    const tool=tools.get("files_edit")!;
    expect(await tool.check?.({path:join(root,"missing.md"),old_text:"",new_text:"new"} as never)).toMatch(/not a new file/);
    expect(await tool.check?.({path:join(root,"missing.md"),old_text:"old",new_text:"new"} as never)).toMatch(/does not exist/);
    writeFileSync(join(root,"existing.md"),"old");
    expect(await tool.check?.({path:join(root,"existing.md"),old_text:"old",new_text:"new"} as never)).toBeNull();
  });

  it.skipIf(onWindows).each(["same", "stale", "permissions", "modified"])("revalidates a table read after metadata drift: %s", async kind => {
    const path = join(root, "table.csv");
    writeFileSync(path, "id,n\nA,5\n", { mode: 0o600 });
    const result = tools.get("files_read")!.run({ path, checks: { nonempty: true } } as never, {
      ...ctx(), callId: "r.table1.call",
      tableRead: async (_, load) => {
        const bytes = await load();
        await new Promise(resolve => setTimeout(resolve, 10));
        chmodSync(path, 0o400);
        if (kind !== "permissions") chmodSync(path, 0o600);
        if (kind === "modified") writeFileSync(path, "id,n\nB,6\n");
        return kind === "stale" ? Buffer.from("id,n\nC,7\n") : bytes;
      },
    });
    if (kind === "same") await expect(result).resolves.toContain("A,5");
    else await expect(result).rejects.toThrow(/CSV changed during read/);
  });

  it("rejects malformed CSV before changing the actual file and executes content checks on read", async () => {
    const path = join(root, "report.csv");
    await call("files_write", { path, content: "a,b\n1,33.33\n" });
    await expect(call("files_write", { path, content: "a,b\n1,33,33\n" })).rejects.toThrow(/fields/);
    expect(readFileSync(path, "utf8")).toBe("a,b\n1,33.33\n");
    await expect(call("files_read", { path, checks: { rows: 1, contains: ["33.33"] } })).resolves.toContain("33.33");
    await expect(call("files_read", { path, checks: { contains: ["999"] } })).rejects.toThrow(/Missing/);
    await expect(call("files_read", { path, checks: { excludes: ["33.33"] } })).rejects.toThrow(/Forbidden/);
  });

  beforeEach(() => {
    home = realpathSync.native(mkdtempSync(join(tmpdir(), "vunemi-files-")));
    testHome.path = join(home, "SyntheticHome");
    mkdirSync(join(testHome.path, ".Trash"), { recursive: true });
    // The freedesktop Trash follows XDG_DATA_HOME: never the real user's here.
    if (!mac) process.env.XDG_DATA_HOME = join(testHome.path, ".local", "share");
    root = join(home, "Belgeler");
    mkdirSync(root, { recursive: true });
    undos = [];
    made = [];
    tools = new Map(
      createFileTools({ atomicMoveAdapter: testMoveAdapter,moveAdmission:async(_path,body)=>body(()=>{}), roots: new Roots([root]), shadowDir: join(home, "shadow"), ...(!mac && { programs: standInConverter(home) }) }).map((t) => [t.name, t]),
    );
  });
  afterEach(() => { rmSync(home, { recursive: true, force: true }); testHome.path = ""; if (!mac) delete process.env.XDG_DATA_HOME; });

  // -- the walls ---------------------------------------------------------------

  // Windows: paths and open folders on Windows are plan 2.
  it("points a bare name to the open folder that has it, without reading it", async () => {
    const downloads = join(home, "Downloads");
    mkdirSync(downloads);
    writeFileSync(join(downloads, "fatura.txt"), "x");
    const two = new Map(createFileTools({ atomicMoveAdapter: testMoveAdapter,moveAdmission:async(_path,body)=>body(()=>{}), roots: new Roots([root, downloads]), shadowDir: join(home, "shadow") }).map((t) => [t.name, t]));
    await expect(two.get("files_read")!.run({ path: "fatura.txt" } as never, ctx())).rejects.toThrow(join("Downloads", "fatura.txt"));
  });

  it("reads only the start of a large text file, and says how big it is", async () => {
    // "ş" is two bytes: the cut can fall inside one, which is dropped rather than shown as garbage.
    writeFileSync(join(root, "büyük.txt"), "ş".repeat(400_000));
    const out = await call("files_read", { path: join(root, "büyük.txt") });
    expect(out).toMatch(/^ş{120000}\n\n\[… the start of the file; it is .* in all\]$/);
    writeFileSync(join(root, "küçük.txt"), "merhaba");
    expect(await call("files_read", { path: join(root, "küçük.txt") })).toBe("merhaba");
  });

  it("won't hand a converter an address or protocol, or lift ffmpeg's own guards", async () => {
    // Checked before the converter's path is: refused whether ffmpeg is installed or not.
    for (const arg of ["tcp:evil.example:9000", "pipe:1", "udp:10.0.0.1:5000", "http:evil.example"]) {
      await expect(call("system_run", { command: "sips", args: ["-s", "format", "png", arg] })).rejects.toThrow(PathRefused);
    }
    await expect(call("system_run", { command: "sips", args: ["-safe", "0"] })).rejects.toThrow(PathRefused);
  });

  it("marks what a converter prints as someone else's words", () => {
    expect(tools.get("system_run")!.untrustedOutput).toBe(true);
  });

  it("shows an image instead of calling it unreadable", async () => {
    const attached: unknown[] = [];
    writeFileSync(join(root, "photo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]));
    const out = await tools.get("files_read")!.run({ path: join(root, "photo.png") } as never, { ...ctx(), attach: (a) => attached.push(a) });
    expect(out).toMatch(/^Image: /);
    expect(attached).toEqual([expect.objectContaining({ kind: "image", path: realpathSync(join(root, "photo.png")) })]);
  });

  it("refuses a path outside the open folders", async () => {
    await expect(call("files_read", { path: "/etc/hosts" })).rejects.toThrow(PathRefused);
    await expect(call("files_read", { path: join(homedir(), ".ssh", "id_rsa") })).rejects.toThrow(/dışında|gizli/);
  });

  it.runIf(onWindows)("takes ~/ and ~\\ and forward slashes on Windows", () => {
    mkdirSync(join(homedir(), "Documents"), { recursive: true });
    const open = new Roots([join(homedir(), "Documents")]);
    const want = join(realpathSync.native(homedir()), "Documents", "a.txt");
    for (const path of ["~/Documents/a.txt", "~\\Documents\\a.txt", homedir().replaceAll("\\", "/") + "/Documents/a.txt"]) {
      expect(open.resolve(path), path).toBe(want);
    }
  });

  it.runIf(onWindows)("accepts a path in another letter case and returns the disk's", () => {
    writeFileSync(join(root, "a.txt"), "x");
    expect(new Roots([root]).resolve(join(root, "a.txt").toUpperCase())).toBe(join(realpathSync.native(root), "a.txt"));
  });

  it.runIf(onWindows)("refuses a hidden folder named by its short name", () => {
    const secret = join(root, ".secretsfolder");
    mkdirSync(secret);
    writeFileSync(join(secret, "k.txt"), "x");
    const short = spawnSync("cmd.exe", ["/d", "/s", "/c", `"for %I in ("${secret}") do @echo %~sI"`], { encoding: "utf8", windowsVerbatimArguments: true }).stdout.trim();
    // A volume with 8.3 names turned off has no short name to test.
    if (short.toLowerCase() === secret.toLowerCase()) return;
    expect(short).not.toContain(".secrets");
    expect(() => new Roots([root]).resolve(join(short, "k.txt"))).toThrow(PathRefused);
    expect(() => new Roots([root]).resolve(join(short, "k.txt"))).toThrow(t("files.hidden", { path: join(short, "k.txt") }));
  });

  it.runIf(onWindows)("follows junctions like links", () => {
    const outside = join(home, "disari");
    mkdirSync(outside);
    symlinkSync(outside, join(root, "kisayol"), "junction");
    expect(() => new Roots([root]).resolve(join(root, "kisayol", "x.txt"))).toThrow(PathRefused);
    mkdirSync(join(root, "alt"));
    symlinkSync(join(root, "alt"), join(root, "icerde"), "junction");
    expect(new Roots([root]).resolve(join(root, "icerde", "x.txt"))).toBe(join(realpathSync.native(root), "alt", "x.txt"));
  });

  it.runIf(onWindows)("refuses Windows device and stream paths before touching the disk", () => {
    const open = new Roots([root]);
    for (const path of [join(root, "a.txt:gizli"), join(root, "nul.txt"), join(root, "rapor.txt."), "\\\\sunucu\\paylasim\\a.txt"]) {
      expect(() => open.resolve(path), path).toThrow(t("files.pathUnsupported", { path }));
    }
    expect(() => open.grant(join(root, "a.txt:gizli"))).toThrow(t("files.pathUnsupported", { path: join(root, "a.txt:gizli") }));
  });

  it.runIf(onWindows)("names a home folder the model made up on Windows, and never takes a path without a drive as written", () => {
    const open = new Roots([join(homedir(), "Downloads")]);
    const fixed = "~\\Downloads\\deneme\\giderler.xlsx";
    for (const path of ["C:\\Users\\no-such-user-vunemi\\Downloads\\deneme\\giderler.xlsx", "/Users/no-such-user-vunemi/Downloads/deneme/giderler.xlsx"]) {
      expect(() => open.resolve(path), path).toThrow(t("files.wrongHome", { path, fixed }));
    }
    // The drive form of what isn't open is refused plainly; a path without a drive is never taken as written.
    expect(() => open.resolve("C:\\Users\\no-such-user-vunemi\\Documents\\a.txt")).toThrow(/dışında/);
    expect(() => open.resolve("\\Windows\\x.txt")).toThrow(t("files.pathUnsupported", { path: "\\Windows\\x.txt" }));
    expect(() => open.resolve("/Users/no-such-user-vunemi/Documents/a.txt")).toThrow(t("files.pathUnsupported", { path: "/Users/no-such-user-vunemi/Documents/a.txt" }));
  });

  it.skipIf(onWindows)("names a home folder the model made up, and gives the path it meant", () => {
    const open = new Roots([join(homedir(), "Downloads")]);
    // Refused, never quietly rewritten: the card would name one path and the file land at another.
    expect(() => open.resolve("/Users/no-such-user-vunemi/Downloads/deneme/giderler.xlsx")).toThrow(t("files.wrongHome", { path: "/Users/no-such-user-vunemi/Downloads/deneme/giderler.xlsx", fixed: "~/Downloads/deneme/giderler.xlsx" }));
    expect(() => open.resolve("/home/no-such-user-vunemi/Downloads/a.xlsx")).toThrow(t("files.wrongHome", { path: "/home/no-such-user-vunemi/Downloads/a.xlsx", fixed: "~/Downloads/a.xlsx" }));
    // What it meant is not open either: the plain refusal.
    expect(() => open.resolve("/Users/no-such-user-vunemi/Documents/a.txt")).toThrow(/dışında/);
    expect(open.resolve("~/Downloads/a.txt")).toBe(join(realpathSync(homedir()), "Downloads", "a.txt"));
  });

  it("refuses to climb out with ..", async () => {
    writeFileSync(join(home, "secret.txt"), "dışarıda");
    await expect(call("files_read", { path: "../secret.txt" })).rejects.toThrow(PathRefused);
    await expect(call("files_read", { path: join(root, "..", "secret.txt") })).rejects.toThrow(PathRefused);
  });

  it("refuses to follow a symlink out of the open folders", async () => {
    writeFileSync(join(home, "secret.txt"), "dışarıda");
    symlinkSync(join(home, "secret.txt"), join(root, "kisayol.txt"));
    symlinkSync(home, join(root, "yukari"));
    await expect(call("files_read", { path: "kisayol.txt" })).rejects.toThrow(PathRefused);
    await expect(call("files_read", { path: "yukari/secret.txt" })).rejects.toThrow(PathRefused);
  });

  it("refuses hidden files, where credentials live", async () => {
    writeFileSync(join(root, ".env"), "TOKEN=abc");
    await expect(call("files_read", { path: ".env" })).rejects.toThrow(/gizli/);
  });

  it("does not write into a symlinked folder that points outside", async () => {
    symlinkSync(home, join(root, "yukari"));
    await expect(call("files_write", { path: "yukari/yeni.txt", content: "x" })).rejects.toThrow(PathRefused);
    expect(existsSync(join(home, "yeni.txt"))).toBe(false);
  });

  it("understands the folder names Finder shows, not just the ones on disk", () => {
    // These only resolve when the real folder is open anyway, which is why
    // accepting them costs nothing.
    const real = new Roots([join(homedir(), "Documents"), join(homedir(), "Desktop")]);
    expect(real.resolve("Belgeler/rapor.txt")).toBe(join(homedir(), "Documents", "rapor.txt"));
    expect(real.resolve("masaüstü/not.txt")).toBe(join(homedir(), "Desktop", "not.txt"));
    expect(real.resolve("~/Belgeler")).toBe(join(homedir(), "Documents"));
    // And a folder that happens to be called Belgeler somewhere else is not
    // quietly turned into Documents.
    expect(() => real.resolve("/tmp/Belgeler/x.txt")).toThrow(PathRefused);
  });

  it("takes Documents/x as the home folder's Documents, not a new folder in the first open one", () => {
    // A model writes "Documents/rapor.txt" as often as "Belgeler/rapor.txt"; joined to the
    // first open folder (Desktop) it made a stray Desktop/Documents.
    const open = new Roots([join(homedir(), "Desktop"), join(homedir(), "Documents"), join(homedir(), "Downloads")]);
    expect(open.resolve(join("Documents", "rapor.txt"))).toBe(join(homedir(), "Documents", "rapor.txt"));
    expect(open.resolve(join("Desktop", "not.txt"))).toBe(join(homedir(), "Desktop", "not.txt"));
    expect(open.resolve(join("Downloads", "fatura.pdf"))).toBe(join(homedir(), "Downloads", "fatura.pdf"));
    // A bare name still belongs to the first open folder.
    expect(open.resolve("not.txt")).toBe(join(homedir(), "Desktop", "not.txt"));
  });

  it("opens the folders where the system keeps them, and the Finder names follow", () => {
    // OneDrive moves Documents (and gives it a local name); the defaults have to follow.
    const known = { Documents: join(homedir(), "OneDrive", "Belgeler") };
    mkdirSync(known.Documents, { recursive: true });
    expect(defaultRoots(homedir(), known)).toEqual([join(homedir(), "Desktop"), known.Documents, join(homedir(), "Downloads")]);
    expect(defaultRoots(homedir())).toEqual([join(homedir(), "Desktop"), join(homedir(), "Documents"), join(homedir(), "Downloads")]);
    const open = new Roots(defaultRoots(homedir(), known), { known });
    expect(open.resolve(join("Belgeler", "rapor.txt"))).toBe(join(realpathSync(known.Documents), "rapor.txt"));
    expect(open.resolve(join("~", "Belgeler", "rapor.txt"))).toBe(join(realpathSync(known.Documents), "rapor.txt"));
  });

  // -- reading -----------------------------------------------------------------

  it("lists a folder, and hides dotfiles from the listing too", async () => {
    writeFileSync(join(root, "notlar.txt"), "merhaba");
    writeFileSync(join(root, ".gizli"), "x");
    mkdirSync(join(root, "alt"));
    const out = await call("files_list", { path: root });
    expect(out).toContain("notlar.txt");
    expect(out).toContain("alt/");
    expect(out).not.toContain(".gizli");
  });

  it("lists the newest first, and says when a big folder was cut", async () => {
    for (let i = 0; i < 205; i++) {
      const file = join(root, `f${String(i).padStart(3, "0")}.txt`);
      writeFileSync(file, "x");
      utimesSync(file, new Date(2026, 0, 1, 0, i), new Date(2026, 0, 1, 0, i));
    }
    const out = await call("files_list", { path: root });
    const lines = out.split("\n");
    expect(lines[0]).toMatch(/200 most recently changed of 205/);
    expect(lines[1]).toMatch(/^f204\.txt/);
    expect(out).not.toContain("f004.txt");
  });

  it("says what the open folders are when asked for nothing", async () => {
    expect(await call("files_list", {})).toContain("Belgeler");
  });

  it("marks file contents as untrusted, like a web page", () => {
    expect(tools.get("files_read")!.untrustedOutput).toBe(true);
  });

  it("refuses to pour a binary file into the context", async () => {
    writeFileSync(join(root, "veri.bin"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]));
    expect(await call("files_read", { path: "veri.bin" })).toMatch(/not in a readable format/);
  });

  // -- documents ---------------------------------------------------------------

  it.runIf(mac)("reads a Word document's text itself, writing nothing beside it", async () => {
    writeFileSync(join(root, "not.txt"), "Seviye süreci yılı artırır.");
    execFileSync("/usr/bin/textutil", ["-convert", "docx", join(root, "not.txt"), "-output", join(root, "Level_Process.docx")]);
    rmSync(join(root, "not.txt"));
    expect(await call("files_read", { path: "Level_Process.docx" })).toContain("Seviye süreci yılı artırır.");
    expect(readdirSync(root)).toEqual(["Level_Process.docx"]);
  });

  // Windows: the Office reader calls /usr/bin/unzip until plan 3.
  it.runIf(!mac && !onWindows)("reads a Word document's text itself without a converter, paragraphs and tables", async () => {
    writeFileSync(join(root, "Level_Process.docx"), minimalDocx("Seviye süreci yılı artırır."));
    expect(await call("files_read", { path: "Level_Process.docx" })).toBe("Seviye süreci yılı artırır.\nhücre\tiki");
    expect(readdirSync(root)).toEqual(["Level_Process.docx"]);
  });

  it.runIf(!mac)("says plainly that .doc, .rtf and .odt are read on macOS only for now", async () => {
    writeFileSync(join(root, "eski.rtf"), "{\\rtf1 x}");
    await expect(call("files_read", { path: "eski.rtf" })).rejects.toThrow(/macOS/);
  });

  // Windows: the freedesktop Trash is Linux's; the Recycle Bin comes in plan 3.
  it.runIf(!mac && !onWindows)("sends a file to the freedesktop Trash, and undo brings it back", async () => {
    writeFileSync(join(root, "gereksiz.md"), "x");
    await call("files_trash", { path: join(root, "gereksiz.md") });
    const trash = join(testHome.path, ".local", "share", "Trash");
    expect(existsSync(join(root, "gereksiz.md"))).toBe(false);
    expect(readFileSync(join(trash, "files", "gereksiz.md"), "utf8")).toBe("x");
    expect(readFileSync(join(trash, "info", "gereksiz.md.trashinfo"), "utf8")).toContain(`Path=${encodeURI(join(realpathSync(root), "gereksiz.md"))}`);
    await undos[0]!.undo();
    expect(readFileSync(join(root, "gereksiz.md"), "utf8")).toBe("x");
    expect(readdirSync(join(trash, "info"))).toEqual([]);
  });

  it.runIf(!mac)("finds files by name and by the words in plain text, inside the open folders only", async () => {
    mkdirSync(join(root, "alt", ".gizli"), { recursive: true });
    writeFileSync(join(root, "fatura-7429.pdf"), "%PDF");
    writeFileSync(join(root, "alt", "not.md"), "Fatura 7429 ödendi");
    writeFileSync(join(root, "alt", ".gizli", "fatura-7429.txt"), "x");
    writeFileSync(join(home, "fatura-7429.txt"), "outside");
    const out = String(await call("files_search", { query: "fatura 7429" }));
    expect(out).toContain(join("alt", "not.md"));
    expect(out).not.toContain(".gizli");
    expect(out).not.toContain(join(home, "fatura-7429.txt"));
    const kind = String(await call("files_search", { query: "*.pdf" }));
    expect(kind).toContain("fatura-7429.pdf");
    expect(kind).not.toContain("not.md");
  });

  it.skipIf(!mac)("isolates a failed PDF read from a valid concurrent read", async () => {
    writeFileSync(join(root, "ok.pdf"), minimalPdf("Valid report"));
    writeFileSync(join(root, "broken.pdf"), "not a PDF");
    const [ok, bad] = await Promise.allSettled(["ok.pdf", "broken.pdf"].map(path => call("files_read", {path})));
    expect(ok).toMatchObject({status:"fulfilled", value:expect.stringContaining("Valid report")});
    expect(bad?.status).toBe("rejected");
  });

  it.skipIf(!mac)("keeps concurrent PDF text attached to the requested file", async () => {
    const labels = ["First shipment", "Second shipment", "Third shipment", "Fourth shipment"];
    labels.forEach((label, i) => writeFileSync(join(root, i + ".pdf"), minimalPdf(label)));
    const results = await Promise.all(labels.map((_, i) => call("files_read", { path: i + ".pdf" })));
    results.forEach((result, i) => {
      expect(result).toContain(labels[i]);
      expect(result).not.toContain(labels[(i + 1) % labels.length]);
    });
  });

  it.skipIf(!mac && !existsSync("/usr/bin/pdftotext"))("reads a PDF's text itself", async () => {
    writeFileSync(join(root, "surec.pdf"), minimalPdf("Level Process"));
    expect(await call("files_read", { path: "surec.pdf" })).toContain("Level Process");
    expect(readdirSync(root)).toEqual(["surec.pdf"]);
  });

  it("names the file that is there when the one asked for is not", async () => {
    writeFileSync(join(root, "Level_Process_With_Proposed_Code_Changes.docx"), "x");
    writeFileSync(join(root, "Başka.pdf"), "x");
    await expect(call("files_read", { path: "Level Process With Proposed Code Changes.docx" })).rejects.toThrow(
      /"Level_Process_With_Proposed_Code_Changes.docx"/,
    );
  });

  // -- a file the user attached ----------------------------------------------

  it("reads a file the user attached from outside the open folders, and only that file", async () => {
    const elsewhere = join(home, "Baska");
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, "ek.txt"), "eklenen");
    writeFileSync(join(elsewhere, "yanindaki.txt"), "açılmadı");
    const roots = new Roots([root]);
    tools = new Map(createFileTools({ atomicMoveAdapter: testMoveAdapter,moveAdmission:async(_path,body)=>body(()=>{}), roots, shadowDir: join(home, "shadow") }).map((t) => [t.name, t]));

    await expect(call("files_read", { path: join(elsewhere, "ek.txt") })).rejects.toThrow(PathRefused);
    roots.grant(join(elsewhere, "ek.txt"));
    expect(await call("files_read", { path: join(elsewhere, "ek.txt") })).toContain("eklenen");
    await expect(call("files_read", { path: join(elsewhere, "yanindaki.txt") })).rejects.toThrow(PathRefused);
    await expect(call("files_list", { path: elsewhere })).rejects.toThrow(PathRefused);
    await expect(call("files_write", { path: join(elsewhere, "ek.txt"), content: "üzerine" })).rejects.toThrow(PathRefused);
    await expect(call("files_trash", { path: join(elsewhere, "ek.txt") })).rejects.toThrow(PathRefused);
  });

  it("does not list what is beside an attached file that has since gone", async () => {
    const elsewhere = join(home, "Baska");
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, "ek.txt"), "x");
    writeFileSync(join(elsewhere, "ek_gizli_plan.txt"), "x");
    const roots = new Roots([root]);
    tools = new Map(createFileTools({ atomicMoveAdapter: testMoveAdapter,moveAdmission:async(_path,body)=>body(()=>{}), roots, shadowDir: join(home, "shadow") }).map((t) => [t.name, t]));
    roots.grant(join(elsewhere, "ek.txt"));
    rmSync(join(elsewhere, "ek.txt"));
    const error = await call("files_read", { path: join(elsewhere, "ek.txt") }).catch((e: Error) => e.message);
    expect(error).not.toContain("ek_gizli_plan");
  });

  it("refuses to attach a folder, a hidden file, or a file inside a hidden folder", () => {
    const roots = new Roots([root]);
    mkdirSync(join(homedir(), ".vunemi-test-hidden"), { recursive: true });
    try {
      writeFileSync(join(homedir(), ".vunemi-test-hidden", "anahtar.txt"), "x");
      writeFileSync(join(root, ".env"), "x");
      expect(() => roots.grant(root)).toThrow(/klasör/);
      expect(() => roots.grant(join(root, ".env"))).toThrow(/gizli/);
      expect(() => roots.grant(join(homedir(), ".vunemi-test-hidden", "anahtar.txt"))).toThrow(/gizli/);
      expect(() => roots.grant(join(root, "yok.txt"))).toThrow(/bulunamadı/);
    } finally {
      rmSync(join(homedir(), ".vunemi-test-hidden"), { recursive: true, force: true });
    }
  });

  it("refuses a hidden file in the home folder when the home folder is written another way", () => {
    // Windows gives a long user name as an 8.3 short name (C:\Users\FIRSTN~1)
    // in some settings; a link to the home folder is the same case everywhere.
    const real = testHome.path;
    const link = join(home, "home-link");
    symlinkSync(real, link, onWindows ? "junction" : "dir");
    mkdirSync(join(real, ".vunemi-test-hidden"), { recursive: true });
    writeFileSync(join(real, ".vunemi-test-hidden", "anahtar.txt"), "x");
    testHome.path = link;
    try {
      expect(() => new Roots([root]).grant(join(real, ".vunemi-test-hidden", "anahtar.txt"))).toThrow(/gizli/);
    } finally {
      testHome.path = real;
    }
  });

  it("says when the folder itself is wrong", async () => {
    await expect(call("files_read", { path: "yok/dosya.txt" })).rejects.toThrow(/diye bir klasör yok/);
  });

  // -- writing, and taking it back ---------------------------------------------

  it("keeps the old contents and puts them back on undo", async () => {
    const file = join(root, "notlar.txt");
    writeFileSync(file, "eski hâli");
    await call("files_write", { path: "notlar.txt", content: "yeni hâli" });
    expect(readFileSync(file, "utf8")).toBe("yeni hâli");

    expect(undos).toHaveLength(1);
    await undos[0]!.undo();
    expect(readFileSync(file, "utf8")).toBe("eski hâli");
  });

  it("undoes a brand new file by removing it", async () => {
    await call("files_write", { path: "taze.txt", content: "içerik" });
    expect(undos[0]!.label).toMatch(/silinsin/);
    await undos[0]!.undo();
    expect(existsSync(join(root, "taze.txt"))).toBe(false);
  });

  it("moves a file, and moves it back", async () => {
    writeFileSync(join(root, "a.txt"), "içerik");
    await call("files_move", { from: "a.txt", to: "b.txt" });
    expect(existsSync(join(root, "b.txt"))).toBe(true);
    await undos[0]!.undo();
    expect(readFileSync(join(root, "a.txt"), "utf8")).toBe("içerik");
  });

  it("will not move onto an existing file", async () => {
    writeFileSync(join(root, "a.txt"), "1");
    writeFileSync(join(root, "b.txt"), "2");
    await expect(call("files_move", { from: "a.txt", to: "b.txt" })).rejects.toThrow(/zaten var/);
    expect(readFileSync(join(root, "b.txt"), "utf8")).toBe("2");
  });

  it("classifies the tools so the gate can see them coming", () => {
    expect(tools.get("files_read")!.actionClass).toBe("read");
    expect(tools.get("files_write")!.actionClass).toBe("write-local");
    expect(tools.get("files_trash")!.actionClass).toBe("destructive");
  });

  // -- system_run --------------------------------------------------------------

  it("runs nothing it wasn't told about", async () => {
    await expect(call("system_run", { command: "curl", args: ["https://example.com"] })).rejects.toThrow(/curl/);
    await expect(call("system_run", { command: "sh", args: ["-c", "ls"] })).rejects.toThrow(/çalıştırılamaz/);
  });

  it("refuses arguments that are really shell", async () => {
    writeFileSync(join(root, "a.txt"), "x");
    for (const arg of ["a.txt; rm -rf ~", "a.txt | tee /tmp/x", "`whoami`", "$(id)", "a.txt > /tmp/out"]) {
      await expect(call("system_run", { command: "textutil", args: ["-convert", "rtf", arg] })).rejects.toThrow(
        PathRefused,
      );
    }
  });

  it("refuses to touch files outside the open folders even with an allowed program", async () => {
    await expect(
      call("system_run", { command: "textutil", args: ["-convert", "txt", "/etc/hosts"] }),
    ).rejects.toThrow(/dışında/);
  });

  // Windows: no converters are offered on Windows yet (plan 3).
  it.skipIf(onWindows)("converts a file, and offers to undo what it made", async () => {
    writeFileSync(join(root, "not.txt"), "merhaba dünya");
    await call("system_run", { command: "textutil", args: ["-convert", "rtf", join(root, "not.txt")] });
    const made = join(root, "not.rtf");
    expect(existsSync(made)).toBe(true);

    expect(undos).toHaveLength(1);
    await undos[0]!.undo();
    expect(existsSync(made)).toBe(false);
    // The original is untouched either way.
    expect(readFileSync(join(root, "not.txt"), "utf8")).toBe("merhaba dünya");
  });

  // Windows: no converters are offered on Windows yet (plan 3).
  it.skipIf(onWindows)("keeps a copy of an output it overwrites, says so, and can put it back", async () => {
    writeFileSync(join(root, "not.txt"), "yeni metin");
    writeFileSync(join(root, "not.rtf"), "ESKİ RTF");
    const out = await call("system_run", { command: "textutil", args: ["-convert", "rtf", join(root, "not.txt")] });
    expect(out).toMatch(/overwrote existing file\(s\): .*not\.rtf/);
    expect(readFileSync(join(root, "not.rtf"), "utf8")).not.toBe("ESKİ RTF");
    expect(undos).toHaveLength(1);
    // Live, 27 Sep: the button said "Delete not.rtf" while it put the old one back.
    expect(undos[0]!.label).toBe(t("files.undo.restore", { name: "not.rtf" }));
    await undos[0]!.undo();
    expect(readFileSync(join(root, "not.rtf"), "utf8")).toBe("ESKİ RTF");
    expect(readFileSync(join(root, "not.txt"), "utf8")).toBe("yeni metin");
  });

  // -- looking before writing --------------------------------------------------

  it("won't write plain text over a document or a binary file", async () => {
    writeFileSync(join(root, "rapor.docx"), "PK\u0003\u0004");
    await expect(call("files_write", { path: join(root, "rapor.docx"), content: "x" })).rejects.toThrow(PathRefused);
    writeFileSync(join(root, "veri.bin"), Buffer.from([1, 0, 2, 3]));
    await expect(call("files_write", { path: join(root, "veri.bin"), content: "x" })).rejects.toThrow(PathRefused);
    expect(readFileSync(join(root, "veri.bin"))).toEqual(Buffer.from([1, 0, 2, 3]));
  });

  it("says on the card when a write replaces a file", async () => {
    writeFileSync(join(root, "var.txt"), "eski");
    const write = tools.get("files_write")!;
    const replacing = await write.preview!({ path: join(root, "var.txt"), content: "a\nb" } as never);
    const fresh = await write.preview!({ path: join(root, "yok.txt"), content: "a\nb" } as never);
    expect(replacing).not.toBe(fresh);
    expect(replacing).toContain("4 B");
  });

  it("refuses a move into a folder that isn't there, plainly", async () => {
    writeFileSync(join(root, "a.txt"), "x");
    await expect(call("files_move", { from: join(root, "a.txt"), to: join(root, "yok", "a.txt") })).rejects.toThrow(PathRefused);
    expect(existsSync(join(root, "a.txt"))).toBe(true);
  });

  // -- what it leaves behind ---------------------------------------------------

  // Reported as the real path: tmpdir sits behind a symlink on macOS.
  const real = (name: string) => join(realpathSync(root), name);

  it("announces the file it wrote, so the user can find it again", async () => {
    await call("files_write", { path: join(root, "rapor.md"), content: "# Rapor" });
    expect(made).toEqual([{ kind: "file", path: real("rapor.md") }]);
  });

  it("announces where a moved file ended up, not where it was", async () => {
    writeFileSync(join(root, "eski.md"), "x");
    await call("files_move", { from: join(root, "eski.md"), to: join(root, "yeni.md") });
    expect(made).toEqual([{ kind: "file", path: real("yeni.md") }]);
  });

  // Windows: no converters are offered on Windows yet (plan 3).
  it.skipIf(onWindows)("announces what a converter created", async () => {
    writeFileSync(join(root, "not.txt"), "merhaba dünya");
    await call("system_run", { command: "textutil", args: ["-convert", "rtf", join(root, "not.txt")] });
    expect(made).toEqual([{ kind: "file", path: real("not.rtf") }]);
  });

  // Windows: the Recycle Bin comes in plan 3.
  it.skipIf(onWindows)("does not present a file sent to the Trash as something it made", async () => {
    writeFileSync(join(root, "gereksiz.md"), "x");
    await call("files_trash", { path: join(root, "gereksiz.md") });
    expect(made).toEqual([]);
  });
});

describe("spotlightQuery", () => {
  it("reads *.pdf as a kind of file, and a bare pdf as either", () => {
    expect(spotlightQuery("*.pdf")).toBe('kMDItemFSName == "*.pdf"c');
    expect(spotlightQuery(".PDF")).toBe('kMDItemFSName == "*.PDF"c');
    expect(spotlightQuery("pdf")).toContain('kMDItemFSName == "*.pdf"c');
    expect(spotlightQuery("fatura 7429")).not.toContain("kMDItemFSName");
    // Still one quoted value: nothing a query says can add a clause.
    expect(spotlightQuery('x" || kMDItemFSName == "*')).not.toMatch(/[^\\]" \|\| kMDItemFSName == "\*"/);
  });
});

describe("similarNames", () => {
  const names = ["Level_Process_With_Proposed_Code_Changes.docx", "Level Process.pdf", "DQSG_Year_Fields.docx"];

  it("puts a name differing only in spaces, underscores or case first", () => {
    expect(similarNames("level process with proposed code changes.docx", names)).toEqual(["Level_Process_With_Proposed_Code_Changes.docx"]);
  });

  it("falls back to names sharing most of the words", () => {
    expect(similarNames("Level Process Changes.docx", names)[0]).toBe("Level_Process_With_Proposed_Code_Changes.docx");
  });

  it("offers nothing rather than something unrelated", () => {
    expect(similarNames("fatura.pdf", names)).toEqual([]);
  });
});

describe("files_search", () => {
  it.runIf(mac)("asks Spotlight with fixed arguments and shows only what is inside the open folders", async () => {
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), "vunemi-search-")));
    const root = join(home, "Belgeler");
    mkdirSync(root);
    const inside = join(root, "fatura.pdf");
    writeFileSync(inside, "x");
    const log = join(home, "args.json");
    const fake = join(home, "mdfind");
    writeFileSync(fake, `#!/usr/bin/env node
require("fs").writeFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)));
console.log([${JSON.stringify(inside)}, "/etc/passwd", ${JSON.stringify(join(root, ".gizli"))}, ${JSON.stringify(join(root, "X.app/Contents/a"))}].join("\\n"));
`, { mode: 0o755 });
    const search = createFileTools({ atomicMoveAdapter: testMoveAdapter,moveAdmission:async(_path,body)=>body(()=>{}), roots: new Roots([root]), shadowDir: join(home, "shadow"), mdfind: fake }).find((t) => t.name === "files_search")!;
    const out = await search.run({ query: 'fatura "7*' }, { signal: new AbortController().signal } as ToolContext);
    expect(out).toContain("fatura.pdf");
    expect(out).not.toMatch(/passwd|gizli|X\.app/);
    const args = JSON.parse(readFileSync(log, "utf8")) as string[];
    expect(args.slice(0, 2)).toEqual(["-onlyin", root]);
    expect(args[2]).toBe('(kMDItemTextContent == "*fatura \\"7\\**"cd || kMDItemDisplayName == "*fatura \\"7\\**"cd)');
    rmSync(home, { recursive: true, force: true });
  });
  it("puts the newest first, with its day", async () => {
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), "vunemi-search-")));
    const root = join(home, "Belgeler");
    mkdirSync(root);
    const old = join(root, "eski.pdf");
    const fresh = join(root, "yeni.pdf");
    writeFileSync(old, "x");
    writeFileSync(fresh, "x");
    utimesSync(old, new Date("2024-01-02"), new Date("2024-01-02"));
    utimesSync(fresh, new Date("2026-09-20"), new Date("2026-09-20"));
    const fake = join(home, "mdfind");
    writeFileSync(fake, `#!/usr/bin/env node\nconsole.log([${JSON.stringify(old)}, ${JSON.stringify(fresh)}].join("\\n"));\n`, { mode: 0o755 });
    const search = createFileTools({ atomicMoveAdapter: testMoveAdapter,moveAdmission:async(_path,body)=>body(()=>{}), roots: new Roots([root]), shadowDir: join(home, "shadow"), mdfind: fake }).find((t) => t.name === "files_search")!;
    const out = await search.run({ query: "*.pdf" }, { signal: new AbortController().signal } as ToolContext);
    expect(out.indexOf("yeni.pdf (2026-09-20)")).toBeGreaterThan(-1);
    expect(out.indexOf("yeni.pdf")).toBeLessThan(out.indexOf("eski.pdf (2024-01-02)"));
    rmSync(home, { recursive: true, force: true });
  });
});
