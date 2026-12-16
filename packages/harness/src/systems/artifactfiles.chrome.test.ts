import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { findChrome, type CdpEvent } from "@kos/browser";

import { ToolRegistry } from "../agent/registry.js";
import { ownership } from "../kernel/caller.js";
import { ModuleLoader, toolRegistryContext } from "../modules/loader.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Workspace } from "../store/workspace.js";
import { systemsModule } from "../tools/systems.js";
import { ArtifactChecker, artifactFrame, hostDocument, loadAssets } from "./artifactcheck.js";
import { ProjectManifest } from "./manifest.js";
import { Migrator } from "./migrate.js";
import { PageStore } from "./pages.js";

/**
 * Artifacts made as files through KOS's own tools, drawn by their runtimes
 * in a real Chrome from the dashboard's build: each comes back from
 * artifacts.check clean, and a patch of one slide changes that slide as
 * drawn and no other. Skipped without Chrome or the build.
 */

const here = dirname(fileURLToPath(import.meta.url));
const BUILT = resolve(here, "../../../ui/dist/page-lib");
const chrome = findChrome(undefined);
const RM = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 } as const;

const MADE: Record<string, { kind: string; title: string; files: Record<string, string> }> = {
  pitch: {
    kind: "deck",
    title: "Pitch",
    files: {
      "deck.json": JSON.stringify({ slides: ["opening", "harvest", "ask"], notes: { opening: "Open with the harvest." } }),
      "slides/opening.html": '<section class="title"><h1>Westside garden, 2027</h1><p>General meeting, 19 November</p></section>',
      "slides/harvest.html": '<section><h2>Harvest rose a third</h2><p class="big">2,860 kg</p></section>',
      "slides/ask.html": '<section class="closing"><h2>Approve the water plan</h2></section>',
    },
  },
  brief: {
    kind: "doc",
    title: "Brief",
    files: {
      "doc.json": JSON.stringify({ sections: ["intro", "why", "cost"] }),
      "sections/intro.html": '<header><p class="kicker">Brief</p><h1>Garden water plan</h1><p class="lede">Four rain tanks cover a third of summer watering.</p></header>',
      "sections/why.html": "<h2>Why</h2><p>The tap at the gate cannot serve 42 plots<span class=\"fn\">Plot count, October 2026.</span>.</p>",
      "sections/cost.html": '<h2>Cost</h2><table><tr><th>Item</th><th class="num">Cost</th></tr><tr><td>Tanks</td><td class="num">$4,800</td></tr></table>',
    },
  },
  spend: {
    kind: "sheet",
    title: "Spend",
    files: {
      "shell.html": '<h1>October spending</h1><script type="application/json" data-sheet><!--kos:content--></script>',
      "book.json": JSON.stringify({
        sheets: [
          { id: "expenses", name: "Expenses", freeze: 1, columns: [{ label: "Date", type: "date" }, { label: "Category" }, { label: "Amount", type: "currency", currency: "CAD" }], rows: [["2026-10-01", "Housing", 1650], ["2026-10-02", "Food", 56.37], ["2026-10-04", "Food", "=C2*2"]], totals: { Amount: "sum" } },
        ],
      }),
    },
  },
};

