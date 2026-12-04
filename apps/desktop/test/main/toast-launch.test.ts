import { describe, expect, it, vi } from "vitest";
import { launchFromArgv, OPEN_URL, PendingOpen, parseLaunchUrl, registerToastLaunch, routeLaunch, TOAST_APP_ID, watchLaunchUrl } from "../../src/main/toast-launch.js";
import { cutText, escapeXml, toastXml, xmlText } from "../../src/main/toast-xml.js";

const ID = "3f2a9c1e-7b4d-4e8a-9c21-0d5e6f7a8b9c";

describe("a toast's launch URL", () => {
  it("names a watch by its id, or only opens Vunemi", () => {
    expect(watchLaunchUrl(ID)).toBe(`vunemi://watch/${ID}`);
    expect(OPEN_URL).toBe("vunemi://open");
    // An id the store would never make is not put in a URL.
    expect(watchLaunchUrl("../x")).toBe(OPEN_URL);
    expect(watchLaunchUrl(`${ID}?a=1`)).toBe(OPEN_URL);
  });

  it("reads back exactly what it wrote", () => {
    expect(parseLaunchUrl(`vunemi://watch/${ID}`)).toEqual({ kind: "watch", id: ID });
    // Windows may add a closing slash.
    expect(parseLaunchUrl(`vunemi://watch/${ID}/`)).toEqual({ kind: "watch", id: ID });
    expect(parseLaunchUrl("vunemi://open")).toEqual({ kind: "open" });
    expect(parseLaunchUrl("vunemi://open/")).toEqual({ kind: "open" });
  });

  it("anything else of its scheme only opens the window", () => {
    for (const raw of [
      "vunemi://watch/../x",
      `vunemi://watch/../${ID}`,
      `vunemi://watch/${ID}/..`,
      `vunemi://watch/%2e%2e/${ID}`,
      `vunemi://watch/${ID}?x=1`,
      `vunemi://watch/${ID}#frag`,
      `vunemi://watch/${ID}/more`,
      `vunemi://watch//${ID}`,
      `vunemi://watch/${ID.toUpperCase()}`,
      `VUNEMI://WATCH/${ID}`,
      `vunemi://WATCH/${ID}`,
      `vunemi://user@watch/${ID}`,
      `vunemi://watch:80/${ID}`,
      `vunemi:watch/${ID}`,
      `vunemi:///watch/${ID}`,
      `vunemi://run/${ID}`,
      `vunemi://chat/${ID}`,
      `vunemi://settings`,
      "vunemi://watch/",
      "vunemi://watch/1",
      `vunemi://watch/${ID} --remote-debugging-port=9333`,
      `vunemi://watch/${ID}\n`,
      `vunemi://watch/<script>`,
      "vunemi://",
      "vunemi:",
    ]) {
      expect(parseLaunchUrl(raw), raw).toEqual({ kind: "open" });
    }
  });

  it("another scheme is not ours", () => {
    expect(parseLaunchUrl(`https://watch/${ID}`)).toBeNull();
    expect(parseLaunchUrl(`file:///C:/vunemi://watch/${ID}`)).toBeNull();
    expect(parseLaunchUrl("--flag")).toBeNull();
    expect(parseLaunchUrl("")).toBeNull();
  });
});

describe("a launch from the command line", () => {
  it("finds the URL among Chromium's switches", () => {
    expect(launchFromArgv(["C:\\Vunemi\\Vunemi.exe", "--", `vunemi://watch/${ID}`])).toEqual({ kind: "watch", id: ID });
    expect(launchFromArgv(["C:\\Vunemi\\Vunemi.exe", "--allow-file-access-from-files", "vunemi://open/"])).toEqual({ kind: "open" });
    // Uppercase scheme from somewhere else: still ours, so the window opens, but nothing is acted on.
    expect(launchFromArgv(["Vunemi.exe", `VUNEMI://watch/${ID}`])).toEqual({ kind: "open" });
  });

  it("none at all is a plain start", () => {
    expect(launchFromArgv(["C:\\Vunemi\\Vunemi.exe"])).toBeNull();
    expect(launchFromArgv(["Vunemi.exe", "--remote-debugging-port=9333"])).toBeNull();
    expect(launchFromArgv([])).toBeNull();
  });
});

describe("what a launch may do", () => {
  const has = (id: string) => id === ID;

  it("opens a watch's row only when it exists and Vunemi is unlocked", () => {
    expect(routeLaunch({ kind: "watch", id: ID }, { locked: false, has })).toEqual({ kind: "watch", id: ID });
    expect(routeLaunch({ kind: "watch", id: "6b1c0f2e-1111-4222-8333-944455556666" }, { locked: false, has })).toEqual({ kind: "show" });
    expect(routeLaunch({ kind: "watch", id: ID }, { locked: true, has })).toEqual({ kind: "show" });
    expect(routeLaunch({ kind: "open" }, { locked: false, has })).toEqual({ kind: "show" });
  });
});

