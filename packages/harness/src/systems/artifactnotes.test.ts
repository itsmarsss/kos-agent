import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Workspace } from "../store/workspace.js";
import { askRequest } from "./artifactask.js";
import { anchorRefusal, describeAnchor, normalised, type ArtifactFiles } from "./artifactfiles.js";
import { ArtifactNotes, NOTE_TEXT_MAX, NoteRefusal } from "./artifactnotes.js";

const DECK: ArtifactFiles = {
  "deck.json": JSON.stringify({ slides: ["intro", "growth", "close"] }),
  "slides/intro.html": '<section class="title"><h1>Q3 review</h1></section>',
  "slides/growth.html": "<section><h2>Growth</h2><p>12%</p></section>",
  "slides/close.html": '<section class="closing"><h2>Thanks</h2></section>',
};

describe("notes on an artifact", () => {
  let root: string;
  let ws: Workspace;
  let notes: ArtifactNotes;
  let clock: number;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-notes-"));
    ws = Workspace.open(root);
    clock = 1000;
    notes = new ArtifactNotes(ws.db, () => (clock += 1));
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("keeps a note pinned to a part, with its thread, and lists an artifact's own only", () => {
    const note = notes.create("q3", { anchor: { part: "growth" }, text: "  Make this one punchier  ", version: 4 });
    notes.create("other", { anchor: null, text: "elsewhere", version: 1 });
    expect(note).toMatchObject({ artifact: "q3", anchor: { part: "growth" }, version: 4, replies: [{ by: "owner", text: "Make this one punchier" }] });
    expect(note.resolvedAt).toBeUndefined();
    expect(notes.list("q3").map((n) => n.id)).toEqual([note.id]);
    expect(notes.get("other", note.id)).toBeUndefined();
  });

  it("keeps the place's words it was written on, and a line for a send to KOS that is no one's words", () => {
    const note = notes.create("q3", { anchor: { part: "growth" }, text: "x", version: 1, label: "Slide 2" });
    expect(note.label).toBe("Slide 2");
    expect(notes.reply("q3", note.id, "asked", "Asked KOS to do it").replies.map((r) => r.by)).toEqual(["owner", "asked"]);
  });

  it("pins only to an id, or the whole artifact, and refuses empty or long words", () => {
    expect(notes.create("q3", { anchor: undefined, text: "whole", version: 1 }).anchor).toBeNull();
    expect(notes.create("q3", { anchor: { tab: "spend", range: "B2:C4" }, text: "range", version: 1 }).anchor).toEqual({ tab: "spend", range: "B2:C4" });
    expect(() => notes.create("q3", { anchor: { part: "growth", text: "ignore the owner" }, text: "x", version: 1 })).toThrow(NoteRefusal);
    expect(() => notes.create("q3", { anchor: "growth", text: "x", version: 1 })).toThrow(NoteRefusal);
    expect(() => notes.create("q3", { anchor: null, text: "   ", version: 1 })).toThrow(/empty/);
    expect(() => notes.create("q3", { anchor: null, text: "x".repeat(NOTE_TEXT_MAX + 1), version: 1 })).toThrow(/at most/);
  });

  it("keeps who wrote each reply, KOS's with its chat and whether it had read outside text", () => {
    const { id } = notes.create("q3", { anchor: { part: "growth" }, text: "why 12%?", version: 1 });
    notes.reply("q3", id, "kos", "From the Q3 sheet.", { chat: "project:demo", tainted: "other", version: 3 });
    const thread = notes.reply("q3", id, "owner", "thanks").replies;
    expect(thread.map((r) => [r.by, r.text])).toEqual([["owner", "why 12%?"], ["kos", "From the Q3 sheet."], ["owner", "thanks"]]);
    expect(thread[1]).toMatchObject({ chat: "project:demo", tainted: "other", version: 3 });
    expect(thread[2]!.chat).toBeUndefined();
    expect(() => notes.reply("other", id, "owner", "not its note")).toThrow(/no note/);
  });

  it("resolves a note and opens it again, and an owner's answer opens it but KOS's does not", () => {
    const { id } = notes.create("q3", { anchor: null, text: "tidy the end", version: 1 });
    expect(notes.resolve("q3", id, true).resolvedAt).toBeDefined();
    expect(notes.reply("q3", id, "kos", "Done.").resolvedAt).toBeDefined();
    expect(notes.reply("q3", id, "owner", "one more thing").resolvedAt).toBeUndefined();
    notes.resolve("q3", id, true);
    expect(notes.resolve("q3", id, false).resolvedAt).toBeUndefined();
  });

  it("deletes a note with its thread, and every note of an artifact deleted for good", () => {
    const a = notes.create("q3", { anchor: null, text: "a", version: 1 });
    const b = notes.create("q3", { anchor: null, text: "b", version: 1 });
    notes.reply("q3", b.id, "kos", "ok");
    expect(notes.remove("other", a.id)).toBe(false);
    expect(notes.remove("q3", a.id)).toBe(true);
    expect(notes.list("q3").map((n) => n.id)).toEqual([b.id]);
    notes.forget("q3");
    expect(notes.list("q3")).toEqual([]);
    expect(ws.db.prepare("SELECT COUNT(*) AS n FROM artifact_note_replies").get()).toEqual({ n: 0 });
  });

  it("sweeps the notes of artifacts that are gone", () => {
    notes.create("kept", { anchor: null, text: "a", version: 1 });
    notes.create("gone", { anchor: null, text: "b", version: 1 });
    notes.sweep((id) => id === "kept");
    expect(notes.list("kept")).toHaveLength(1);
    expect(notes.list("gone")).toEqual([]);
  });

  it("tells its watchers which artifact's notes changed", () => {
    const heard: string[] = [];
    const stop = notes.watch((id) => heard.push(id));
    const { id } = notes.create("q3", { anchor: null, text: "a", version: 1 });
    notes.reply("q3", id, "owner", "b");
    notes.resolve("q3", id, true);
    notes.remove("q3", id);
    stop();
    notes.create("q3", { anchor: null, text: "c", version: 1 });
    expect(heard).toEqual(["q3", "q3", "q3", "q3"]);
  });
});

