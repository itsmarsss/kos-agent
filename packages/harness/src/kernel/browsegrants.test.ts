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

  const give = (conversationId = "c1", minutes = 20) => grants.create({ conversationId, sites: ["indigo.ca", "bookcity.ca"], searches: ["Zhuangzi The Complete Writings"], purpose: "Compare prices", minutes });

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

  it("keeps the searches the owner approved, and counts covered steps against the cap of 60", () => {
    const grant = give("c1");
    expect(grants.live("c1")?.searches).toEqual(["Zhuangzi The Complete Writings"]);
    expect(grants.take(grant.id, 58)).toBe(true);
    expect(grants.take(grant.id, 3)).toBe(false);
    expect(grants.take(grant.id, 2)).toBe(true);
    expect(grants.take(grant.id, 1)).toBe(false);
  });

  it("spends the cap on steps that ran without needing the grant, past it if they must", () => {
    const grant = give("c1");
    grants.spend(grant.id, 70);
    expect(grants.take(grant.id, 1)).toBe(false);
  });

  it("is KOS's own trust table, out of sql's reach", () => {
    give("c1");
    expect(isKernelTable("browse_grants")).toBe(true);
    expect(TRUST_TABLES.has("browse_grants")).toBe(true);
    // What an outside app may do, and the ledger of its jobs, asks and spend.
    for (const table of ["memory_callers", "account_text", "account_text_lent", "caller_answers", "caller_origins", "caller_requests", "caller_turns"]) expect(isKernelTable(table) && TRUST_TABLES.has(table)).toBe(true);
  });
});
