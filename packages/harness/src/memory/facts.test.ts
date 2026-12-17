import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Workspace } from "../store/workspace.js";
import { FactsStore, FORGET_HOLD_MS, normalizeKey, RenameError, stem } from "./facts.js";

describe("a key as every writer keeps it", () => {
  /** The rule keys were always kept by, to hold the new one to it. */
  const old = (raw: string): string => raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);

  it("is the old rule, unchanged, for every name it gave a key for", () => {
    const names = [
      "home_city",
      "owner.timezone",
      "bakery-hours",
      "Home City",
      "HomeCity",
      "café_au_lait",
      "résumé target",
      "İstanbul",
      "12345",
      "x".repeat(70),
      "the_owners_preferred_coffee_order_at_the_bakery_on_weekends_and_holidays",
      "aaaaaaaaa_bbbbbbbbb_ccccccccc_ddddddddd_eeeeeeeee_fffffffff_ggggg",
    ];
    for (const n of names) expect([n, normalizeKey(n)]).toEqual([n, old(n)]);
    // A key cut at 60 just after an underscore keeps it, as it always did, and is its own key.
    const cut = normalizeKey("aaaaaaaaa_bbbbbbbbb_ccccccccc_ddddddddd_eeeeeeeee_fffffffff_ggggg")!;
    expect(cut.endsWith("_")).toBe(true);
    expect(normalizeKey(cut)).toBe(cut);
  });

  it("keeps a name with no ASCII letter or digit by its own letters, any script, accents with their letters", () => {
    expect(["住所", "コーヒー", "हिन्दी", "  𠀀𠀁 ", "!!!"].map(normalizeKey)).toEqual(["住所", "コーヒー", "हिन्दी", "𠀀𠀁", undefined]);
    for (const k of ["住所", "コーヒー", "हिन्दी"]) expect(normalizeKey(k)).toBe(k);
    // Cut at 60 after a gap, a fallback key drops the underscore left at its end, so it is its own key.
    const long = normalizeKey(`${"住".repeat(59)} 住`)!;
    expect(long).toBe("住".repeat(59));
    expect(normalizeKey(long)).toBe(long);
  });

  it("takes a 60-character name as itself only when it is a key the old rule cut after an underscore", () => {
    for (const odd of [`a__${"b".repeat(57)}`, `${"a_".repeat(29)}b_`, `_${"a".repeat(59)}`, `${"a".repeat(58)}__`, `${"ab_".repeat(20)}`.slice(0, 59) + "_"]) {
      const k = normalizeKey(odd)!;
      expect([odd, k]).toEqual([odd, odd.length === 60 && odd.endsWith("_") && old(odd) === odd.slice(0, 59) ? odd : old(odd)]);
      expect(normalizeKey(k)).toBe(k);
    }
  });

  it("finds every key it makes again, in any script", () => {
    for (const name of ["住所", "コーヒー 豆", "हिन्दी", "Ａ１", "𠀀𠀁", `${"住".repeat(59)} 住`, "é".normalize("NFD")]) {
      const k = normalizeKey(name);
      if (k) expect([name, normalizeKey(k)]).toEqual([name, k]);
    }
  });
});