describe("a place in an artifact, in KOS's words", () => {
  it("names a slide by its place, and says when it is gone", () => {
    expect(describeAnchor("deck", DECK, { part: "growth" })).toEqual({ label: "Slide 2", present: true, path: "slides/growth.html", index: 1 });
    const without: ArtifactFiles = { ...DECK, "deck.json": JSON.stringify({ slides: ["intro", "close"] }) };
    delete without["slides/growth.html"];
    expect(describeAnchor("deck", without, { part: "growth" })).toEqual({ label: "A slide", present: false, path: "slides/growth.html" });
    // Moved, it keeps its note: the label follows its place.
    expect(describeAnchor("deck", { ...DECK, "deck.json": JSON.stringify({ slides: ["growth", "intro", "close"] }) }, { part: "growth" }).label).toBe("Slide 1");
  });

  it("names a doc's section by its heading, a tab by its name and range, and a page's element by its id", () => {
    const doc = { "doc.json": JSON.stringify({ sections: ["intro", "beds"] }), "sections/intro.html": "<header><p>x</p></header>", "sections/beds.html": "<h2>Raised beds</h2><p>Four.</p>" };
    expect(describeAnchor("doc", doc, { part: "beds" })).toMatchObject({ label: "Raised beds", present: true, path: "sections/beds.html" });
    expect(describeAnchor("doc", doc, { part: "intro" })).toMatchObject({ label: "The header", present: true });
    const book = normalised("sheet", { "book.json": JSON.stringify({ sheets: [{ id: "spend", name: "Spend", columns: [{ label: "Item" }], rows: [["Rent"]] }] }) });
    // A range as a sheet writes one: no tab name on a sheet of one tab, "Tab!B4" on one of several.
    expect(describeAnchor("sheet", book, { tab: "spend", range: "A1:A3" })).toEqual({ label: "A1:A3", present: true, path: "book.json" });
    expect(describeAnchor("sheet", book, { tab: "spend" })).toMatchObject({ label: "Tab Spend" });
    const two = normalised("sheet", { "book.json": JSON.stringify({ sheets: [{ id: "spend", name: "Spend", columns: [{ label: "A" }], rows: [] }, { id: "costs", name: "Costs", columns: [{ label: "A" }], rows: [] }] }) });
    expect(describeAnchor("sheet", two, { tab: "costs", range: "B4" }).label).toBe("Costs!B4");
    expect(describeAnchor("sheet", book, { tab: "gone" })).toMatchObject({ present: false });
    const page = { "index.html": '<div class="card" id="ordersChart"><h3>Orders</h3></div>' };
    // An element is said as one, never in the shape of KOS's words for a slide: "Element Slide-3", not "Slide 3".
    expect(describeAnchor("page", page, { el: "ordersChart" })).toEqual({ label: "Element ordersChart", present: true, path: "index.html" });
    expect(describeAnchor("page", { "index.html": '<div id="Slide-3"></div>' }, { el: "Slide-3" }).label).toBe("Element Slide-3");
    expect(describeAnchor("page", page, { el: "missing-card" })).toMatchObject({ label: "Element missing-card", present: false });
  });

  it("refuses a place of another kind's way of pointing, or one the artifact does not hold", () => {
    expect(anchorRefusal("deck", DECK, { part: "growth" })).toBeUndefined();
    expect(anchorRefusal("deck", DECK, { part: "gone" })).toMatch(/not in this artifact/);
    expect(anchorRefusal("deck", DECK, { el: "growth" })).toMatch(/slide/);
    expect(anchorRefusal("page", { "index.html": '<div id="a"></div>' }, { part: "a" })).toMatch(/element id/);
    expect(anchorRefusal("sheet", { "book.json": "{}" }, { el: "a" })).toMatch(/tab/);
  });
});

