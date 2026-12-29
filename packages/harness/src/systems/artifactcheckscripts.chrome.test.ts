import { existsSync, mkdtempSync, readdirSync, readlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { CdpClient, findChrome, type CdpEvent } from "@kos/browser";
import { wrapperDocument, type HtmlPage } from "@kos/shared";

import Database from "better-sqlite3";

import { ArtifactChecker, hostDocument, reportWords } from "./artifactcheck.js";
import { PLANTED, PROMPT, RM, checkerOf, expectPlanted, pageLib, scripted } from "./artifactchecktest.js";
import { MALFORMED, startedFrame } from "./artifactframe.js";
import { SealedTab } from "./exportrender.js";
import { PageQueries } from "./pagequeries.js";

/**
 * artifacts.check in a real Chrome, on pages that run scripts of their own,
 * one that draws late watched as long as KOS watches: a page written the way the guide
 * says, which must come back clean, pages planted with one problem each,
 * pages that query, and the check's Chrome itself. Skipped without Chrome.
 */

/** A page written to the guide: KOS's tokens, sections set apart by rules, nothing literal, nothing empty. */
const GOOD = `<style>
/* layout: one column, the log over its table */
main{max-width:640px;display:flex;flex-direction:column;gap:12px}
p{color:var(--muted)} section{border-top:1px solid var(--line);padding-top:12px} .entry{border:1px solid var(--line);border-radius:var(--r-md);padding:12px;background:var(--panel)}
</style><main><h1>Garden log</h1><a id="jump" href="#days">Jump to the days</a><p>Watering, week of 3 November.</p><div class="entry">Tomatoes: 2 L on Monday</div><section><table id="days"><tr><th>Day</th><th>Litres</th></tr><tr><td>Mon</td><td>2</td></tr></table></section></main>
<script>jump.click();kos.query("SELECT 1 AS n").then(function(r){document.querySelector("p").textContent += " " + r.rows.length + " row."})</script>`;
/** A page whose chart comes from a timer half a second after it has loaded, wider than any window. */
const LATE = `<h1>Late</h1><p>Drawn in a moment.</p><script>addEventListener("load", function () { setTimeout(function () { var d = document.createElement("div"); d.className = "strip"; d.style.cssText = "width:1800px;height:40px;background:var(--panel)"; d.textContent = "a strip"; document.body.append(d); }, 500); })</script>`;
const chrome = findChrome(undefined);
const SCRIPTED = Object.keys(PLANTED).filter(scripted);

describe.skipIf(!chrome)("artifacts.check in Chrome", () => {
  let checker: ArtifactChecker;
  let done: (() => Promise<void>) | undefined;

  beforeAll(() => {
    const pages: Record<string, HtmlPage> = { good: { id: "good", title: "Garden log", html: GOOD } };
    for (const id of SCRIPTED) pages[id] = { id, title: id, html: PLANTED[id]!.html };
    ({ checker, done } = checkerOf(pages, PROMPT));
  });

  afterAll(() => done?.());

  it("finds nothing wrong with a page written to the guide (whose #id link scrolls, not leaves), and keeps its four captures", async () => {
    const report = await checker.check("good");
    expect(report.findings).toEqual([]);
    for (const k of ["desktop-light", "desktop-dark", "phone-light", "phone-dark"] as const) expect(existsSync(report.captures[k])).toBe(true);
    // The gallery's thumbnail, the desktop render again at 900 px, in each theme.
    for (const theme of ["light", "dark"]) expect(existsSync(join(dirname(report.captures["desktop-light"]), `thumb-${theme}.jpg`))).toBe(true);
    expect(reportWords(report)).toMatch(/Nothing to fix.*do not check again/);
    const tool = await checker.tool("good");
    expect(tool.images).toHaveLength(2);
    // After a patch, a clean check is its words alone.
    const quiet = await checker.tool("good", { patch: true });
    expect(quiet.images).toBeUndefined();
    expect(quiet.text).not.toMatch(/pictures/);
  }, 45_000);

  it("waits for a page from when it is sent there, however long its tab took to make ready", async () => {
    const send = CdpClient.prototype.send;
    const slow = vi.spyOn(CdpClient.prototype, "send").mockImplementation(async function (this: CdpClient, ...args: Parameters<typeof send>) {
      const answer = await send.apply(this, args);
      if (args[0] === "Emulation.setEmulatedMedia") await new Promise((r) => setTimeout(r, 900));
      return answer;
    } as typeof send);
    const { checker: patient, done: over } = checkerOf({ late: { id: "late", title: "Late", html: LATE } });
    try {
      expect((await patient.check("late")).findings.map((f) => f.kind)).toContain("overflow");
      expect(slow.mock.calls.some(([method]) => method === "Emulation.setEmulatedMedia")).toBe(true);
    } finally {
      slow.mockRestore();
      await over();
    }
  }, 45_000);

  it.each(SCRIPTED)("reports the planted problem in %s", async (id) => {
    expectPlanted(id, await checker.check(id));
  }, 45_000);
});

/** A page with the bridge, and a frame of its own in it that has none. */
const NESTING = `<!doctype html><html data-kind="page"><head><script>window.kos={}</script></head><body><iframe srcdoc="<p>Inside</p>"></iframe></body></html>`;

/** Chrome's word of this kind heard a second late, as from a machine with no time for it. */
function heardLate(late: (e: CdpEvent) => boolean): { mockRestore(): void } {
  const on = CdpClient.prototype.on;
  return vi.spyOn(CdpClient.prototype, "on").mockImplementation(function (this: CdpClient, listener) {
    return on.call(this, (e) => (late(e) ? void setTimeout(() => listener(e), 1000) : listener(e)));
  });
}

describe.skipIf(!chrome)("the artifact's frame on a slow machine", () => {
  const pages: Record<string, HtmlPage> = {
    good: { id: "good", title: "Garden log", html: GOOD },
    leaving: { id: "leaving", title: "Leaving", html: PLANTED.leaving!.html },
  };
  let checker: ArtifactChecker;
  let done: (() => Promise<void>) | undefined;
  let late: { mockRestore(): void } | undefined;

  beforeAll(() => {
    ({ checker, done } = checkerOf(pages, PROMPT));
  });
  afterEach(() => late?.mockRestore());
  afterAll(() => done?.());

  it("waits for a frame that starts after its waits have passed, and finds nothing wrong with it", async () => {
    late = heardLate((e) => e.method === "Runtime.executionContextCreated");
    expect((await checker.check("good")).findings).toEqual([]);
  }, 45_000);

  it("says a page left, not that it is malformed, when the word of it comes late", async () => {
    late = heardLate((e) => e.method === "Runtime.bindingCalled" && /"left"/.test(String((e.params as { payload?: unknown }).payload)));
    expectPlanted("leaving", await checker.check("leaving"));
  }, 45_000);

  it("does not take a frame the page holds for the page, whose own context is heard of after it", async () => {
    await checker.withBrowser(async ({ cdp }) => {
      const tab = await SealedTab.open(cdp, { scripts: true, offline: true, track: () => undefined }, () => undefined);
      try {
        await tab.navigate(hostDocument(wrapperDocument(NESTING)));
        const own = await startedFrame(cdp, tab.contexts, () => false);
        const inside = 'location.href==="about:srcdoc"&&document.body.textContent==="Inside"&&document.readyState==="complete"';
        await vi.waitFor(async () => {
          const said = await Promise.all(tab.contexts.map((c) => cdp.send("Runtime.evaluate", { expression: inside, contextId: c.id, returnByValue: true }, c.sessionId).catch(() => undefined)));
          expect(said.some((r) => (r?.["result"] as { value?: unknown } | undefined)?.value === true)).toBe(true);
        }, 10_000);
        const heard = tab.contexts.filter((c) => c.id !== own!.at.id || c.sessionId !== own!.at.sessionId);
        setTimeout(() => heard.push(tab.contexts.find((c) => c.id === own!.at.id && c.sessionId === own!.at.sessionId)!), 500);
        expect(await startedFrame(cdp, heard, () => false)).toMatchObject({ at: { id: own!.at.id }, loaded: true });
      } finally {
        await tab.close();
      }
    });
  }, 45_000);

  it("says malformed at once of a frame that has loaded without the bridge", async () => {
    await checker.withBrowser(async ({ cdp }) => {
      const tab = await SealedTab.open(cdp, { scripts: true, offline: true, track: () => undefined }, () => undefined);
      try {
        await tab.navigate(hostDocument(wrapperDocument("<!doctype html><html data-kind='page'><body>No bridge</body></html>")));
        const started = Date.now();
        await expect(startedFrame(cdp, tab.contexts, () => false)).rejects.toThrow(MALFORMED);
        expect(Date.now() - started).toBeLessThan(10_000);
      } finally {
        await tab.close();
      }
    });
  }, 45_000);
});

/** Ten queries at once, as a dashboard's charts ask them, then whether all ten came back. */
const MANY = `<h1>Reading</h1><p id="out">waiting</p><script>Promise.all(Array.from({ length: 10 }, function (_, i) { return kos.query("SELECT n + ? AS n FROM books", [i]) })).then(function (all) { out.textContent = all.length + " answered" }, function (e) { out.textContent = "query failed: " + e.message })</script>`;

describe.skipIf(!chrome)("artifacts.check over real page queries", () => {
  let dir: string;
  let queries: PageQueries;
  let checker: ArtifactChecker;
  let lib: string;
  const pages: Record<string, HtmlPage> = {
    many: { id: "many", title: "Reading", html: MANY },
    broken: { id: "broken", title: "Broken", html: `<h1>Broken</h1><p id="out">waiting</p><script>kos.query("SELECT missing FROM books").then(function () {}, function (e) { out.textContent = "query failed" })</script>` },
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "kos-queries-"));
    const db = new Database(join(dir, "kos.sqlite"));
    db.exec("CREATE TABLE books (n INTEGER); INSERT INTO books VALUES (1), (2), (3);");
    db.close();
    queries = new PageQueries(join(dir, "kos.sqlite"));
    lib = pageLib(dir);
    checker = new ArtifactChecker({
      load: (id) => (pages[id] ? { page: pages[id]!, title: pages[id]!.title } : undefined),
      call: (id, _verb, args) => queries.run(String(args.sql), (args.params as number[] | undefined) ?? [], { key: id }),
      captures: (id) => join(dir, "captures", id),
      pageLib: () => lib,
      waits: PROMPT,
      tmp: dir,
    });
  });

  afterAll(async () => {
    try {
      await checker?.dispose();
      queries?.close();
    } finally {
      rmSync(dir, RM);
    }
  });

  it("answers ten queries asked at once, in every render, with nothing to report", async () => {
    const report = await checker.check("many");
    expect(report.findings).toEqual([]);
  }, 45_000);

  it("reports a query the page's own SQL breaks", async () => {
    const report = await checker.check("broken");
    expect(report.findings.find((f) => f.kind === "bridge")?.text).toMatch(/kos\.query: no such column: missing/);
  }, 45_000);
});