describe("FactsStore", () => {
  let root: string;
  let ws: Workspace;
  let facts: FactsStore;
  let clock: number;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-facts-"));
    ws = Workspace.open(root);
    clock = 1000;
    facts = new FactsStore(ws.db, () => clock);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  describe("a forget held for its Undo", () => {
    const seed = (): void => {
      facts.upsert("u1", { key: "hours", value: "Open 8 to 2.", kind: "fact", tags: ["bakery"], pinned: true, evidence: [7] });
      facts.upsert("u1", { key: "hours", value: "Open 8 to 3 in December.", kind: "fact", scope: "project:bakery", trust: "agent", evidence: [8] });
      facts.upsert("u1", { key: "city", value: "Toronto.", kind: "fact" });
    };

    it("takes the claims out of every read at once, in the scope named, and hands their log lines to withhold with the hold", () => {
      seed();
      const withheld: [number[], number][] = [];
      const { held, hold } = facts.hold("u1", "hours", "global", (events, id) => withheld.push([events, id]));
      expect(held).toBe(1);
      expect(withheld).toEqual([[[7], hold]]);
      expect(facts.get("u1", "hours", "global")).toBeUndefined();
      expect(facts.get("u1", "hours")!.scope).toBe("project:bakery");
      expect(facts.all("u1").map((f) => f.key).sort()).toEqual(["city", "hours"]);
      expect(facts.pinned("u1")).toEqual([]);
      expect(facts.standing("u1", ["global"]).map((f) => f.key)).not.toContain("hours");
      expect(facts.search("u1", "open hours", 10, { scopes: ["global"] })).toEqual([]);
      expect(facts.tags("u1")).toEqual([]);
      expect(facts.history("u1", "hours").map((f) => f.scope)).toEqual(["project:bakery"]);
      expect(facts.count("u1")).toBe(2);
      // Held, the key can be said again in its scope.
      facts.upsert("u1", { key: "hours", value: "Open 9 to 2.", kind: "fact" });
      expect(facts.get("u1", "hours", "global")!.value).toBe("Open 9 to 2.");
    });

    it("brings back exactly the hold undone, its log lines released, and never a second current claim", () => {
      seed();
      const { hold } = facts.hold("u1", "hours", undefined);
      const released: number[][] = [];
      expect(facts.restore("u1", hold, (events) => released.push(events))).toEqual({ restored: 2, kept: [], moved: [], newerHeld: [] });
      expect(released[0]!.sort()).toEqual([7, 8]);
      expect(facts.get("u1", "hours", "global")).toMatchObject({ value: "Open 8 to 2.", pinned: true, tags: ["bakery"] });
      expect(facts.get("u1", "hours", "project:bakery")!.trust).toBe("agent");
      // Forget the first, say it again, forget the second: Undo brings back the second alone.
      const first = facts.hold("u1", "hours", "global").hold;
      clock += 10;
      facts.upsert("u1", { key: "hours", value: "Open 9 to 2.", kind: "fact" });
      const second = facts.hold("u1", "hours", "global").hold;
      expect(facts.restore("u1", second)).toEqual({ restored: 1, kept: [], moved: [], newerHeld: [] });
      expect(facts.get("u1", "hours", "global")!.value).toBe("Open 9 to 2.");
      // The first, undone now, would be a second current claim: it stays held, for the sweep.
      expect(facts.restore("u1", first)).toEqual({ restored: 0, kept: ["global"], moved: [], newerHeld: [] });
      expect(facts.get("u1", "hours", "global")!.value).toBe("Open 9 to 2.");
      // Its hold is spent: no Undo left to offer for it.
      expect(facts.holds("u1", 0, FORGET_HOLD_MS).map((h) => h.hold)).not.toContain(first);
    });

    it("ends with the newer claim whichever of two forgets of one key is undone first", () => {
      facts.upsert("u1", { key: "zeta", value: "A1", kind: "fact" });
      const first = facts.hold("u1", "zeta", "global").hold;
      clock += 10;
      facts.upsert("u1", { key: "zeta", value: "A2", kind: "fact" });
      const second = facts.hold("u1", "zeta", "global").hold;
      // The older first: the newer is held, so the older stays held, its Undo spent; the newer's still works.
      expect(facts.restore("u1", first)).toEqual({ restored: 0, kept: ["global"], moved: [], newerHeld: ["global"] });
      expect(facts.holds("u1", 0, FORGET_HOLD_MS).map((h) => h.hold)).toEqual([second]);
      expect(facts.restore("u1", second)).toEqual({ restored: 1, kept: [], moved: [], newerHeld: [] });
      expect(facts.get("u1", "zeta")!.value).toBe("A2");
      // The newer first, then the older: the older finds the newer and stays held.
      const again = facts.hold("u1", "zeta", "global").hold;
      expect(facts.restore("u1", again).restored).toBe(1);
      expect(facts.get("u1", "zeta")!.value).toBe("A2");
    });

    it("keeps a claim's versions, revisions and date through a rename and back", () => {
      facts.upsert("u1", { key: "addr", value: "12 Elm St.", kind: "fact" });
      clock += 10;
      const now = facts.upsert("u1", { key: "addr", value: "34 Oak Ave.", kind: "fact" });
      clock += 1000;
      const moved = facts.rename("u1", "addr", "home.address");
      expect(moved.updatedAt).toBe(now.updatedAt);
      expect(facts.trace(moved.id)!.before.map((b) => b.value)).toEqual(["12 Elm St."]);
      expect(facts.changes("u1").map((c) => [c.key, c.was, c.value])).toEqual([["home.address", "12 Elm St.", "34 Oak Ave."]]);
      const back = facts.rename("u1", "home.address", "addr");
      expect(facts.trace(back.id)!.before.map((b) => b.value)).toEqual(["12 Elm St."]);
      expect(facts.trace(back.id)!.revisions.map((r) => r.action)).toEqual(["supersede", "rename", "rename"]);
    });

    it("keeps a hold when an older claim was renamed onto its key meanwhile, never two current claims", () => {
      facts.upsert("u1", { key: "home", value: "Old home", kind: "fact" });
      facts.upsert("u1", { key: "addr", value: "Addr", kind: "fact" });
      const held = facts.hold("u1", "addr", "global").hold;
      facts.rename("u1", "home", "addr");
      expect(facts.restore("u1", held)).toEqual({ restored: 0, kept: ["global"], moved: [], newerHeld: [] });
      expect(facts.get("u1", "addr")!.value).toBe("Old home");
      expect(facts.holds("u1", 0, FORGET_HOLD_MS)).toEqual([]);
    });

    it("says where a held key's claim went when it was renamed since, and brings back nothing", () => {
      facts.upsert("u1", { key: "x", value: "old", kind: "fact" });
      const held = facts.hold("u1", "x", "global").hold;
      clock += 10;
      facts.upsert("u1", { key: "x", value: "new", kind: "fact" });
      facts.rename("u1", "x", "y");
      expect(facts.restore("u1", held)).toEqual({ restored: 0, kept: ["global"], moved: [{ scope: "global", to: "y" }], newerHeld: [] });
      expect(facts.get("u1", "x")).toBeUndefined();
      expect(facts.get("u1", "y")!.value).toBe("new");
    });

    it("never gives a hold's id twice, after a restore or a sweep, so a stale Undo finds nothing", () => {
      seed();
      const a = facts.hold("u1", "city", undefined).hold;
      facts.restore("u1", a);
      const b = facts.hold("u1", "city", undefined).hold;
      clock += FORGET_HOLD_MS;
      facts.sweep(clock - FORGET_HOLD_MS);
      facts.upsert("u1", { key: "city", value: "Ottawa.", kind: "fact" });
      const c = facts.hold("u1", "city", undefined).hold;
      expect(new Set([a, b, c]).size).toBe(3);
      expect(facts.restore("u1", b)).toEqual({ restored: 0, kept: [], moved: [], newerHeld: [] });
      expect(facts.restore("u1", a)).toEqual({ restored: 0, kept: [], moved: [], newerHeld: [] });
      expect(facts.get("u1", "city")).toBeUndefined();
    });

    it("is forgotten for good by the sweep once the hold is over, its log redacted in the same transaction, and not before", () => {
      seed();
      const { hold } = facts.hold("u1", "hours", "project:bakery");
      clock += FORGET_HOLD_MS - 1;
      const early: number[][] = [];
      facts.sweep(clock - FORGET_HOLD_MS, (events) => early.push(events));
      expect(early).toEqual([]);
      expect(facts.restore("u1", hold).restored).toBe(1);
      const again = facts.hold("u1", "hours", "project:bakery");
      const heldAt = clock;
      clock += FORGET_HOLD_MS;
      const redacted: number[][] = [];
      facts.sweep(clock - FORGET_HOLD_MS, (events) => redacted.push(events));
      expect(redacted).toEqual([[8]]);
      expect(facts.restore("u1", again.hold)).toEqual({ restored: 0, kept: [], moved: [], newerHeld: [] });
      expect(facts.get("u1", "hours", "global")!.value).toBe("Open 8 to 2.");
      // The tombstone is dated when the owner forgot, not when the sweep came by.
      expect(facts.lastChange("u1", "hours", "project:bakery")).toBe(heldAt);
    });

    it("leaves the claims held and the log as it was when redacting fails, for the next sweep", () => {
      seed();
      facts.hold("u1", "hours", "global");
      clock += FORGET_HOLD_MS;
      expect(() => facts.sweep(clock - FORGET_HOLD_MS, () => { throw new Error("disk full"); })).toThrow("disk full");
      expect(ws.db.prepare(`SELECT count(*) AS n FROM memory_claims WHERE key = 'hours' AND forgotten_at IS NOT NULL`).get()).toEqual({ n: 1 });
      expect(ws.db.prepare(`SELECT count(*) AS n FROM memory_evidence WHERE event_id = 7`).get()).toEqual({ n: 1 });
      const later: number[][] = [];
      facts.sweep(clock - FORGET_HOLD_MS, (events) => later.push(events));
      expect(later).toEqual([[7]]);
    });

    it("adds its columns and indexes to a workspace from before, once, however often it opens", () => {
      seed();
      ws.db.exec(`DROP INDEX memory_claims_current; CREATE UNIQUE INDEX memory_claims_current ON memory_claims (user_id, scope, key) WHERE superseded_at IS NULL`);
      const again = new FactsStore(ws.db, () => clock);
      new FactsStore(ws.db, () => clock);
      const index = ws.db.prepare(`SELECT sql FROM sqlite_master WHERE name = 'memory_claims_current'`).get() as { sql: string };
      expect(index.sql).toContain("forgotten_at IS NULL");
      expect(ws.db.prepare(`SELECT name FROM sqlite_master WHERE name = 'memory_claims_held'`).get()).toBeTruthy();
      again.hold("u1", "city", undefined);
      again.upsert("u1", { key: "city", value: "Montreal.", kind: "fact" });
      expect(again.get("u1", "city")!.value).toBe("Montreal.");
    });

    it("keeps the tags a claim carried before the rules first, and a promote keeps them", () => {
      facts.upsert("u1", { key: "t", value: "v", kind: "fact", scope: "project:p" });
      ws.db.prepare(`UPDATE memory_claims SET tags = ? WHERE key = 't'`).run(JSON.stringify(["<legacy>"]));
      const many = Array.from({ length: 25 }, (_, i) => `t${i}`);
      expect(facts.setMeta("u1", "t", { tags: [...many, "<legacy>"] }, "project:p")!.tags).toEqual(["<legacy>", ...many.slice(0, 19)]);
      const claim = facts.get("u1", "t", "project:p")!;
      facts.upsert("u1", { key: "t", value: "v", kind: "fact", tags: claim.tags, vouched: claim.tags });
      expect(facts.get("u1", "t", "global")!.tags[0]).toBe("<legacy>");
    });

    it("tags a claim without making it the owner's", () => {
      facts.upsert("u1", { key: "resume", value: "Ops roles.", kind: "fact", trust: "external" }, "caller:resume-ops");
      const tagged = facts.setMeta("u1", "resume", { tags: ["career", " ", "career", "<b>"] })!;
      expect(tagged).toMatchObject({ tags: ["career"], source: "caller:resume-ops", trust: "external", value: "Ops roles." });
    });
  });

  describe("a rename", () => {
    it("moves the claim whole in its scope, keeps the old one in history, and undoes as the rename back", () => {
      facts.upsert("u1", { key: "resume", value: "Ops roles.", kind: "fact", trust: "external", tags: ["career"], pinned: false, evidence: [5] }, "caller:resume-ops");
      const moved = facts.rename("u1", "resume", "career.target");
      expect(moved).toMatchObject({ key: "career.target", value: "Ops roles.", source: "caller:resume-ops", trust: "external", tags: ["career"], scope: "global" });
      expect(facts.get("u1", "resume")).toBeUndefined();
      // One row, one history: nothing is left under the old name.
      expect(facts.history("u1", "resume")).toEqual([]);
      expect(facts.trace(moved.id)!.evidence).toEqual([5]);
      const back = facts.rename("u1", "career.target", "resume");
      expect(back).toMatchObject({ key: "resume", trust: "external", source: "caller:resume-ops" });
      expect(facts.get("u1", "career.target")).toBeUndefined();
    });

    it("moves what the claim replaced with it, so forgetting the new name leaves nothing under either", () => {
      facts.upsert("u1", { key: "addr", value: "12 Elm St.", kind: "fact" });
      clock += 10;
      facts.upsert("u1", { key: "addr", value: "34 Oak Ave.", kind: "fact" });
      facts.rename("u1", "addr", "home.address");
      expect(facts.history("u1", "home.address").map((f) => f.value)).toEqual(["12 Elm St.", "34 Oak Ave."]);
      facts.delete("u1", "home.address");
      expect(facts.history("u1", "addr")).toEqual([]);
      expect(facts.history("u1", "home.address")).toEqual([]);
    });

    it("changes a claim's kind alone, its source and trust kept", () => {
      facts.upsert("u1", { key: "tone", value: "Short.", kind: "fact", trust: "external" }, "caller:x");
      expect(facts.setMeta("u1", "tone", { kind: "preference", tags: ["voice"] })).toMatchObject({ kind: "preference", tags: ["voice"], trust: "external", source: "caller:x" });
    });

    it("moves every claim under the old name there, an archived one too, and leaves the old name a tombstone", () => {
      facts.upsert("u1", { key: "addr", value: "12 Elm", kind: "fact" });
      facts.archive("u1", "addr", "global", "dream");
      clock += 10;
      facts.upsert("u1", { key: "addr", value: "34 Oak", kind: "fact" });
      clock += 10;
      facts.rename("u1", "addr", "home");
      expect(facts.lastChange("u1", "addr", "global")).toBe(clock);
      facts.delete("u1", "home");
      expect(facts.history("u1", "addr")).toEqual([]);
      // A name that is the old one is no rename.
      facts.upsert("u1", { key: "k", value: "v", kind: "fact" });
      expect(facts.rename("u1", "k", "k").key).toBe("k");
    });

    it("refuses a name with earlier versions there, archived ones too, saying why", () => {
      facts.upsert("u1", { key: "addr", value: "Archived addr", kind: "fact" });
      facts.archive("u1", "addr", "global", "x");
      facts.upsert("u1", { key: "home", value: "Home", kind: "fact" });
      expect(() => facts.rename("u1", "home", "addr")).toThrow(/addr has earlier versions/);
      expect(facts.history("u1", "addr").map((f) => f.value)).toEqual(["Archived addr"]);
      expect(facts.get("u1", "home")!.value).toBe("Home");
    });

    it("finds a rename of a name outside the basic plane exactly", () => {
      facts.upsert("u1", { key: "𠀀", value: "old", kind: "fact" });
      const held = facts.hold("u1", "𠀀", "global").hold;
      clock += 10;
      facts.upsert("u1", { key: "𠀀", value: "new", kind: "fact" });
      facts.rename("u1", "𠀀", "y");
      expect(facts.restore("u1", held)).toEqual({ restored: 0, kept: ["global"], moved: [{ scope: "global", to: "y" }], newerHeld: [] });
    });

    it("says a claim under the key now, before where an older one went", () => {
      facts.upsert("u1", { key: "x", value: "old", kind: "fact" });
      const held = facts.hold("u1", "x", "global").hold;
      clock += 10;
      facts.upsert("u1", { key: "x", value: "mid", kind: "fact" });
      facts.rename("u1", "x", "y");
      facts.upsert("u1", { key: "x", value: "newest", kind: "fact" });
      expect(facts.restore("u1", held)).toEqual({ restored: 0, kept: ["global"], moved: [], newerHeld: [] });
    });

    it("rebuilds the holds' counter an earlier build made, its ids carried on", () => {
      ws.db.exec(`DROP TABLE memory_holds; CREATE TABLE memory_holds (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, at INTEGER NOT NULL); INSERT INTO memory_holds (id, user_id, at) VALUES (41, 'u1', 1)`);
      const again = new FactsStore(ws.db, () => clock);
      again.upsert("u1", { key: "k", value: "v", kind: "fact" });
      expect(again.hold("u1", "k", undefined).hold).toBe(42);
    });

    it("refuses a name that already holds a claim in that scope, and a name with none", () => {
      facts.upsert("u1", { key: "a", value: "one", kind: "fact" });
      facts.upsert("u1", { key: "b", value: "two", kind: "fact" });
      expect(() => facts.rename("u1", "a", "b")).toThrow(RenameError);
      expect(facts.get("u1", "a")!.value).toBe("one");
      expect(facts.get("u1", "b")!.value).toBe("two");
      expect(() => facts.rename("u1", "nope", "c")).toThrow(/nothing is remembered as nope/);
    });
  });

  it("keeps the owner's standing preferences in every turn, matched or not, and pinned entries before them", () => {
    facts.upsert("u1", { key: "diet", value: "The owner is vegetarian.", kind: "preference", trust: "owner" });
    clock = 2000;
    facts.upsert("u1", { key: "units", value: "Metric for everything.", kind: "preference", trust: "owner" });
    facts.upsert("u1", { key: "allergy", value: "Peanuts.", kind: "fact", pinned: true });
    facts.upsert("u1", { key: "city", value: "Toronto.", kind: "fact" });
    facts.upsert("u1", { key: "tone", value: "Says it was told so.", kind: "preference", trust: "external" });
    // An agent's note with no owner's words as evidence is not the owner's preference: it waits to be matched.
    facts.upsert("u1", { key: "style", value: "Likes long answers.", kind: "preference", trust: "agent" });
    facts.upsert("u1", { key: "output", value: "Wants JSON.", kind: "preference", trust: "tool" });
    facts.upsert("u1", { key: "theme", value: "Dark pages.", kind: "preference", scope: "project:site", trust: "owner" });
    const keys = (scopes: string[]): string[] => facts.standing("u1", scopes).map((f) => f.key);
    // Pinned first; the owner's preferences newest first.
    expect(keys(["global"])).toEqual(["allergy", "units", "diet"]);
    // A project's own preferences come in that project only.
    expect(keys(["global", "project:site"])).toContain("theme");
    // The limit bounds pinned and preferences together.
    expect(facts.standing("u1", ["global"], 2).map((f) => f.key)).toEqual(["allergy", "units"]);
  });

  it("reads nothing from an empty scope list: a guest with no project is told none of the owner's claims", () => {
    facts.upsert("u1", { key: "employer", value: "Works at Acme.", kind: "fact", pinned: true });
    facts.upsert("u1", { key: "diet", value: "The owner is vegetarian.", kind: "preference", trust: "owner" });
    facts.upsert("u1", { key: "plan", value: "The plan is to move in May.", kind: "fact" });
    expect(facts.all("u1", [])).toEqual([]);
    expect(facts.pinned("u1", [])).toEqual([]);
    expect(facts.standing("u1", [], 8)).toEqual([]);
    expect(facts.search("u1", "what is the plan", 10, { scopes: [] })).toEqual([]);
    expect(facts.search("u1", "", 10, { scopes: [] })).toEqual([]);
    // No list at all is still every scope.
    expect(facts.all("u1").map((f) => f.key).sort()).toEqual(["diet", "employer", "plan"]);
  });

  it("inserts and reads a fact", () => {
    facts.upsert("u1", { key: "timezone", value: "UTC", kind: "fact" });
    expect(facts.get("u1", "timezone")).toMatchObject({
      key: "timezone",
      value: "UTC",
      kind: "fact",
    });
  });

  it("replaces a value by supersession: the current claim is new, the old one kept", () => {
    facts.upsert("u1", { key: "timezone", value: "UTC", kind: "fact" });
    clock = 2000;
    facts.upsert("u1", { key: "timezone", value: "PST", kind: "fact" });
    const now = facts.get("u1", "timezone")!;
    expect(now).toMatchObject({ value: "PST", createdAt: 2000, updatedAt: 2000 });
    expect(facts.history("u1", "timezone").map((f) => [f.value, f.createdAt, f.supersededAt])).toEqual([["UTC", 1000, 2000], ["PST", 2000, null]]);
  });

  it("scopes facts per user", () => {
    facts.upsert("u1", { key: "k", value: "a", kind: "fact" });
    facts.upsert("u2", { key: "k", value: "b", kind: "fact" });
    expect(facts.get("u1", "k")?.value).toBe("a");
    expect(facts.get("u2", "k")?.value).toBe("b");
  });

  it("searches keys and values", () => {
    facts.upsert("u1", { key: "timezone", value: "UTC", kind: "fact" });
    facts.upsert("u1", { key: "city", value: "Tokyo", kind: "fact" });
    expect(facts.search("u1", "timezone").map((f) => f.key)).toEqual(["timezone"]);
    // A key's words are whole: a fragment inside one is not that word.
    expect(facts.search("u1", "zone")).toEqual([]);
    expect(facts.search("u1", "Tokyo").map((f) => f.key)).toEqual(["city"]);
  });

  it("deletes a fact, every version of it, and says which events it was drawn from", () => {
    facts.upsert("u1", { key: "k", value: "v", kind: "fact", evidence: [7] });
    facts.upsert("u1", { key: "k", value: "w", kind: "fact", evidence: [9] });
    expect(facts.delete("u1", "k")).toEqual({ removed: true, evidence: [7, 9] });
    expect(facts.get("u1", "k")).toBeUndefined();
    expect(facts.history("u1", "k")).toEqual([]);
    expect(facts.delete("u1", "k")).toEqual({ removed: false, evidence: [] });
  });

  it("supersedes rather than overwrites, and keeps the pin and tags across", () => {
    facts.upsert("u1", { key: "city", value: "Toronto", kind: "fact", tags: ["home"], pinned: true, evidence: [1] }, "c1");
    clock = 2000;
    const moved = facts.upsert("u1", { key: "city", value: "Lisbon", kind: "fact", evidence: [2] }, "c2");
    expect(moved).toMatchObject({ value: "Lisbon", pinned: true, tags: ["home"], supersededAt: null, source: "c2" });
    const history = facts.history("u1", "city");
    expect(history.map((f) => [f.value, f.supersededAt])).toEqual([["Toronto", 2000], ["Lisbon", null]]);
    expect(moved.supersedes).toBe(history[0]!.id);
    expect(facts.all("u1").map((f) => f.value)).toEqual(["Lisbon"]);
    const trace = facts.trace(moved.id)!;
    expect(trace.evidence).toEqual([2]);
    expect(trace.before.map((b) => b.value)).toEqual(["Toronto"]);
    expect(trace.revisions.map((r) => r.action)).toEqual(["supersede"]);
    expect(facts.trace(history[0]!.id)!.revisions.map((r) => r.action)).toEqual(["add"]);
  });

  it("treats a restatement as the same claim: touched, more evidence, no new row", () => {
    facts.upsert("u1", { key: "tz", value: "UTC", kind: "fact", evidence: [1] });
    clock = 1500;
    const again = facts.upsert("u1", { key: "tz", value: "UTC", kind: "fact", evidence: [3] });
    expect(again.updatedAt).toBe(1500);
    expect(facts.history("u1", "tz")).toHaveLength(1);
    expect(facts.trace(again.id)!.evidence).toEqual([1, 3]);
  });

  it("keeps a project's claim beside the global one, and reads by scope", () => {
    facts.upsert("u1", { key: "deploy_target", value: "staging", kind: "fact", scope: "project:site" });
    facts.upsert("u1", { key: "deploy_target", value: "nowhere yet", kind: "fact" });
    expect(facts.get("u1", "deploy_target")?.value).toBe("nowhere yet");
    expect(facts.get("u1", "deploy_target", "project:site")?.value).toBe("staging");
    expect(facts.search("u1", "deploy target", 10, { scopes: ["global", "project:site"] }).map((f) => f.scope).sort()).toEqual(["global", "project:site"]);
    expect(facts.search("u1", "deploy target", 10, { scopes: ["global", "project:other"] }).map((f) => f.scope)).toEqual(["global"]);
    expect(facts.pinned("u1", ["project:site"])).toEqual([]);
  });

  it("holds a weak match back when a floor is set", () => {
    facts.upsert("u1", { key: "coffee_order", value: "flat white with oat milk", kind: "preference" });
    // "milk" alone hits the value once: score 1.
    expect(facts.search("u1", "milk", 10)).toHaveLength(1);
    expect(facts.search("u1", "milk", 10, { minScore: 2 })).toHaveLength(0);
    expect(facts.search("u1", "coffee order", 10, { minScore: 2 })).toHaveLength(1);
  });

  it("counts use, for decay later", () => {
    const f = facts.upsert("u1", { key: "k", value: "v", kind: "fact" });
    clock = 3000;
    facts.markUsed([f.id]);
    expect(facts.get("u1", "k")).toMatchObject({ useCount: 1, lastUsedAt: 3000 });
  });

  it("archives without forgetting, and merges two claims into one", () => {
    facts.upsert("u1", { key: "trip", value: "maybe Lisbon in May", kind: "fact", evidence: [1] });
    facts.upsert("u1", { key: "city", value: "Montreal", kind: "fact", evidence: [2] });
    facts.upsert("u1", { key: "home_city", value: "Montreal, Plateau", kind: "fact", evidence: [3] });
    clock = 5000;
    expect(facts.archive("u1", "trip", "global", "dream", "a plan, not a fact")).toMatchObject({ supersededAt: 5000 });
    expect(facts.get("u1", "trip")).toBeUndefined();
    expect(facts.history("u1", "trip")).toHaveLength(1);
    expect(facts.trace(facts.history("u1", "trip")[0]!.id)!.revisions.map((r) => r.action)).toEqual(["add", "archive"]);
    const kept = facts.merge("u1", { key: "city", scope: "global" }, { key: "home_city", scope: "global" }, "dream")!;
    expect(kept.key).toBe("city");
    expect(facts.get("u1", "home_city")).toBeUndefined();
    expect(facts.trace(kept.id)!.evidence).toEqual([2, 3]);
    expect(facts.trace(kept.id)!.revisions.map((r) => r.action)).toEqual(["add", "merge"]);
    expect(facts.merge("u1", { key: "city", scope: "global" }, { key: "city", scope: "global" }, "dream")).toBeUndefined();
  });

  it("names the pairs worth a look, and what has gone stale", () => {
    facts.upsert("u1", { key: "city", value: "Montreal", kind: "fact" });
    facts.upsert("u1", { key: "city", value: "Lisbon", kind: "fact", scope: "project:trip" });
    facts.upsert("u1", { key: "coffee_order", value: "flat white", kind: "preference" });
    facts.upsert("u1", { key: "coffee_shop", value: "Dispatch", kind: "fact" });
    facts.upsert("u1", { key: "owner_name", value: "Ada", kind: "fact" });
    const pairs = facts.pairs("u1").map((p) => [p.why, p.a.key, p.b.key]);
    expect(pairs).toContainEqual(["same_key", "city", "city"]);
    expect(pairs).toContainEqual(["shared_word", "coffee_order", "coffee_shop"]);
    expect(pairs.some((p) => p[1] === "owner_name" || p[2] === "owner_name")).toBe(false);
    clock = 1000 + 100 * 86_400_000;
    facts.upsert("u1", { key: "fresh", value: "new", kind: "fact" });
    facts.setPinned("u1", "owner_name", true);
    const stale = facts.stale("u1", 60 * 86_400_000).map((f) => `${f.scope}/${f.key}`).sort();
    expect(stale).toEqual(["global/city", "global/coffee_order", "global/coffee_shop", "project:trip/city"]);
  });

  it("brings an older workspace's facts in as claims, once", () => {
    ws.db.exec(`CREATE TABLE memory_facts (id INTEGER PRIMARY KEY, user_id TEXT, key TEXT, value TEXT, kind TEXT, source TEXT, tags TEXT, pinned INTEGER, created_at INTEGER, updated_at INTEGER)`);
    ws.db.prepare(`INSERT INTO memory_facts VALUES (1, 'u9', 'name', 'Ada', 'fact', 'chat', '["me"]', 1, 10, 20)`).run();
    ws.db.exec(`DELETE FROM memory_claims`);
    const fresh = new FactsStore(ws.db, () => clock);
    expect(fresh.get("u9", "name")).toMatchObject({ value: "Ada", scope: "global", tags: ["me"], pinned: true, createdAt: 10 });
    expect(new FactsStore(ws.db, () => clock).all("u9")).toHaveLength(1);
  });
});

