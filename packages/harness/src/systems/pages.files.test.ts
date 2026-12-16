import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { sheetDataOf, type SheetBook } from "@kos/shared";

import { Workspace } from "../store/workspace.js";
import { ArtifactExporter } from "./artifactexport.js";
import { assemble, type ArtifactFiles } from "./artifactfiles.js";
import { ProjectManifest } from "./manifest.js";
import { caller } from "../kernel/caller.js";
import { EDIT_GAP_MS, EditConflict, PageStore, VersionConflict } from "./pages.js";

const DECK: ArtifactFiles = {
  "deck.json": JSON.stringify({ slides: ["intro", "growth", "close"], notes: { growth: "Up 12% on Q2." } }),
  "slides/intro.html": '<section class="title"><h1>Q3 review</h1></section>',
  "slides/growth.html": "<section><h2>Growth</h2><p>12%</p></section>",
  "slides/close.html": '<section class="closing"><h2>Thanks</h2></section>',
};

const DOC: ArtifactFiles = {
  "doc.json": JSON.stringify({ sections: ["intro", "beds"] }),
  "sections/intro.html": "<header><h1>Garden plan</h1><p class=\"lede\">What to plant.</p></header>",
  "sections/beds.html": "<h2>Beds</h2><p>Four beds, two in sun.</p>",
  "doc.css": "article { --gap: 1rem }",
};

const BOOK: SheetBook = { sheets: [{ name: "Spend", columns: [{ label: "Item" }, { label: "Cost", type: "currency" }], rows: [["Rent", 1800], ["Food", "=B1/4"]] }] };

const LEGACY_DECK = `<main data-deck>
  <section class="title"><h1>Old deck</h1></section>
  <section id="plan"><h2>Plan</h2><aside class="notes">Say it slowly.</aside></section>
</main>`;