describe.skipIf(!chrome)("the check's Chrome, one job at a time", () => {
  it("stops a job that holds it past its ceiling, and starts the next on a fresh one", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kos-ceiling-"));
    // Room for the next job to start a Chrome of its own on a busy machine, which the ceiling counts too.
    const checker = new ArtifactChecker({ load: () => undefined, call: async () => ({}), captures: (id) => join(dir, id), jobMs: 8000, tmp: dir });
    try {
      await expect(checker.withBrowser(() => new Promise<never>(() => undefined))).rejects.toThrow(/took too long/);
      expect(await checker.withBrowser(async ({ cdp }) => ((await cdp.send("Browser.getVersion", {})) as { product: string }).product)).toMatch(/Chrome/);
    } finally {
      await checker.dispose();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("disposes by waiting for its Chrome to exit, then deleting the profile", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kos-dispose-"));
    const checker = new ArtifactChecker({ load: () => undefined, call: async () => ({}), captures: (id) => join(dir, id), tmp: dir });
    const running = (pid: number): boolean => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    try {
      await checker.withBrowser(async () => undefined);
      const profile = join(dir, readdirSync(dir).find((name) => name.startsWith("kos-check-"))!);
      const pid = Number(readlinkSync(join(profile, "SingletonLock")).split("-").pop());
      expect(running(pid)).toBe(true);
      await checker.dispose();
      expect(running(pid)).toBe(false);
      expect(existsSync(profile)).toBe(false);
    } finally {
      await checker.dispose();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