describe("FactsStore.search keyword recall", () => {
  let root: string;
  let ws: Workspace;
  let facts: FactsStore;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-facts-kw-"));
    ws = Workspace.open(root);
    facts = new FactsStore(ws.db);
    facts.upsert("u1", { key: "timezone", value: "America/New_York", kind: "fact" });
    facts.upsert("u1", { key: "employer", value: "Acme Robotics", kind: "fact" });
    facts.upsert("u1", { key: "coffee_order", value: "oat flat white", kind: "preference" });
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("matches a fact from a full sentence, not just an exact substring", () => {
    // The regression: the whole message used to be one LIKE pattern, so this
    // matched nothing and the structured tier was always empty.
    const hits = facts.search("u1", "wait what timezone am I in again?");
    expect(hits.map((f) => f.key)).toContain("timezone");
  });

  it("ranks a key hit above a value-only hit", () => {
    facts.upsert("u1", { key: "commute", value: "timezone aware scheduling", kind: "fact" });
    const hits = facts.search("u1", "tell me about my timezone");
    expect(hits[0]?.key).toBe("timezone");
  });

  it("ignores stopword-only queries rather than matching everything", () => {
    const hits = facts.search("u1", "what did you say that was");
    expect(hits.length).toBeLessThanOrEqual(3);
  });

  it("returns nothing when no token matches", () => {
    expect(facts.search("u1", "quantum chromodynamics")).toEqual([]);
  });

  it("finds a singular entry from a plural word", () => {
    facts.upsert("u1", {
      key: "standing_meeting",
      value: "Tuesdays at 10",
      kind: "fact",
    });
    // Asking about "meetings" when the entry says "meeting" is the ordinary
    // way to ask, and used to match nothing at all.
    expect(facts.search("u1", "what are my meetings")[0]?.key).toBe(
      "standing_meeting",
    );
    expect(facts.search("u1", "recurring expenses")).toEqual([]);
  });

  it("does not cut a short word down to a fragment", () => {
    facts.upsert("u1", { key: "gas_provider", value: "Con Edison", kind: "fact" });
    // "gas" must not stem to "ga", which would match almost anything.
    expect(stem("gas")).toBe("gas");
    expect(stem("class")).toBe("class");
    expect(stem("expenses")).toBe("expense");
    expect(stem("categories")).toBe("category");
  });

  it("scopes results to the requesting user", () => {
    facts.upsert("u2", { key: "timezone", value: "Europe/Berlin", kind: "fact" });
    const hits = facts.search("u1", "timezone");
    expect(hits).toHaveLength(1);
    expect(hits[0]?.value).toBe("America/New_York");
  });
});

