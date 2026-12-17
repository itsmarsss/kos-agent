import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Workspace } from "../store/workspace.js";
import { FactsStore } from "./facts.js";
import { claimLine, PageLog, importPage, listPages, readPage, writePage } from "./pages.js";
import { ReviewQueue } from "./review.js";

describe("the review queue", () => {
  let root: string;
  let ws: Workspace;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-review-"));
    ws = Workspace.open(root);
  });
  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("keeps one open item per question, and remembers how it was settled", () => {
    let t = 100;
    const q = new ReviewQueue(ws.db, () => t++);
    const a = q.add("contradiction", ["project:pantry/city", "global/city"], "Lisbon vs Toronto");
    const again = q.add("contradiction", ["global/city", "project:pantry/city"], "same thing");
    expect(again.id).toBe(a.id);
    expect(q.pending()).toHaveLength(1);
    expect(q.resolve(a.id, "kept global")).toMatchObject({ resolvedAt: 101, resolution: "kept global" });
    expect(q.pending()).toEqual([]);
    expect(q.add("contradiction", ["global/city", "project:pantry/city"], "later").id).not.toBe(a.id);
    expect(q.recent().map((i) => i.id)).toHaveLength(2);
  });

  it("carries what KOS leaned to, and gains the columns on a table from before", () => {
    // The table as it was: no lean, no sure.
    ws.db.exec(`CREATE TABLE memory_review (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, keys TEXT NOT NULL, note TEXT NOT NULL, created_at INTEGER NOT NULL, resolved_at INTEGER, resolution TEXT)`);
    ws.db.exec(`INSERT INTO memory_review (kind, keys, note, created_at) VALUES ('other', '["global/x"]', 'old', 1)`);
    const q = new ReviewQueue(ws.db);
    expect(q.get(1)).toMatchObject({ note: "old", lean: null, sure: null });
    const a = q.add("contradiction", ["global/city", "project:pantry/city"], "Lisbon vs Toronto", { lean: "keep global/city", sure: 0.6 });
    expect(a).toMatchObject({ lean: "keep global/city", sure: 0.6 });
    // Asked again after a fresh look, the open item carries the newer view.
    const again = q.add("contradiction", ["project:pantry/city", "global/city"], "Toronto is newer", { lean: "keep project:pantry/city", sure: 1.4 });
    expect(again.id).toBe(a.id);
    expect(again).toMatchObject({ note: "Toronto is newer", lean: "keep project:pantry/city", sure: 1 });
    expect(q.pending()).toHaveLength(2);
  });

  it("tells the owner's edit from its own writing, and reads claim lines back as the owner's word", () => {
    const facts = new FactsStore(ws.db);
    const log = new PageLog(ws.db);
    facts.upsert("owner", { key: "city", value: "Montreal", kind: "fact" });
    facts.upsert("owner", { key: "database", value: "sqlite", kind: "fact", scope: "project:pantry" });
    const page = "# Owner\n\n## Home\n- city: Montreal\n- coffee_order: flat white\nSome prose that is not a claim.\n";
    writePage(ws, "profile", page);
    log.record("profile", page);
    expect(log.edited(ws)).toEqual([]);
    // The owner corrects a line and adds one; the dream job's own write is not an edit.
    writePage(ws, "profile", page.replace("Montreal", "Lisbon"));
    writePage(ws, "pantry", "- database: postgres\n");
    expect(log.edited(ws).sort()).toEqual(["pantry", "profile"]);
    const got = importPage(ws, facts, log, "owner", "profile", "agent");
    expect(got).toMatchObject({ scope: "global", imported: ["city", "coffee_order"], unchanged: 0 });
    expect(facts.get("owner", "city")).toMatchObject({ value: "Lisbon", trust: "agent", source: "page:profile" });
    expect(facts.history("owner", "city")).toHaveLength(2);
    expect(facts.get("owner", "coffee_order")?.value).toBe("flat white");
    expect(facts.get("owner", "coffee_order")).toMatchObject({ trust: "agent" });
    expect(importPage(ws, facts, log, "owner", "pantry", "agent")).toMatchObject({ scope: "project:pantry", imported: ["database"] });
    expect(facts.get("owner", "database", "project:pantry")?.value).toBe("postgres");
    expect(log.edited(ws)).toEqual([]);
    // Reading again changes nothing.
    expect(importPage(ws, facts, log, "owner", "profile", "agent")).toMatchObject({ imported: [], unchanged: 2 });
    expect(() => importPage(ws, facts, log, "owner", "nothing", "agent")).toThrow(/no page/);
    // A claim line names a key exactly as KOS keeps keys, in any script; anything else is prose.
    expect(claimLine("- Favorite tea: oolong")).toBeUndefined();
    expect(claimLine("- favorite_tea: oolong")).toEqual({ key: "favorite_tea", value: "oolong" });
    expect(claimLine("* 住所: Toronto")).toEqual({ key: "住所", value: "Toronto" });
    // A line in the shape pages always had still imports as it did.
    expect(claimLine("- favorite_tea_: oolong")).toEqual({ key: "favorite_tea_", value: "oolong" });
    expect(claimLine("- a__b: c")).toEqual({ key: "a__b", value: "c" });
    expect(claimLine("- Café: c")).toBeUndefined();
  });

  it("makes the owner's word, on their own import, only of the lines their edit changed", () => {
    const facts = new FactsStore(ws.db);
    const log = new PageLog(ws.db);
    // What KOS wrote: a line of its own belief, which the owner's click must not turn into theirs.
    const page = "# Owner\n- city: Montreal\n- diet: planted by a chat\n";
    writePage(ws, "profile", page);
    log.record("profile", page);
    writePage(ws, "profile", page.replace("Montreal", "Lisbon"));
    importPage(ws, facts, log, "owner", "profile", "owner");
    expect(facts.get("owner", "city")).toMatchObject({ value: "Lisbon", trust: "owner" });
    expect(facts.get("owner", "diet")).toMatchObject({ trust: "agent" });
  });

  it("writes pages under memory/, inside the jail, and lists them", () => {
    const page = writePage(ws, "profile", "# Owner\n- city: Lisbon");
    expect(page.path).toBe("memory/profile.md");
    expect(readPage(ws, "profile")).toBe("# Owner\n- city: Lisbon\n");
    expect(listPages(ws).map((p) => p.name)).toEqual(["profile"]);
    expect(() => writePage(ws, "../escape", "x")).toThrow(/not a page name/);
    expect(readPage(ws, "nothing")).toBeUndefined();
  });
});
