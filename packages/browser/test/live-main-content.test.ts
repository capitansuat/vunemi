/**
 * page_read's main content, in a real headless Chrome. Skipped unless
 * VUNEMI_LIVE_BROWSER=1, since it launches a browser. Synthetic pages: a job
 * advert inside the usual chrome, and a results list with no <main>.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BrowserController } from "../src/controller.js";
import { launchIsolatedChrome } from "../src/chrome.js";
import { WHOLE_PAGE_MARK } from "../src/main-content.js";

const CHROME = `
  <header><a href="/">Jobs Example</a> <a href="/login">Sign in to Jobs Example</a></header>
  <nav><a href="/a">Browse all categories</a> <a href="/b">Career advice</a></nav>
  <div id="cookie-banner">We use cookies to improve your experience. Accept all cookies?</div>`;
const FOOTER = `<footer>About us · Privacy policy · Terms of use · Copyright Jobs Example</footer>`;

const PAGES: Record<string, string> = {
  "/stats": `<main><div role="grid" aria-label="Period 5"><div role="row"><span role="columnheader"><button>Day</button></span><span role="columnheader">Private</span><span role="columnheader">Total</span></div><div role="row"><span role="gridcell">12</span><span role="gridcell" hidden>secret</span><span role="gridcell">1135</span></div></div><p><span>0</span><span>0</span></p><button>K 12 points</button><table><tr><th colspan="2">Period</th></tr><tr><td>B</td><td>42</td></tr></table></main>`,
  "/job": `<title>Accountant at Acme</title>${CHROME}
    <main>
      <h1>Accountant</h1>
      <p><strong>Company:</strong> Acme Ltd</p>
      <p><strong>Salary:</strong> 40,000 a year</p>
      <p><del>Apply by 1 May</del> <s>2 May</s> Apply by 3 May</p>
      <h2>Requirements</h2>
      <ul><li>Three years in practice</li><li>A chartered qualification</li></ul>
      <p><a href="https://jobs.example/apply/1">Apply for this job</a></p>
    </main>
    <aside><h3>Similar jobs</h3><p>Bookkeeper at Other Corp, Payroll clerk at Third Inc</p></aside>${FOOTER}`,
  "/results": `<title>Results</title>${CHROME}
    <div class="layout"><div class="results">
      <div class="card"><h3>Accountant, Acme Ltd</h3><p>London. 40,000 a year. Three years in practice, chartered qualification required for this role.</p></div>
      <div class="card"><h3>Analyst, Beta plc</h3><p>Leeds. 35,000 a year. Two years of financial modelling and strong spreadsheet skills required.</p></div>
      <div class="card"><h3>Auditor, Gamma LLP</h3><p>Bristol. 45,000 a year. Statutory audit experience across mid-sized clients required.</p></div>
    </div></div>${FOOTER}`,
};

const live = process.env.VUNEMI_LIVE_BROWSER === "1";

describe.skipIf(!live)("page_read's main content, in live Chrome", () => {
  let backend: Awaited<ReturnType<typeof launchIsolatedChrome>>;
  let profile = "";
  let browser: BrowserController;

  beforeAll(async () => {
    profile = mkdtempSync(join(tmpdir(), "vunemi-content-"));
    backend = await launchIsolatedChrome({ userDataDir: profile, headless: true });
    browser = new BrowserController(async () => backend);
  }, 60_000);

  afterAll(async () => {
    await browser?.dispose();
    await backend?.close();
    rmSync(profile, { recursive: true, force: true });
  });

  const read = async (path: string) => {
    // Static fixtures only. No HTTP listener or changes to the local navigation policy.
    const id = await backend.openTab("about:blank");
    const session = await backend.attach(id);
    await session.send("Runtime.evaluate", {expression: "document.body.innerHTML=" + JSON.stringify(PAGES[path])});
    browser.follow(id);
    const out = await browser.read(100_000);
    const at = out.indexOf(WHOLE_PAGE_MARK);
    return { shown: out.slice(0, at), whole: out.slice(at + WHOLE_PAGE_MARK.length) };
  };

  it("keeps headers, gaps, separate numeric nodes and numeric controls", async () => {
    const {shown} = await read("/stats");
    for (const value of ["Period 5","| Day | Private | Total |","| 12 |  | 1135 |","0 | 0","K 12 points","[Unaligned row]"]) expect(shown).toContain(value);
    expect(shown).not.toContain("secret");
  }, 60_000);

  it("reads a job advert's <main> as Markdown, without the page around it", async () => {
    const { shown, whole } = await read("/job");
    expect(shown).toContain("# Accountant");
    expect(shown).toContain("**Company:** Acme Ltd");
    expect(shown).toContain("**Salary:** 40,000 a year");
    expect(shown).toContain("~~Apply by 1 May~~ ~~2 May~~ Apply by 3 May");
    expect(shown).toContain("- Three years in practice");
    expect(shown).toContain("[Apply for this job](https://jobs.example/apply/1)");
    expect(shown).toContain("[Read: main]");
    for (const chrome of ["Browse all categories", "cookies", "Similar jobs", "Privacy policy", "Sign in to Jobs Example"]) expect(shown).not.toContain(chrome);
    expect(whole).toContain("Accept all cookies");
  }, 60_000);

  it("reads a results list with no <main> without its header and footer, never empty", async () => {
    const { shown } = await read("/results");
    expect(shown).toMatch(/\[Read: (dense|text)\]/);
    for (const job of ["Accountant, Acme Ltd", "Analyst, Beta plc", "Auditor, Gamma LLP"]) expect(shown).toContain(job);
    for (const chrome of ["Browse all categories", "cookies", "Privacy policy"]) expect(shown).not.toContain(chrome);
  }, 60_000);
});