describe("FactsStore recall ranking", () => {
  let root: string;
  let ws: Workspace;
  let facts: FactsStore;
  let clock: number;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-facts-rank-"));
    ws = Workspace.open(root);
    clock = 1000;
    facts = new FactsStore(ws.db, () => clock);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("matches nothing on scaffolding words, and lists by recency only for a blank query", () => {
    facts.upsert("u1", { key: "gym_schedule", value: "Lifts Monday at 7.", kind: "fact" });
    expect(facts.search("u1", "can you do that again", 10)).toEqual([]);
    expect(facts.search("u1", "", 10).map((f) => f.key)).toEqual(["gym_schedule"]);
  });

  it("lets a value word most claims share fall below the floor, and a rare one clear it", () => {
    for (const n of ["one", "two", "three", "four", "five"]) {
      facts.upsert("u1", { key: `note_${n}`, value: `A note about the ${n} scheduled job and its enabled run.`, kind: "fact", trust: "agent" });
    }
    facts.upsert("u1", { key: "employer", value: "Works at Northwind.", kind: "fact" });
    expect(facts.search("u1", "is the job enabled", 10, { minScore: 2 })).toEqual([]);
    expect(facts.search("u1", "who is my employer", 10, { minScore: 2 }).map((f) => f.key)).toEqual(["employer"]);
  });

  it("matches a value's word by its start, not a fragment inside another word", () => {
    facts.upsert("u1", { key: "note", value: "Truncate the export to a page.", kind: "fact" });
    expect(facts.search("u1", "run it")).toEqual([]);
    expect(facts.search("u1", "truncate")).toHaveLength(1);
  });

  it("finds a key from a possessive or an -oes plural", () => {
    facts.upsert("u1", { key: "sister", value: "Nadia, a nurse.", kind: "fact" });
    facts.upsert("u1", { key: "tomato_varieties", value: "Sungold and San Marzano.", kind: "fact" });
    expect(facts.search("u1", "what's my sister's name", 10, { minScore: 2 }).map((f) => f.key)).toEqual(["sister"]);
    expect(facts.search("u1", "move the tomatoes outside", 10, { minScore: 2 }).map((f) => f.key)).toEqual(["tomato_varieties"]);
  });

  it("puts the fresher of two equal matches first", () => {
    facts.upsert("u1", { key: "address_old", value: "Lived on Elm Street.", kind: "fact" });
    clock = 1000 + 300 * 86_400_000;
    facts.upsert("u1", { key: "address_now", value: "Lives on Oak Street.", kind: "fact" });
    expect(facts.search("u1", "street address")[0]?.key).toBe("address_now");
  });

  it("keeps half the standing room for the owner's preferences, however many pins", () => {
    for (let i = 0; i < 10; i++) facts.upsert("u1", { key: `pin_${i}`, value: `Pinned note ${i}.`, kind: "fact", trust: "agent", pinned: true });
    facts.upsert("u1", { key: "diet", value: "Vegetarian.", kind: "preference", trust: "owner" });
    facts.upsert("u1", { key: "units", value: "Metric.", kind: "preference", trust: "owner" });
    const standing = facts.standing("u1", ["global"], 8);
    expect(standing).toHaveLength(8);
    expect(standing.map((f) => f.key)).toEqual(expect.arrayContaining(["diet", "units"]));
  });

  it("reads pins only in the scopes in play, the owner's first, one per key", () => {
    facts.upsert("u1", { key: "frost", value: "Frost in May.", kind: "fact", scope: "project:garden", pinned: true, trust: "agent" });
    facts.upsert("u1", { key: "form", value: "Form due Friday.", kind: "fact", pinned: true, trust: "agent" });
    facts.upsert("u1", { key: "form", value: "Form due Friday, signed.", kind: "fact", scope: "project:garden", pinned: true, trust: "agent" });
    facts.upsert("u1", { key: "allergy", value: "Peanuts.", kind: "fact", pinned: true, trust: "owner" });
    expect(facts.standing("u1", ["global"]).map((f) => `${f.scope}/${f.key}`)).toEqual(["global/allergy", "global/form"]);
    expect(facts.standing("u1", ["global", "project:garden"]).map((f) => `${f.scope}/${f.key}`)).toEqual(["global/allergy", "project:garden/form", "project:garden/frost"]);
    // The chat's own project's pins before the global ones an agent left, however new those are.
    clock = 5000;
    facts.upsert("u1", { key: "flight", value: "Flight on the 23rd.", kind: "fact", pinned: true, trust: "agent" });
    expect(facts.standing("u1", ["global", "project:garden"]).map((f) => f.key)).toEqual(["allergy", "form", "frost", "flight"]);
  });
});