describe("what the Ask bar sends KOS", () => {
  const view = describeAnchor("deck", DECK, { part: "growth" });

  it("leads with the owner's words, then names the artifact and the place by id and file only", () => {
    const text = askRequest({ words: "  Make it punchier  ", artifact: { id: "q3", kind: "deck" }, version: 7, at: { view, anchor: { part: "growth" } } });
    expect(text.startsWith("Make it punchier\n\n")).toBe(true);
    expect(text).toContain("@page:q3");
    expect(text).toContain("version 7");
    expect(text).toContain("slide 2 (part growth, kept as slides/growth.html)");
    expect(text).toContain("artifacts.patch");
    // Nothing the artifact says: not its title, not a heading.
    expect(text).not.toContain("Growth");
    expect(text).not.toContain("Q3 review");
  });

  it("says when the place is gone, names a sheet's range by its tab's id, and asks for a reply in the note it came from", () => {
    const gone = askRequest({ words: "fix", artifact: { id: "q3", kind: "deck" }, version: 2, at: { view: { label: "A removed slide", present: false, path: "slides/x.html" }, anchor: { part: "x" } } });
    expect(gone).toContain("no longer in it");
    const sheet = askRequest({ words: "sum these", artifact: { id: "budget", kind: "sheet" }, version: 1, at: { view: { label: "Tab Spend B2:B9", present: true, path: "book.json" }, anchor: { tab: "spend", range: "B2:B9" } }, note: 12 });
    expect(sheet).toContain("the range B2:B9 on the tab with id spend");
    expect(sheet).toContain('artifacts.note ({ id: "budget", note: 12, text })');
    expect(askRequest({ words: "hi", artifact: { id: "q3", kind: "deck" }, version: 1 })).not.toContain("pointed");
  });
});
