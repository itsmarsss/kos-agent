import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Workspace } from "../store/workspace.js";
import { isKernelTable, TRUST_TABLES } from "../tools/fence.js";
import { BrowseGrants } from "./browsegrants.js";

describe("browsing grants, kept", () => {
  let root: string;
  let ws: Workspace;
  let now: number;
  let grants: BrowseGrants;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-grants-"));
    ws = Workspace.open(root);
    now = 1_000_000;
    grants = new BrowseGrants(ws.db, () => now);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  const give = (conversationId = "c1", minutes = 20) => grants.create({ conversationId, sites: ["indigo.ca", "bookcity.ca"], purpose: "Compare prices", minutes });

  it("is the chat's own: another chat has none", () => {
    give("c1");
    expect(grants.live("c1")?.sites).toEqual(["indigo.ca", "bookcity.ca"]);
    expect(grants.live("c2")).toBeUndefined();
  });

  it("lives for its minutes and no longer", () => {
    give("c1", 20);
    now += 20 * 60_000 - 1;
    expect(grants.live("c1")).toBeDefined();
    now += 1;
    expect(grants.live("c1")).toBeUndefined();
  });

  it("ends early when the owner ends it, saying who did, and a new grant replaces the last", () => {
    const first = give("c1");
    const second = give("c1");
    expect(grants.get(first.id)).toMatchObject({ endedBy: "replaced" });
    expect(grants.live("c1")?.id).toBe(second.id);
    expect(grants.end("c1", "owner")).toMatchObject({ id: second.id, endedBy: "owner" });
    expect(grants.live("c1")).toBeUndefined();
    expect(grants.end("c1", "owner")).toBeUndefined();
  });

  it("adds a site only while the grant lives", () => {
    const grant = give("c1", 5);
    grants.addSites(grant.id, ["bmvbookshop.com", "indigo.ca"]);
    expect(grants.live("c1")?.sites).toEqual(["indigo.ca", "bookcity.ca", "bmvbookshop.com"]);
    now += 5 * 60_000;
    grants.addSites(grant.id, ["attacker.example"]);
    expect(grants.get(grant.id)?.sites).not.toContain("attacker.example");
  });

  it("keeps the owner's words, and private words only as hashes", () => {
    const grant = give("c1");
    grants.addWords(grant.id, "find zhuang zi");
    expect(grants.words(grant.id)).toContain("find zhuang zi");
    grants.addPrivate(grant.id, ["northwind", "95k"]);
    expect(grants.isPrivate(grant.id, "northwind")).toBe(true);
    expect(grants.isPrivate(grant.id, "zhuangzi")).toBe(false);
    const row = ws.db.prepare("SELECT private FROM browse_grants WHERE id = ?").get(grant.id) as { private: string };
    expect(row.private).not.toContain("northwind");
    // Read again from the row, as a restart would.
    expect(new BrowseGrants(ws.db, () => now).isPrivate(grant.id, "95k")).toBe(true);
  });

  it("is KOS's own trust table, out of sql's reach", () => {
    give("c1");
    expect(isKernelTable("browse_grants")).toBe(true);
    expect(TRUST_TABLES.has("browse_grants")).toBe(true);
  });
});