describe("registering for toasts", () => {
  const fakeApp = () => ({ setAppUserModelId: vi.fn(), setAsDefaultProtocolClient: vi.fn(() => true) });

  it("an installed or copied Windows app: its installer's id, and the scheme for this copy", () => {
    const app = fakeApp();
    expect(registerToastLaunch(app, { platform: "win32", packaged: true, execPath: "C:\\V\\Vunemi.exe" })).toBe(true);
    expect(app.setAppUserModelId).toHaveBeenCalledWith(TOAST_APP_ID);
    expect(TOAST_APP_ID).toBe("com.vunemi.app");
    // Nothing after the URL is ever read as a switch.
    expect(app.setAsDefaultProtocolClient).toHaveBeenCalledWith("vunemi", "C:\\V\\Vunemi.exe", ["--"]);
  });

  it("a development run keeps Electron's own id and takes no scheme from the installed app", () => {
    const app = fakeApp();
    expect(registerToastLaunch(app, { platform: "win32", packaged: false, execPath: "electron.exe" })).toBe(false);
    expect(app.setAppUserModelId).not.toHaveBeenCalled();
    expect(app.setAsDefaultProtocolClient).not.toHaveBeenCalled();
  });

  it("the Mac and Linux are left as they are", () => {
    for (const platform of ["darwin", "linux"] as const) {
      const app = fakeApp();
      expect(registerToastLaunch(app, { platform, packaged: true, execPath: "/x" })).toBe(false);
      expect(app.setAppUserModelId).not.toHaveBeenCalled();
      expect(app.setAsDefaultProtocolClient).not.toHaveBeenCalled();
    }
  });
});

describe("a toast's XML", () => {
  it("escapes all five", () => {
    expect(escapeXml(`a & b < c > d " e ' f`)).toBe("a &amp; b &lt; c &gt; d &quot; e &apos; f");
    expect(escapeXml("&amp;")).toBe("&amp;amp;");
  });

  it("carries the title, the body and the launch URL, opened through the scheme", () => {
    expect(toastXml({ title: "Watch: Lamp", body: "The price fell from £49.00 to £44.00.", launch: watchLaunchUrl(ID) })).toBe(
      `<toast activationType="protocol" launch="vunemi://watch/${ID}"><visual><binding template="ToastGeneric"><text>Watch: Lamp</text><text>The price fell from £49.00 to £44.00.</text></binding></visual></toast>`,
    );
  });

  it("an empty body (locked) adds no line", () => {
    expect(toastXml({ title: "T", body: "", launch: OPEN_URL })).toBe(
      `<toast activationType="protocol" launch="vunemi://open"><visual><binding template="ToastGeneric"><text>T</text></binding></visual></toast>`,
    );
  });

  it("a page's text can't add an element or an attribute", () => {
    const body = `</text></binding></visual><actions><action content="x" activationType="protocol" arguments="ms-settings:"/></actions><visual><binding template="ToastGeneric"><text>`;
    const title = `" launch="https://evil.example`;
    const xml = toastXml({ title, body, launch: OPEN_URL });
    expect(xml).not.toContain("<action");
    expect(xml).not.toContain(`launch="https://evil`);
    expect(xml.match(/</g)?.length).toBe(xml.match(/<\/?(toast|visual|binding|text)\b/g)?.length);
    expect(xml).toContain("&lt;/text&gt;&lt;/binding&gt;");
    expect(xml).toContain("&quot; launch=&quot;https://evil.example");
  });

  it("refuses a launch URL that isn't one of its own", () => {
    expect(() => toastXml({ title: "T", body: "", launch: "https://evil.example" })).toThrow();
    expect(() => toastXml({ title: "T", body: "", launch: `vunemi://watch/${ID}?x=1` })).toThrow();
  });

  it("drops what XML 1.0 forbids, so Windows never rejects the toast", () => {
    expect(xmlText("a\u0001b\u001bc\u000cd")).toBe("abcd");
    expect(xmlText("tab\tline\nret\r")).toBe("tab\tline\nret\r");
    expect(xmlText("x\uFFFEy\uFFFFz")).toBe("xyz");
    expect(xmlText("a\uD83D")).toBe("a");
    expect(xmlText("\uDE00b")).toBe("b");
    expect(xmlText("ok \u{1F600} £")).toBe("ok \u{1F600} £");
    const xml = toastXml({ title: "T\u0001", body: "a\uD83D\uFFFE", launch: OPEN_URL });
    expect(xml).toContain("<text>T</text><text>a</text>");
    // A body that is nothing but forbidden characters adds no line.
    expect(toastXml({ title: "T", body: "\u0001", launch: OPEN_URL })).not.toContain("<text></text>");
  });
});

describe("cutting a text", () => {
  it("never leaves half of a surrogate pair", () => {
    expect(cutText("ab\u{1F600}cd", 3)).toBe("ab");
    expect(cutText("ab\u{1F600}cd", 4)).toBe("ab\u{1F600}");
    expect(cutText("abc", 5)).toBe("abc");
    expect(cutText("abcdef", 3)).toBe("abc");
  });
});

describe("a watch to open while the window is still loading", () => {
  const has = (id: string) => id === ID;

  it("is kept until the page asks, once", () => {
    const pending = new PendingOpen();
    expect(pending.take(has)).toBeNull();
    pending.keep(ID);
    expect(pending.take(has)).toBe(ID);
    expect(pending.take(has)).toBeNull();
  });

  it("is dropped when the watch is gone by then", () => {
    const pending = new PendingOpen();
    pending.keep(ID);
    expect(pending.take(() => false)).toBeNull();
    expect(pending.take(has)).toBeNull();
  });

  it("the latest one wins", () => {
    const pending = new PendingOpen();
    pending.keep("6b1c0f2e-1111-4222-8333-944455556666");
    pending.keep(ID);
    expect(pending.take(() => true)).toBe(ID);
  });
});