describe("artifacts kept as files", () => {
  let root: string;
  let ws: Workspace;
  let pages: PageStore;
  let clock: number;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-files-"));
    ws = Workspace.open(root);
    const manifest = new ProjectManifest(ws.db);
    manifest.createProject({ name: "Demo", type: "tracker" });
    clock = 1_000_000;
    pages = new PageStore(ws.db, ws, manifest, () => (clock += EDIT_GAP_MS + 1));
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  const at = (...parts: string[]): string => join(root, ...parts);
  const html = (id: string): string => {
    const got = pages.get(id);
    if (got?.kind !== "html") throw new Error(`no ${id}`);
    return got.page.html;
  };

  it("keeps a deck as its files in its own folder, with a manifest, and draws it from them", () => {
    const record = pages.writeFiles(null, { id: "q3", kind: "deck", title: "Q3 review" }, DECK);
    expect(record.path).toBe(join("artifacts", "q3", "manifest.json"));
    expect(readdirSync(at("artifacts", "q3")).sort()).toEqual(["deck.json", "manifest.json", "slides"]);
    expect(readFileSync(at("artifacts", "q3", "slides", "growth.html"), "utf8")).toBe(DECK["slides/growth.html"]);
    const manifest = JSON.parse(readFileSync(at("artifacts", "q3", "manifest.json"), "utf8")) as { kind: string; title: string; version: number; files: Record<string, string> };
    expect(manifest).toMatchObject({ kind: "deck", title: "Q3 review", version: 1 });
    expect(Object.keys(manifest.files)).toEqual(["deck.json", "slides/close.html", "slides/growth.html", "slides/intro.html"]);
    expect(html("q3")).toBe(assemble("deck", DECK));
    expect(html("q3")).toContain('<section data-kos-part="growth"><h2>Growth</h2><p>12%</p><aside class="notes"><p>Up 12% on Q2.</p></aside></section>');
    expect(pages.view("q3")).toMatchObject({ kind: "deck", version: 1, stored: "files", files: DECK });
  });

  it("refuses files a kind does not keep, and holds the assembled document to every check a write holds", () => {
    expect(() => pages.writeFiles(null, { id: "x", kind: "deck", title: "X" }, { ...DECK, "../escape.html": "<p>x</p>" })).toThrow(/not a file a deck keeps/);
    expect(() => pages.writeFiles(null, { id: "x", kind: "deck", title: "X" }, { ...DECK, "slides/growth.html": '<section><a href="https://example.com">x</a></section>' })).toThrow(/cannot leave its frame/);
    expect(() => pages.writeFiles(null, { id: "x", kind: "doc", title: "X" }, { ...DOC, "sections/beds.html": "<h2>Beds</h2><script>alert(1)</script>" })).toThrow(/owner edits/);
    expect(() => pages.writeFiles(null, { id: "x", kind: "sheet", title: "X" }, { "book.json": '{"sheets":[]}' })).toThrow(/book.json: the sheet's data needs sheets/);
    expect(pages.record("x")).toBeUndefined();
  });

  it("changes one slide by path, on the version it read, and names what changed", () => {
    pages.writeFiles(null, { id: "q3", kind: "deck", title: "Q3 review" }, DECK);
    const before = html("q3");
    const { record, changed } = pages.change("q3", { "slides/growth.html": "<section><h2>Growth</h2><p>14%</p></section>" }, { base: 1 });
    expect(changed).toEqual(["slides/growth.html"]);
    expect(record.title).toBe("Q3 review");
    expect(pages.latestVersion("q3")).toBe(2);
    // Every other slide is as it was, byte for byte.
    const slide = (doc: string, id: string): string => new RegExp(`<section data-kos-part="${id}"[\\s\\S]*?</section>`).exec(doc)![0];
    for (const id of ["intro", "close"]) expect(slide(html("q3"), id)).toBe(slide(before, id));
    expect(slide(html("q3"), "growth")).toContain("14%");
    // Patched by path the same way.
    const patched = pages.patch("q3", [{ find: "Thanks", replace: "Questions" }], { path: "slides/close.html", base: 2 });
    expect(patched).toMatchObject({ path: "slides/close.html", before: DECK["slides/close.html"] });
    expect(pages.history("q3").map((v) => v.changed)).toEqual([["deck.json", "slides/close.html", "slides/growth.html", "slides/intro.html"], ["slides/growth.html"], ["slides/close.html"]]);
  });

  it("takes a change on an older version where nothing it touches changed since, and refuses one that overlaps, naming the files", () => {
    pages.writeFiles(null, { id: "q3", kind: "deck", title: "Q3 review" }, DECK);
    pages.change("q3", { "slides/growth.html": "<section><h2>Growth</h2><p>14%</p></section>" }, { base: 1 });
    // Made on version 1, touching another slide: goes ahead on the newest, keeping the other change.
    pages.patch("q3", [{ find: "Thanks", replace: "Questions" }], { path: "slides/close.html", base: 1 });
    expect(html("q3")).toContain("14%");
    expect(html("q3")).toContain("Questions");
    const stale = (() => {
      try {
        pages.change("q3", { "slides/growth.html": "<section><h1>Mine</h1></section>" }, { base: 1 });
      } catch (err) {
        return err;
      }
      return undefined;
    })();
    expect(stale).toBeInstanceOf(VersionConflict);
    expect((stale as VersionConflict).live).toBe(3);
    expect((stale as Error).message).toMatch(/at version 3, not 1, and slides\/growth.html changed since.*base_version 3; never send back what you read before/);
    // A slide hangs on deck.json: a new order since refuses a change to a slide made before it.
    pages.change("q3", { "deck.json": JSON.stringify({ slides: ["intro", "close", "growth"] }) }, { base: 3 });
    expect(() => pages.change("q3", { "slides/intro.html": "<section><h1>Q3</h1></section>" }, { base: 3 })).toThrow(/deck.json changed since/);
    expect(() => pages.patch("q3", [{ find: "Q3", replace: "Q4" }], { path: "slides/intro.html", base: 7 })).toThrow(/has no version 7/);
    expect(() => pages.change("q3", { "slides/intro.html": "x" }, { base: undefined })).toThrow(/say which version/);
    expect(() => pages.assertBase("q3", 1)).toThrow(VersionConflict);
    expect(html("q3")).toContain("<h1>Q3 review</h1>");
  });

  it("keeps a deck's notes for the slides still in it when deck.json is written without them", () => {
    pages.writeFiles(null, { id: "q3", kind: "deck", title: "Q3 review" }, { ...DECK, "deck.json": JSON.stringify({ slides: ["intro", "growth", "close"], notes: { growth: "Up 12%.", close: "Ask." } }) });
    const { notes } = pages.change("q3", { "deck.json": JSON.stringify({ slides: ["growth", "intro"] }), "slides/close.html": null }, { base: 1 });
    expect(notes).toEqual({ kept: ["growth"], dropped: ["close"] });
    expect(JSON.parse(pages.view("q3")!.files["deck.json"]!)).toEqual({ slides: ["growth", "intro"], notes: { growth: "Up 12%." } });
    pages.change("q3", { "deck.json": JSON.stringify({ slides: ["growth", "intro"], notes: {} }) }, { base: 2 });
    expect(JSON.parse(pages.view("q3")!.files["deck.json"]!)).toEqual({ slides: ["growth", "intro"], notes: {} });
  });

  it("says who made each version and which parts it changed, and tells whoever watches", () => {
    const heard: unknown[] = [];
    const stop = pages.watch((e) => heard.push(e));
    caller.run("chat-1", () => pages.writeFiles(null, { id: "plan", kind: "doc", title: "Plan" }, DOC));
    const inner = /<article data-doc>([\s\S]*)<\/article>/.exec(html("plan"))![1]!;
    pages.applyEdit("plan", { doc: inner.replace("two in sun", "three in sun") }, pages.record("plan")!.updatedAt);
    pages.rollback("plan", 1);
    stop();
    pages.rename("plan", { title: "Plan 2" });
    expect(pages.history("plan").map((v) => [v.by, v.parts])).toEqual([
      [{ kind: "kos", chat: "chat-1" }, ["Style", "Section order", "Beds", "Garden plan"]],
      [{ kind: "owner", via: "page" }, ["Beds"]],
      [{ kind: "restore", from: 1 }, ["Beds"]],
      [undefined, []],
    ]);
    expect(heard).toHaveLength(3);
    expect(heard[1]).toMatchObject({ id: "plan", version: 2, changed: ["sections/beds.html"], parts: ["Beds"], by: { kind: "owner", via: "page" }, at: pages.history("plan")[1]!.at });
  });

  it("deletes a slide with its place in the order, in one change, and refuses an orphan", () => {
    pages.writeFiles(null, { id: "q3", kind: "deck", title: "Q3 review" }, DECK);
    expect(() => pages.change("q3", { "slides/close.html": null }, { base: 1 })).toThrow(/close.html is not there/);
    pages.change("q3", { "slides/close.html": null, "deck.json": JSON.stringify({ slides: ["intro", "growth"] }) }, { base: 1 });
    expect(existsSync(at("artifacts", "q3", "slides", "close.html"))).toBe(false);
    expect(html("q3")).not.toContain("Thanks");
  });

  it("takes the owner's doc edit into its sections, keeps the untouched ones, and the model reads it next", () => {
    pages.writeFiles(null, { id: "plan", kind: "doc", title: "Plan" }, DOC);
    const drawn = html("plan");
    const inner = /<article data-doc>([\s\S]*)<\/article>/.exec(drawn)![1]!;
    expect(() => pages.applyEdit("plan", { doc: inner.replace("two in sun", "three in sun") }, 0)).toThrow(EditConflict);
    pages.applyEdit("plan", { doc: inner.replace("two in sun", "three in sun") }, pages.record("plan")!.updatedAt);
    expect(pages.history("plan").at(-1)!.changed).toEqual(["sections/beds.html"]);
    const view = pages.view("plan")!;
    expect(view.version).toBe(2);
    expect(view.files["sections/beds.html"]).toBe("<h2>Beds</h2><p>Four beds, three in sun.</p>");
    expect(view.files["sections/intro.html"]).toBe(DOC["sections/intro.html"]);
    expect(view.files["doc.css"]).toBe(DOC["doc.css"]);
    // KOS's change made on the version before the owner's edit is refused, not written over it.
    expect(() => pages.change("plan", { "sections/beds.html": "<h2>Beds</h2><p>Mine.</p>" }, { base: 1 })).toThrow(/sections\/beds.html changed since/);
  });

  it("takes the owner's edit of one section while KOS changed another, and keeps their draft when they overlap", () => {
    pages.writeFiles(null, { id: "plan", kind: "doc", title: "Plan" }, DOC);
    const opened = pages.record("plan")!.updatedAt;
    const inner = /<article data-doc>([\s\S]*)<\/article>/.exec(html("plan"))![1]!;
    pages.change("plan", { "sections/intro.html": '<header><h1>Garden plan, 2027</h1><p class="lede">What to plant.</p></header>' }, { base: 1 });
    const saved = pages.applyEdit("plan", { doc: inner.replace("two in sun", "three in sun") }, opened);
    expect(saved.merged).toEqual(["Garden plan, 2027"]);
    expect(html("plan")).toContain("Garden plan, 2027");
    expect(html("plan")).toContain("three in sun");
    expect(pages.history("plan").at(-1)!.changed).toEqual(["sections/beds.html"]);
    // Their next edit, still on the version they opened, touches the header KOS changed: refused, saying where.
    expect(() => pages.applyEdit("plan", { doc: inner.replace("Garden plan", "Our garden") }, opened)).toThrow(/KOS changed Garden plan, 2027 since you opened it, where you edited too\. Your draft is kept/);
    // Keeping theirs writes their header, and the rest as it is now.
    pages.applyEdit("plan", { doc: inner.replace("Garden plan", "Our garden") }, opened, { keep: "mine" });
    expect(html("plan")).toContain("Our garden");
    expect(html("plan")).toContain("three in sun");
  });

  it("takes the owner's sheet edit into book.json, giving its tabs ids", () => {
    pages.writeFiles(null, { id: "spend", kind: "sheet", title: "Spend" }, { "book.json": JSON.stringify(BOOK) });
    const kept = JSON.parse(pages.view("spend")!.files["book.json"]!) as SheetBook;
    expect(kept.sheets[0]!.id).toBe("spend");
    const edited: SheetBook = { sheets: [{ ...kept.sheets[0]!, rows: [["Rent", 1900], ["Food", "=B1/4"]] }] };
    pages.applyEdit("spend", { sheet: edited }, pages.record("spend")!.updatedAt);
    expect(JSON.parse(pages.view("spend")!.files["book.json"]!)).toEqual(edited);
    expect(JSON.parse(sheetDataOf(html("spend"))!)).toEqual(edited);
    expect(() => pages.applyEdit("spend", { sheet: edited }, pages.record("spend")!.updatedAt)).toThrow(/nothing changed/);
  });

  it("splits an older deck into files on its first change by path, and Undo puts the document back", () => {
    pages.writeHtml(null, { id: "old", kind: "deck", title: "Old", html: LEGACY_DECK });
    expect(existsSync(at("artifacts", "old.html"))).toBe(true);
    // Read as the files it would become, still kept as one document: slides named by their titles, notes in deck.json.
    const view = pages.view("old")!;
    expect(view.stored).toBe("document");
    expect(Object.keys(view.files).sort()).toEqual(["deck.json", "shell.html", "slides/old-deck.html", "slides/plan.html"]);
    expect(JSON.parse(view.files["deck.json"]!)).toEqual({ slides: ["old-deck", "plan"], notes: { plan: "Say it slowly." } });
    // A whole-document patch keeps it one document, as before.
    pages.patch("old", [{ find: "Old deck", replace: "Older deck" }], { base: 1 });
    expect(existsSync(at("artifacts", "old.html"))).toBe(true);
    const document = html("old");
    pages.change("old", { "slides/plan.html": '<section id="plan"><h2>The plan</h2></section>' }, { base: 2 });
    expect(existsSync(at("artifacts", "old.html"))).toBe(false);
    expect(existsSync(at("artifacts", "old", "manifest.json"))).toBe(true);
    // Nothing but the slide changed: the document is the old one, the slide's words new, its notes drawn back from deck.json.
    expect(html("old").replace(/ data-kos-part="[^"]*"/g, "")).toBe(document.replace("<h2>Plan</h2>", "<h2>The plan</h2>").replace('<aside class="notes">Say it slowly.</aside>', '<aside class="notes"><p>Say it slowly.</p></aside>'));
    expect(pages.version("old", 2)!.html).toBe(document);
    pages.rollback("old", 2);
    expect(existsSync(at("artifacts", "old.html"))).toBe(true);
    expect(existsSync(at("artifacts", "old"))).toBe(false);
    expect(html("old")).toBe(document);
  });

  it("refuses index.html written whole on an older version once anything changed, so the owner's edit is not lost", () => {
    pages.writeFiles(null, { id: "plan", kind: "doc", title: "Plan" }, DOC);
    const inner = /<article data-doc>([\s\S]*)<\/article>/.exec(html("plan"))![1]!;
    pages.applyEdit("plan", { doc: inner.replace("two in sun", "three in sun") }, pages.record("plan")!.updatedAt);
    expect(() => pages.change("plan", { "index.html": "<article data-doc><h1>Mine</h1></article>" }, { base: 1 })).toThrow(/sections\/beds.html changed since/);
    expect(() => pages.patch("plan", [{ find: "x", replace: "y" }], { path: "index.html", base: 1 })).toThrow(VersionConflict);
    expect(html("plan")).toContain("three in sun");
  });

  it("reads no file through a link, and says why it cannot be read", () => {
    pages.writeFiles(null, { id: "plan", kind: "doc", title: "Plan" }, DOC);
    const outside = join(root, "..", `outside-${Date.now()}.html`);
    writeFileSync(outside, "<h2>Secret</h2><p>the owner's file</p>");
    try {
      rmSync(at("artifacts", "plan", "sections", "beds.html"));
      symlinkSync(outside, at("artifacts", "plan", "sections", "beds.html"));
      expect(pages.get("plan")).toBeUndefined();
      expect(pages.whyUnreadable("plan")).toMatch(/sections\/beds.html is missing, or is a link/);
      // A linked folder on the way is refused the same.
      rmSync(at("artifacts", "plan", "sections"), { recursive: true });
      mkdirSync(join(root, "..", `outdir-${process.pid}`), { recursive: true });
      symlinkSync(join(root, "..", `outdir-${process.pid}`), at("artifacts", "plan", "sections"));
      expect(pages.get("plan")).toBeUndefined();
    } finally {
      rmSync(outside, { force: true });
      rmSync(join(root, "..", `outdir-${process.pid}`), { recursive: true, force: true });
    }
  });

  it("draws a file changed on disk and says so, and reads a broken manifest as a reason, not a throw", () => {
    pages.writeFiles(null, { id: "plan", kind: "doc", title: "Plan" }, DOC);
    writeFileSync(at("artifacts", "plan", "sections", "beds.html"), "<h2>Beds</h2><p>Edited outside.</p>");
    expect(html("plan")).toContain("Edited outside.");
    expect(pages.view("plan")!.changedOnDisk).toEqual(["sections/beds.html"]);
    writeFileSync(at("artifacts", "plan", "manifest.json"), "{not json");
    expect(pages.get("plan")).toBeUndefined();
    expect(pages.whyUnreadable("plan")).toMatch(/not KOS's index/);
  });

  it("puts back a folder a crash left set aside, lets a staged one go, and never splits over a folder that is not the artifact's", () => {
    pages.writeFiles(null, { id: "q3", kind: "deck", title: "Q3 review" }, DECK);
    const dir = at("artifacts", "q3");
    const aside = at("artifacts", ".q3.1.2.tmp.old");
    renameSync(dir, aside);
    mkdirSync(at("artifacts", ".q3.999999.3.tmp"), { recursive: true });
    // Staged by a writer still running (this process): left for it.
    mkdirSync(at("artifacts", `.q3.${process.pid}.${Date.now()}.tmp`), { recursive: true });
    // Set aside under an id no row has, or as a link: not KOS's to put back.
    mkdirSync(at("artifacts", ".stranger.999999.3.tmp.old"), { recursive: true });
    writeFileSync(at("artifacts", ".stranger.999999.3.tmp.old", "manifest.json"), JSON.stringify({ kind: "deck", title: "x", version: 1, files: {} }));
    symlinkSync(join(root, ".."), at("artifacts", ".linked.999999.3.tmp.old"));
    pages = new PageStore(ws.db, ws, new ProjectManifest(ws.db), () => (clock += EDIT_GAP_MS + 1));
    expect(existsSync(dir)).toBe(true);
    expect(existsSync(aside)).toBe(false);
    expect(existsSync(at("artifacts", ".q3.999999.3.tmp"))).toBe(false);
    expect(readdirSync(at("artifacts")).filter((n) => n.startsWith(`.q3.${process.pid}.`))).toHaveLength(1);
    expect(existsSync(at("artifacts", ".stranger.999999.3.tmp.old"))).toBe(true);
    expect(existsSync(at("artifacts", "stranger"))).toBe(false);
    expect(existsSync(at("artifacts", "linked"))).toBe(false);
    expect(pages.view("q3")!.files).toEqual(DECK);
    // A folder of the owner's own, named as a one-document deck's id, is not written over by its split.
    pages.writeHtml(null, { id: "old", kind: "deck", title: "Old", html: LEGACY_DECK });
    mkdirSync(at("artifacts", "old"), { recursive: true });
    writeFileSync(at("artifacts", "old", "notes.txt"), "mine");
    expect(() => pages.change("old", { "slides/plan.html": '<section id="plan"><h2>The plan</h2></section>' }, { base: 1 })).toThrow(/is already there and is not this artifact's/);
    expect(readFileSync(at("artifacts", "old", "notes.txt"), "utf8")).toBe("mine");
    expect(existsSync(at("artifacts", "old.html"))).toBe(true);
    expect(pages.latestVersion("old")).toBe(1);
  });

  it("keeps KOS's taking out of a section the owner did not edit, when the owner keeps theirs", () => {
    pages.writeFiles(null, { id: "plan", kind: "doc", title: "Plan" }, { ...DOC, "doc.json": JSON.stringify({ sections: ["intro", "beds", "water"] }), "sections/water.html": "<h2>Water</h2><p>Drip.</p>" });
    const opened = pages.record("plan")!.updatedAt;
    const inner = /<article data-doc>([\s\S]*)<\/article>/.exec(html("plan"))![1]!;
    pages.change("plan", { "doc.json": JSON.stringify({ sections: ["intro", "beds"] }), "sections/water.html": null, "sections/beds.html": "<h2>Beds</h2><p>Five beds.</p>" }, { base: 1 });
    pages.applyEdit("plan", { doc: inner.replace("Four beds, two in sun.", "Four beds, all in sun.") }, opened, { keep: "mine" });
    expect(JSON.parse(pages.view("plan")!.files["doc.json"]!).sections).toEqual(["intro", "beds"]);
    expect(html("plan")).not.toContain("Drip.");
    expect(html("plan")).toContain("all in sun");
  });

  it("puts the old folder back when the write fails after the swap, and keeps no version for it", () => {
    pages.writeFiles(null, { id: "q3", kind: "deck", title: "Q3 review" }, DECK);
    const store = pages as unknown as { writeRow: () => void };
    const real = store.writeRow;
    store.writeRow = () => {
      throw new Error("disk full");
    };
    expect(() => pages.change("q3", { "slides/intro.html": '<section class="title"><h1>Q4</h1></section>' }, { base: 1 })).toThrow(/disk full/);
    store.writeRow = real;
    expect(pages.view("q3")!.files).toEqual(DECK);
    expect(pages.latestVersion("q3")).toBe(1);
    expect(readdirSync(at("artifacts")).filter((n) => n.endsWith(".tmp") || n.endsWith(".old"))).toEqual([]);
  });

  it("tries every undo step when one fails, and tells the error that stopped the write", () => {
    pages.writeFiles(null, { id: "q3", kind: "deck", title: "Q3 review" }, DECK);
    const store = pages as unknown as { writeRow: () => void; swapFolder: (staged: string, dir: string) => { undo: () => void; old?: string } };
    const realRow = store.writeRow;
    const realSwap = store.swapFolder.bind(pages);
    store.writeRow = () => {
      throw new Error("disk full");
    };
    store.swapFolder = (staged, dir) => ({ ...realSwap(staged, dir), undo: () => {
      throw new Error("busy");
    } });
    expect(() => pages.change("q3", { "slides/intro.html": '<section class="title"><h1>Q4</h1></section>' }, { base: 1 })).toThrow(/disk full/);
    store.writeRow = realRow;
    // The steps after the one that failed still ran: no version kept for the write.
    expect(pages.latestVersion("q3")).toBe(1);
  });

  it("lets go of a folder set aside once its row names what replaced it, and a staged one left by an earlier run of this pid", () => {
    pages.writeFiles(null, { id: "q3", kind: "deck", title: "Q3 review" }, DECK);
    const written = pages.record("q3")!.updatedAt;
    // The crash came after the row was written: the old folder is stale.
    const stale = at("artifacts", `.q3.1.${written}.tmp.old`);
    mkdirSync(stale);
    writeFileSync(join(stale, "manifest.json"), JSON.stringify({ kind: "deck", title: "x", version: 1, files: {} }));
    // The crash came before: the row is older than the write, so the folder is left for the owner.
    const before = at("artifacts", `.q3.1.${written + 1}.tmp.old`);
    mkdirSync(before);
    // Staged by this pid in a run before this process started, as a container's restart repeats it.
    const earlier = at("artifacts", `.q3.${process.pid}.${clock + 10}.tmp`);
    mkdirSync(earlier);
    utimesSync(earlier, new Date(2000, 0, 1), new Date(2000, 0, 1));
    pages = new PageStore(ws.db, ws, new ProjectManifest(ws.db), () => (clock += EDIT_GAP_MS + 1));
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(before)).toBe(true);
    expect(existsSync(earlier)).toBe(false);
    expect(pages.view("q3")!.files).toEqual(DECK);
  });

  it("stages under a new name when the one for its time is taken", () => {
    const now = 5_000_000;
    pages = new PageStore(ws.db, ws, new ProjectManifest(ws.db), () => now);
    mkdirSync(at("artifacts", `.q3.${process.pid}.${now}.tmp`), { recursive: true });
    writeFileSync(at("artifacts", `.q3.${process.pid}.${now}.tmp`, "mine.txt"), "left");
    pages.writeFiles(null, { id: "q3", kind: "deck", title: "Q3 review" }, DECK);
    expect(pages.view("q3")!.files).toEqual(DECK);
    expect(readFileSync(at("artifacts", `.q3.${process.pid}.${now}.tmp`, "mine.txt"), "utf8")).toBe("left");
  });

  it.skipIf(process.platform === "win32")("refuses a FIFO planted as an artifact's file without waiting on it", () => {
    pages.writeFiles(null, { id: "q3", kind: "deck", title: "Q3 review" }, DECK);
    pages.writeHtml(null, { id: "memo", title: "Memo", html: "<h1>Memo</h1>" });
    for (const file of [at("artifacts", "q3", "slides", "intro.html"), at("artifacts", "memo.html")]) {
      rmSync(file);
      execFileSync("mkfifo", [file]);
    }
    expect(pages.get("q3")).toBeUndefined();
    expect(pages.whyUnreadable("q3")).toMatch(/not a plain file/);
    expect(pages.get("memo")).toBeUndefined();
  });

  it("writes no older widget spec over an artifact of HTML, by any road but a restore", () => {
    pages.writeFiles("demo", { id: "board", kind: "deck", title: "Board" }, DECK);
    expect(() => pages.write("demo", { id: "board", title: "Board", widgets: [{ type: "markdown", content: "x" }] })).toThrow(/not written over as an older widget spec/);
    expect(pages.view("board")!.files).toEqual(DECK);
  });

  it("keeps the owner's version when both changed the order: their sections, then KOS's new one, and their edited section even if KOS took it out", () => {
    pages.writeFiles(null, { id: "plan", kind: "doc", title: "Plan" }, DOC);
    const opened = pages.record("plan")!.updatedAt;
    const inner = /<article data-doc>([\s\S]*)<\/article>/.exec(html("plan"))![1]!;
    // KOS adds a section; the owner, on the version they opened, adds one of their own.
    pages.change("plan", { "doc.json": JSON.stringify({ sections: ["intro", "beds", "water"] }), "sections/water.html": "<h2>Water</h2><p>Drip.</p>" }, { base: 1 });
    const theirs = `${inner}<h2>Compost</h2><p>Two bins.</p>`;
    expect(() => pages.applyEdit("plan", { doc: theirs }, opened)).toThrow(/Your draft is kept/);
    pages.applyEdit("plan", { doc: theirs }, opened, { keep: "mine" });
    expect(JSON.parse(pages.view("plan")!.files["doc.json"]!)).toEqual({ sections: ["intro", "beds", "compost", "water"] });
    expect(html("plan")).toContain("Two bins.");
    expect(html("plan")).toContain("Drip.");
    // KOS takes out the section the owner is editing; keeping theirs brings it back.
    const reopened = pages.record("plan")!.updatedAt;
    const now = /<article data-doc>([\s\S]*)<\/article>/.exec(html("plan"))![1]!;
    pages.change("plan", { "doc.json": JSON.stringify({ sections: ["intro", "compost", "water"] }), "sections/beds.html": null }, { base: pages.latestVersion("plan") });
    pages.applyEdit("plan", { doc: now.replace("two in sun", "all in sun") }, reopened, { keep: "mine" });
    expect(JSON.parse(pages.view("plan")!.files["doc.json"]!).sections).toEqual(["intro", "beds", "compost", "water"]);
    expect(html("plan")).toContain("all in sun");
  });

  it("leaves as one document what does not split unchanged, and says to change it whole", () => {
    pages.writeHtml(null, { id: "odd", kind: "deck", title: "Odd", html: "<main data-deck><section>a</section><div>b</div></main>" });
    expect(pages.view("odd")).toMatchObject({ stored: "document", files: { "index.html": expect.any(String) } });
    expect(() => pages.change("odd", { "slides/a.html": "<section>x</section>" }, { base: 1 })).toThrow(/does not split .* change it as index.html/);
  });

  it("goes back to any version across all its files", () => {
    pages.writeFiles(null, { id: "q3", kind: "deck", title: "Q3 review" }, DECK);
    pages.change("q3", { "slides/growth.html": "<section><h2>Growth</h2><p>14%</p></section>", "slides/intro.html": '<section class="title"><h1>Q3</h1></section>' }, { base: 1 });
    pages.change("q3", { "slides/close.html": null, "deck.json": JSON.stringify({ slides: ["intro", "growth"] }) }, { base: 2 });
    pages.rollback("q3", 1);
    expect(pages.view("q3")!.files).toEqual(DECK);
    expect(pages.history("q3").at(-1)!.changed).toEqual(["deck.json", "slides/close.html", "slides/growth.html", "slides/intro.html"]);
  });

  it("moves, renames, copies, trashes and removes an artifact's folder with it", () => {
    pages.writeFiles(null, { id: "q3", kind: "deck", title: "Q3 review" }, DECK);
    pages.rename("q3", { title: "Q3" });
    expect(pages.view("q3")!.files).toEqual(DECK);
    pages.move("q3", "demo");
    expect(existsSync(at("artifacts", "q3"))).toBe(false);
    expect(readFileSync(at("projects", "demo", "pages", "q3", "slides", "intro.html"), "utf8")).toBe(DECK["slides/intro.html"]);
    expect(pages.recordAt("projects/demo/pages/q3/slides/intro.html")?.id).toBe("q3");
    expect(pages.recordAt("projects/demo/pages/q3/slides/new.html")?.id).toBe("q3");
    expect(pages.recordsUnder("projects/demo/pages").map((r) => r.id)).toEqual(["q3"]);
    const copy = pages.duplicate("q3");
    expect(pages.view(copy.id)!.files).toEqual(DECK);
    pages.trash("q3");
    pages.removeProject("demo");
    expect(pages.record("q3")).toMatchObject({ projectSlug: null, path: join("artifacts", "q3", "manifest.json") });
    expect(pages.view("q3")!.files).toEqual(DECK);
    expect(pages.remove("q3")).toBe(true);
    expect(existsSync(at("artifacts", "q3"))).toBe(false);
  });

  it("keeps a page's datasets beside it, and its code reads them", () => {
    pages.writeHtml("demo", { id: "sales", title: "Sales", html: "<h1>Sales</h1><div id=total></div>" });
    pages.change("sales", { "datasets/months.csv": "month,total\nJan,1200\nFeb,1350\n", "sources.json": '{"months":{"from":"the shop export, Dec 1"}}' }, { base: 1 });
    expect(existsSync(at("projects", "demo", "pages", "sales", "index.html"))).toBe(true);
    expect(html("sales")).toContain('<script type="application/json" data-kos-dataset="months">{"columns":["month","total"],"rows":[["Jan","1200"],["Feb","1350"]]}</script>');
  });

  it("exports a doc's Markdown and a sheet's CSV from their files", async () => {
    pages.writeFiles(null, { id: "plan", kind: "doc", title: "Plan" }, DOC);
    pages.writeFiles(null, { id: "spend", kind: "sheet", title: "Spend" }, { "book.json": JSON.stringify(BOOK) });
    const exporter = new ArtifactExporter({
      load: (id) => {
        const got = pages.get(id);
        if (got?.kind !== "html") throw new Error("not found");
        return { page: got.page, title: got.record.title };
      },
      call: async () => ({ rows: [] }),
      browser: () => Promise.reject(new Error("no Chrome here")),
      pageLib: () => root,
    });
    const md = (await exporter.export("plan", "md")).body.toString("utf8");
    expect(md).toContain("# Garden plan");
    expect(md).toContain("## Beds\n\nFour beds, two in sun.");
    expect(md).not.toContain("data-kos-part");
    const csv = (await exporter.export("spend", "csv")).body.toString("utf8");
    expect(csv).toBe("﻿Item,Cost\r\nRent,1800\r\nFood,450\r\n");
  });
});