describe.skipIf(!chrome || !existsSync(join(BUILT, "kos-deck.js")))("artifacts made as files, in Chrome", () => {
  let root: string;
  let ws: Workspace;
  let pages: PageStore;
  let registry: ToolRegistry;
  let checker: ArtifactChecker;

  const run = async (name: string, input: Record<string, unknown>): Promise<{ isError: boolean; content: string }> => ownership.run(true, () => registry.execute(name, input));

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-files-chrome-"));
    ws = Workspace.open(join(root, "ws"));
    const manifest = new ProjectManifest(ws.db);
    pages = new PageStore(ws.db, ws, manifest);
    registry = new ToolRegistry();
    await new ModuleLoader(toolRegistryContext(registry, { workspace: ws, db: ws.db, secrets: new SecretsRegistry(), manifest, migrator: new Migrator(ws.db, manifest), pages })).load([systemsModule]);
    checker = new ArtifactChecker({
      load: (id) => {
        const got = pages.get(id);
        return got?.kind === "html" ? { page: got.page, title: got.record.title } : undefined;
      },
      call: async () => ({ rows: [] }),
      captures: (id) => join(root, "captures", id),
      pageLib: () => BUILT,
      tmp: root,
    });
    for (const [id, made] of Object.entries(MADE)) {
      const wrote = await run("artifacts.write", { id, ...made });
      if (wrote.isError) throw new Error(wrote.content);
    }
  });

  afterAll(async () => {
    try {
      await checker?.dispose();
    } finally {
      ws?.close();
      rmSync(root, RM);
    }
  });

  /** Each slide of a deck as its runtime drew it, by its id: what the frame holds, read in the frame. */
  const drawnSlides = (id: string): Promise<Record<string, string>> =>
    checker.withBrowser(async ({ cdp, serve }) => {
      const got = pages.get(id);
      if (got?.kind !== "html") throw new Error(`no ${id}`);
      const assets = loadAssets(BUILT);
      const { targetId } = (await cdp.send("Target.createTarget", { url: "about:blank" })) as { targetId: string };
      const { sessionId } = (await cdp.send("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string };
      const sessions = new Set([sessionId]);
      const contexts: { sessionId: string; id: number }[] = [];
      const off = cdp.on((e: CdpEvent) => {
        if (!e.sessionId || !sessions.has(e.sessionId)) return;
        const p = e.params as Record<string, unknown>;
        if (e.method === "Target.attachedToTarget") {
          const child = p.sessionId as string;
          sessions.add(child);
          void cdp.send("Runtime.enable", {}, child).catch(() => undefined);
          void cdp.send("Runtime.runIfWaitingForDebugger", {}, child).catch(() => undefined);
        } else if (e.method === "Runtime.executionContextCreated") contexts.push({ sessionId: e.sessionId, id: (p.context as { id: number }).id });
      });
      try {
        await cdp.send("Runtime.enable", {}, sessionId);
        await cdp.send("Page.enable", {}, sessionId);
        await cdp.send("Runtime.addBinding", { name: "kosRelay" }, sessionId);
        await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId);
        await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, sessionId);
        await cdp.send("Page.navigate", { url: await serve(hostDocument(artifactFrame(got.page, "light", assets), assets.tokens.light["--bg"], "light")) }, sessionId);
        const expression = `(function(){var d=document.querySelector("main[data-deck]");if(!d||!d.querySelector(".deck-slide"))return null;var out={};d.querySelectorAll("section[data-kos-part]").forEach(function(s){out[s.getAttribute("data-kos-part")]=s.innerHTML});return out})()`;
        for (let tries = 0; tries < 60; tries++) {
          for (const c of contexts) {
            const res = (await cdp.send("Runtime.evaluate", { expression, contextId: c.id, returnByValue: true }, c.sessionId).catch(() => undefined)) as { result?: { value?: Record<string, string> | null } } | undefined;
            if (res?.result?.value) return res.result.value;
          }
          await new Promise((r) => setTimeout(r, 100));
        }
        throw new Error("the deck was never drawn");
      } finally {
        off();
        await cdp.send("Target.closeTarget", { targetId }).catch(() => undefined);
      }
    });

  it.each(Object.keys(MADE))("draws %s from its files, and its check finds nothing", async (id) => {
    expect(pages.record(id)!.path).toMatch(/manifest\.json$/);
    const report = await checker.check(id);
    expect(report.findings).toEqual([]);
  }, 60_000);

  it("patches one slide by path, and that slide alone changes as drawn", async () => {
    const before = await drawnSlides("pitch");
    expect(Object.keys(before)).toEqual(["opening", "harvest", "ask"]);
    expect(before.opening).toContain('<aside class="notes"><p>Open with the harvest.</p></aside>');
    const version = pages.latestVersion("pitch");
    const patched = await run("artifacts.patch", { id: "pitch", path: "slides/harvest.html", base_version: version, edits: [{ find: "2,860 kg", replace: "3,010 kg" }] });
    expect(patched.isError, patched.content).toBe(false);
    const after = await drawnSlides("pitch");
    expect(after.harvest).toContain("3,010");
    expect(after.harvest).not.toBe(before.harvest);
    expect(after.opening).toBe(before.opening);
    expect(after.ask).toBe(before.ask);
  }, 60_000);
});