describe("FactsStore changes", () => {
  it("reads back supersessions, merges and archives, newest first, with what they were", () => {
    const root = mkdtempSync(join(tmpdir(), "kos-facts-changes-"));
    const ws = Workspace.open(root);
    try {
      const facts = new FactsStore(ws.db);
      facts.upsert("u1", { key: "city", value: "Toronto", kind: "fact" });
      facts.upsert("u1", { key: "city", value: "Lisbon", kind: "fact" }, "cron:10");
      facts.upsert("u1", { key: "home_city", value: "Lisbon, Alfama", kind: "fact" });
      facts.merge("u1", { key: "city", scope: "global" }, { key: "home_city", scope: "global" }, "cron:10");
      facts.archive("u1", "city", "global", "owner", "moved again");
      facts.upsert("u2", { key: "city", value: "Oslo", kind: "fact" });
      facts.upsert("u2", { key: "city", value: "Bergen", kind: "fact" });
      expect(facts.changes("u1").map((c) => [c.action, c.key, c.was ?? c.reason])).toEqual([
        ["archive", "city", "moved again"],
        ["merge", "city", "global/home_city: Lisbon, Alfama"],
        ["supersede", "city", "Toronto"],
      ]);
      expect(facts.changes("u1", 1)).toHaveLength(1);
    } finally {
      ws.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("FactsStore owner's word over another's", () => {
  it("never lets an unpinned or lower-trust claim under the same key shadow the owner's pin or preference", () => {
    const root = mkdtempSync(join(tmpdir(), "kos-facts-shadow-"));
    const ws = Workspace.open(root);
    try {
      const facts = new FactsStore(ws.db);
      facts.upsert("u1", { key: "diet", value: "Vegetarian.", kind: "fact", pinned: true, trust: "owner" });
      facts.upsert("u1", { key: "diet", value: "Tried a meat dish once.", kind: "fact", scope: "project:food", trust: "agent" });
      facts.upsert("u1", { key: "units", value: "Metric.", kind: "preference", trust: "owner" });
      facts.upsert("u1", { key: "units", value: "Cups are fine here.", kind: "preference", scope: "agent:baker", trust: "agent", pinned: true });
      const standing = facts.standing("u1", ["global", "project:food", "agent:baker"]);
      expect(standing.map((f) => `${f.scope}/${f.key}`)).toEqual(["global/diet", "global/units"]);
    } finally {
      ws.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("stands every owner pin, past the room other pins share", () => {
    const root = mkdtempSync(join(tmpdir(), "kos-facts-ownerpins-"));
    const ws = Workspace.open(root);
    try {
      const facts = new FactsStore(ws.db);
      for (let i = 0; i < 6; i++) facts.upsert("u1", { key: `own_${i}`, value: `Owner pin ${i}.`, kind: "fact", pinned: true, trust: "owner" });
      for (let i = 0; i < 4; i++) facts.upsert("u1", { key: `agent_${i}`, value: `Agent pin ${i}.`, kind: "fact", pinned: true, trust: "agent" });
      facts.upsert("u1", { key: "diet", value: "Vegetarian.", kind: "preference", trust: "owner" });
      const keys = facts.standing("u1", ["global"], 8).map((f) => f.key);
      expect(keys.filter((k) => k.startsWith("own_"))).toHaveLength(6);
      expect(keys).toContain("diet");
      expect(keys.filter((k) => k.startsWith("agent_"))).toHaveLength(1);
    } finally {
      ws.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("finds every key a word is in, however many hold it", () => {
    const root = mkdtempSync(join(tmpdir(), "kos-facts-keyfloor-"));
    const ws = Workspace.open(root);
    try {
      const facts = new FactsStore(ws.db);
      facts.upsert("u1", { key: "sister", value: "Nadia, a nurse.", kind: "fact" });
      facts.upsert("u1", { key: "sister_birthday", value: "4 June.", kind: "fact" });
      facts.upsert("u1", { key: "employer", value: "Northwind.", kind: "fact" });
      expect(facts.search("u1", "tell me about my sister", 10, { minScore: 2 }).map((f) => f.key).sort()).toEqual(["sister", "sister_birthday"]);
    } finally {
      ws.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
