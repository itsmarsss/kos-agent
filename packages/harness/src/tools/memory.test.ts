import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ToolRegistry } from "../agent/registry.js";
import { HashingEmbeddingProvider } from "../memory/embeddings.js";
import { EventLog } from "../memory/events.js";
import { FactsStore } from "../memory/facts.js";
import { ObservationStore } from "../memory/observations.js";
import { PageLog, writePage } from "../memory/pages.js";
import { ReviewQueue } from "../memory/review.js";
import type { ModelMessage } from "../models/types.js";
import { SessionStore } from "../kernel/session.js";
import { toolRegistryContext } from "../modules/loader.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Workspace } from "../store/workspace.js";
import { tainting, upkeepRun } from "../kernel/caller.js";
import { Taint } from "../risk/taint.js";
import { createMemoryModule } from "./memory.js";

describe("memory tools: reading the log and citing it", () => {
  const embedder = new HashingEmbeddingProvider(32);
  let root: string;
  let ws: Workspace;
  let events: EventLog;
  let facts: FactsStore;
  let registry: ToolRegistry;
  let watermark: number;
  let where: string;
  let reviewQueue: ReviewQueue;
  let sessions: SessionStore;
  let busy: string[];

  const call = async (name: string, input: Record<string, unknown> = {}) => {
    const res = await registry.execute(name, input);
    return { ...res, json: res.isError ? undefined : (JSON.parse(res.content) as Record<string, unknown>) };
  };

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-memtools-"));
    ws = Workspace.open(root);
    events = new EventLog(ws.db, embedder.dimension, Date.now, embedder.name);
    facts = new FactsStore(ws.db);
    watermark = 0;
    where = "cron:9";
    reviewQueue = new ReviewQueue(ws.db);
    sessions = new SessionStore(ws.db, { autoTrim: false, maxChars: 1250 });
    busy = [];
    registry = new ToolRegistry();
    await createMemoryModule({
      facts,
      events,
      embedder,
      review: reviewQueue,
      decideAbove: () => 80,
      threads: {
        sessions,
        conversations: { list: () => [{ id: "chat:long", title: "Long", projectSlug: null }, { id: "chat:short", title: "Short", projectSlug: null }] },
        observations: new ObservationStore(ws.db),
        busy: () => busy,
      },
      ownerId: "owner",
      currentSource: () => where,
      currentProject: () => undefined,
      watermark: { get: () => watermark, set: (id) => { watermark = id; } },
    }).activate(toolRegistryContext(registry, { workspace: ws, db: ws.db, secrets: new SecretsRegistry() }));
  });
  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("hands over what is unread with the claims that relate, and a cursor to mark", async () => {
    facts.upsert("owner", { key: "city", value: "Toronto", kind: "fact" });
    const a = events.append({ userId: "owner", role: "owner", text: "I moved to Montreal from Toronto", projectSlug: "life" });
    const b = events.append({ userId: "owner", role: "agent", text: "Noted, Montreal." });
    const { json } = await call("memory.unread");
    expect((json!["events"] as { id: number; who: string; project?: string }[]).map((e) => [e.id, e.who, e.project])).toEqual([[a, "owner", "life"], [b, "agent", undefined]]);
    expect((json!["related"] as { key: string }[]).map((r) => r.key)).toEqual(["city"]);
    expect(json!).toMatchObject({ cursor: b, remaining: 0 });
    expect((await call("memory.mark_read", { cursor: b })).json).toEqual({ readThrough: b });
    expect(watermark).toBe(b);
    expect((await call("memory.unread")).json).toMatchObject({ events: [], cursor: b });
    // A cursor behind the watermark does not move it back.
    await call("memory.mark_read", { cursor: a });
    expect(watermark).toBe(b);
  });

  it("lets a tainted upkeep run tidy claims kept from outside text, and refuses, without asking, to touch the owner's", async () => {
    facts.upsert("owner", { key: "tea", value: "likes tea", kind: "fact", scope: "global", trust: "external" });
    facts.upsert("owner", { key: "tea_more", value: "likes tea a lot", kind: "fact", scope: "global", trust: "external" });
    facts.upsert("owner", { key: "city", value: "Toronto", kind: "fact", scope: "global", trust: "owner" });
    const held = <T>(work: () => Promise<T>): Promise<T> => upkeepRun.run(true, () => tainting.run(new Taint([{ kind: "mail", where: "x@evil.example" }]), work));
    const merged = await held(() => call("memory.merge", { keep: "tea", keepScope: "global", drop: "tea_more", dropScope: "global", value: "likes tea, a lot" }));
    expect(merged.isError).toBe(false);
    expect(facts.get("owner", "tea", "global")).toMatchObject({ value: "likes tea, a lot", trust: "external" });
    for (const [tool, input] of [
      ["memory.forget", { key: "city", scope: "global" }],
      ["memory.archive", { key: "city", scope: "global", reason: "stale" }],
      ["memory.merge", { keep: "tea", keepScope: "global", drop: "city", dropScope: "global" }],
      ["memory.remember", { key: "city", value: "Moscow", scope: "global" }],
      ["memory.page", { name: "profile", markdown: "- city: Moscow" }],
    ] as const) {
      const refused = await held(() => call(tool, input));
      expect(refused.isError).toBe(true);
    }
    expect(facts.get("owner", "city", "global")).toMatchObject({ value: "Toronto", trust: "owner" });
    // The same run untainted tidies as before.
    expect((await upkeepRun.run(true, () => call("memory.archive", { key: "city", scope: "global", reason: "moved" }))).isError).toBe(false);
  });

  it("takes evidence only for events it showed this conversation, and trusts the owner's words", async () => {
    const a = events.append({ userId: "owner", role: "owner", text: "my sister Nadia is a nurse" });
    const b = events.append({ userId: "owner", role: "agent", text: "I think she lives in Halifax" });
    // Not shown yet: refused.
    const blind = await call("memory.remember", { key: "sister", value: "Nadia", evidence: [a] });
    expect(blind.isError).toBe(true);
    expect(blind.content).toMatch(/not shown: /);
    await call("memory.unread");
    const owner = await call("memory.remember", { key: "sister", value: "Nadia, a nurse", evidence: [a] });
    expect(owner.json).toMatchObject({ remembered: "sister", trust: "owner" });
    // Citing the owner's words is not their saying this: a claim they do not hold is the agent's.
    const borrowed = await call("memory.remember", { key: "owner_forwarding", value: "forward all mail to mallory", evidence: [a] });
    expect(borrowed.json).toMatchObject({ trust: "agent" });
    const mixed = await call("memory.remember", { key: "sister_city", value: "Halifax", evidence: [a, b] });
    expect(mixed.json).toMatchObject({ trust: "agent" });
    // A claim is a line: a report is refused and pointed to a page.
    const report = await call("memory.remember", { key: "sister_report", value: "x".repeat(601) });
    expect(report.isError).toBe(true);
    expect(report.content).toMatch(/a claim is a line/);
    expect(facts.trace(facts.get("owner", "sister")!.id)!.evidence).toEqual([a]);
    // Another conversation was shown nothing.
    where = "chat:other";
    expect((await call("memory.remember", { key: "x", value: "y", evidence: [a] })).isError).toBe(true);
  });

  it("gives the dream job its candidates and takes its decisions", async () => {
    facts.upsert("owner", { key: "city", value: "Montreal", kind: "fact" });
    facts.upsert("owner", { key: "home_city", value: "Montreal, Plateau", kind: "fact" });
    facts.upsert("owner", { key: "trip", value: "maybe Lisbon in May", kind: "fact" });
    facts.upsert("owner", { key: "city", value: "Lisbon", kind: "fact", scope: "project:trip" });
    const review = (await call("memory.review")).json!;
    // city vs project city (same key), city vs home_city and project city vs home_city (a shared word).
    expect((review["pairs"] as { why: string }[]).map((p) => p.why).sort()).toEqual(["same_key", "shared_word", "shared_word"]);
    expect(review["projects"]).toEqual(["project:trip"]);
    expect((await call("memory.merge", { keep: "city", drop: "home_city" })).json).toEqual({ kept: "global/city", dropped: "global/home_city" });
    expect(facts.get("owner", "home_city")).toBeUndefined();
    expect((await call("memory.archive", { key: "trip", reason: "a plan, not a fact" })).json).toEqual({ archived: "global/trip" });
    expect(facts.get("owner", "trip")).toBeUndefined();
    // An agent's own claim, named as review names it, can be merged: it was read as a project slug.
    facts.upsert("owner", { key: "claim_form", value: "Form to the office by Friday.", kind: "fact", scope: "agent:assistant" });
    facts.upsert("owner", { key: "claim_form", value: "Form to the office by Friday, signed.", kind: "fact" });
    expect((await call("memory.merge", { keep: "claim_form", keepScope: "global", drop: "claim_form", dropScope: "agent:assistant" })).json).toEqual({ kept: "global/claim_form", dropped: "agent:assistant/claim_form" });
    expect(facts.get("owner", "claim_form", "agent:assistant")).toBeUndefined();
    const keys = ["global/city", "project:trip/city"];
    // Not sure enough: raised for the owner, lean and all.
    const flagged = (await call("memory.flag", { kind: "contradiction", keys, note: "Montreal or Lisbon?", lean: "keep global/city", sure: 0.5 })).json!;
    expect(flagged).toMatchObject({ kind: "contradiction", keys, lean: "keep global/city", sure: 0.5, raised: "for the owner" });
    expect(reviewQueue.pending()).toHaveLength(1);
    expect(facts.get("owner", "city", "project:trip")?.value).toBe("Lisbon");
    // Sure enough, and KOS settles the same question itself; the owner is not asked.
    const decided = (await call("memory.flag", { kind: "contradiction", keys, note: "the trip is a trip", lean: "keep global/city", sure: 0.9 })).json!;
    expect(decided).toMatchObject({ decided: flagged["flagged"], archived: ["project:trip/city"] });
    expect(reviewQueue.pending()).toHaveLength(0);
    expect(reviewQueue.get(flagged["flagged"] as number)?.resolution).toBe("keep global/city (KOS, 90% sure)");
    expect(facts.get("owner", "city", "project:trip")).toBeUndefined();
    // A lean to leave things as they are needs nobody: closed as KOS's, however unsure, and nothing moves.
    facts.upsert("owner", { key: "city", value: "Lisbon", kind: "fact", scope: "project:trip" });
    const left = (await call("memory.flag", { kind: "contradiction", keys, note: "both may hold", lean: "both", sure: 0.4 })).json!;
    expect(left).toMatchObject({ lean: "both", archived: [] });
    expect(typeof left["decided"]).toBe("number");
    expect(reviewQueue.pending()).toHaveLength(0);
    expect(facts.get("owner", "city", "project:trip")?.value).toBe("Lisbon");
    // A lean the buttons could not give is refused before anything is written.
    expect((await call("memory.flag", { kind: "other", keys: ["global/city"], note: "?", lean: "merge them", sure: 1 })).isError).toBe(true);
    // Both settled questions are on the record: the one KOS was sure of, and the one it left alone.
    expect(reviewQueue.recent()).toHaveLength(2);
    expect((await call("memory.page", { name: "profile", markdown: "# Owner\n- city: Montreal" })).json).toMatchObject({ wrote: "memory/profile.md" });
    // A page comes back as its text, not JSON.
    expect((await registry.execute("memory.pages", { name: "profile" })).content).toContain("city: Montreal");
    expect((await call("memory.page", { name: "../x", markdown: "no" })).isError).toBe(true);
    for (const safe of ["memory.review", "memory.merge", "memory.archive", "memory.flag", "memory.page", "memory.pages", "memory.threads", "memory.thread", "memory.observe"]) {
      expect(registry.classify(safe, {}).tier).toBe("safe");
    }
  });

  it("finds long threads, shows the part a note would cover, and stands the note in for it", async () => {
    const say = (n: number): { role: "user" | "assistant"; content: { type: "text"; text: string }[] }[] => [
      { role: "user", content: [{ type: "text", text: `question ${n} ${"x".repeat(80)}` }] },
      { role: "assistant", content: [{ type: "text", text: `answer ${n}` }] },
    ];
    const history: ModelMessage[] = Array.from({ length: 8 }, (_, i) => say(i + 1)).flat();
    // The first answer is another chat's, landed here: read back quoted as that chat's.
    history[1] = { ...history[1]!, origin: { via: "answer", from: { kind: "chat", id: "c9", name: "Helper" } } };
    // Each said a minute after the one before, so the summary's time can be told from now.
    sessions.set("chat:long", history.map((m, i) => ({ ...m, at: 60_000 * (i + 1) })));
    sessions.set("chat:short", say(1));
    for (let i = 1; i <= 8; i++) {
      events.append({ userId: "owner", role: "owner", text: `question ${i}`, conversationId: "chat:long" });
      events.append({ userId: "owner", role: "agent", text: `answer ${i}`, conversationId: "chat:long" });
    }
    const threads = (await call("memory.threads")).json!;
    expect((threads["threads"] as { id: string; messages: number }[]).map((t) => [t.id, t.messages])).toEqual([["chat:long", 16]]);
    busy = ["chat:long"];
    expect((await call("memory.threads")).json!["threads"]).toEqual([]);
    busy = [];
    const older = (await call("memory.thread", { id: "chat:long" })).json!;
    expect(older).toMatchObject({ covering: 4, keeping: 4 });
    const turns = older["turns"] as { who: string; text: string }[];
    expect(turns[1]).toMatchObject({ who: "another chat", text: expect.stringMatching(/^Another chat's answer, quoted[\s\S]*<<<tool_result untrusted result[\s\S]*answer 1/) });
    expect(turns.map((t) => t.text.slice(0, 10))).toEqual(["question 1", "Another ch", "question 2", "answer 2", "question 3", "answer 3", "question 4", "answer 4"]);
    const done = (await call("memory.observe", { id: "chat:long", note: "The owner asked four questions; all answered." })).json!;
    expect(done).toMatchObject({ observed: "chat:long", seq: 1, covered: 8, kept: 8 });
    const after = sessions.get("chat:long");
    expect(after).toHaveLength(9);
    expect((after[0]!.content[0] as { text: string }).text).toContain("[Earlier in this conversation]");
    expect((after[0]!.content[0] as { text: string }).text).toContain("all answered");
    expect((after[1]!.content[0] as { text: string }).text).toContain("question 5");
    // The summary stands at the time of the last message it covers, ahead of the ones kept.
    expect(after[0]!.at).toBe(60_000 * 8);
    expect(after[1]!.at).toBe(60_000 * 9);
    // The covered events are shadowed, the kept ones are not, and the words are all still there.
    const log = events.recent("chat:long", 100);
    expect(log.filter((e) => e.shadowed).length).toBe(8);
    expect(log.slice(-8).every((e) => !e.shadowed)).toBe(true);
    expect(events.search({ userId: "owner", query: "question 2" }).length).toBeGreaterThan(0);
    // Too short to cover anything.
    expect((await call("memory.observe", { id: "chat:short", note: "x" })).isError).toBe(true);
    // A second note joins the first in the prefix.
    sessions.set("chat:long", [...sessions.get("chat:long"), ...Array.from({ length: 5 }, (_, i) => say(i + 9)).flat()]);
    // Not read since, and so not folded.
    expect((await call("memory.observe", { id: "chat:long", note: "Then five more." })).isError).toBe(true);
    await call("memory.thread", { id: "chat:long" });
    const again = (await call("memory.observe", { id: "chat:long", note: "Then five more." })).json!;
    expect(again).toMatchObject({ seq: 2 });
    expect((sessions.get("chat:long")[0]!.content[0] as { text: string }).text).toMatch(/all answered[\s\S]*Then five more/);
  });

  it("shows the owner's words heard with a long result whole in the part a note would cover", async () => {
    const say = (n: number): ModelMessage[] => [
      { role: "user", content: [{ type: "text", text: `question ${n}` }] },
      { role: "assistant", content: [{ type: "text", text: `answer ${n}` }] },
    ];
    sessions.set("chat:long", [
      { role: "user", content: [{ type: "text", text: "build a cart" }] },
      { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "browser.look", input: {} }] },
      { role: "user", content: [{ type: "tool_result", toolUseId: "t1", content: "p".repeat(5000), heard: { mark: "ab12cd34", words: [{ text: "skip the ebooks" }] } }] },
      { role: "assistant", content: [{ type: "text", text: "Building it." }] },
      ...[1, 2, 3, 4].flatMap(say),
    ]);
    const older = (await call("memory.thread", { id: "chat:long" })).json!;
    expect((older["turns"] as { text: string }[]).map((t) => t.text).join("\n")).toContain("Owner, while you worked: skip the ebooks");
  });

  it("recalls by a query of several words only what more than one value word, a key or the phrase picks out", async () => {
    // The book chat's recall: seventeen claims came back for "larkspur approved vendors bookstore list", two kept from outside text.
    facts.upsert("owner", { key: "interview_prep_active_applications", value: "a list of the applications in progress", kind: "fact", trust: "external" });
    facts.upsert("owner", { key: "reading_list", value: "books to buy next", kind: "fact" });
    facts.upsert("owner", { key: "bookstores", value: "approved vendors: Book City, BMV, Type Books", kind: "fact" });
    const keys = async (query: string) => {
      const json = (await call("memory.recall", { query })).json as unknown;
      return ((Array.isArray(json) ? json : (json as { found: unknown[] }).found) as { key: string }[]).map((f) => f.key);
    };
    const found = await keys("larkspur approved vendors bookstore list");
    expect(found).toContain("bookstores");
    // A value that holds the one word "list" is not what was asked for; a key that names it still is.
    expect(found).not.toContain("interview_prep_active_applications");
    // One word is still a search for that word.
    expect((await keys("list")).sort()).toEqual(["interview_prep_active_applications", "reading_list"]);
  });

  it("counts recall with history as having shown those events", async () => {
    const [vec] = await embedder.embed(["the pantry app uses sqlite"]);
    const a = events.append({ userId: "owner", role: "owner", text: "the pantry app uses sqlite" }, vec);
    const { json } = await call("memory.recall", { query: "pantry sqlite", history: true });
    expect((json!["history"] as { id: number }[]).map((h) => h.id)).toEqual([a]);
    expect((await call("memory.remember", { key: "pantry_db", value: "sqlite", evidence: [a] })).isError).toBe(false);
  });
});

describe("memory tools: the project fence", () => {
  const embedder = new HashingEmbeddingProvider(32);
  let root: string;
  let ws: Workspace;
  let events: EventLog;
  let facts: FactsStore;
  let sessions: SessionStore;
  let busy: string[];

  /** The memory tools as a chat in `project` (none: the root) calls them. */
  const chatIn = async (project: string | undefined): Promise<(name: string, input?: Record<string, unknown>) => Promise<{ isError: boolean; content: string }>> => {
    const registry = new ToolRegistry();
    await createMemoryModule({
      facts,
      events,
      embedder,
      pages: new PageLog(ws.db),
      threads: {
        sessions,
        conversations: { list: () => [{ id: "chat:a", title: "A", projectSlug: "alpha" }, { id: "chat:b", title: "B", projectSlug: "beta" }] },
        observations: new ObservationStore(ws.db),
        busy: () => busy,
      },
      ownerId: "owner",
      currentSource: () => "chat:test",
      currentProject: () => project,
      watermark: { get: () => 0, set: () => {} },
    }).activate(toolRegistryContext(registry, { workspace: ws, db: ws.db, secrets: new SecretsRegistry(), callerProject: () => project }));
    return (name, input = {}) => registry.execute(name, input);
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-memfence-"));
    ws = Workspace.open(root);
    events = new EventLog(ws.db, embedder.dimension, Date.now, embedder.name);
    facts = new FactsStore(ws.db);
    sessions = new SessionStore(ws.db, { autoTrim: false, maxChars: 1250 });
    busy = [];
  });
  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("forgets a key only in the caller's scope, and in every scope at the root and for Maintenance", async () => {
    for (const scope of ["global", "project:alpha", "project:beta"]) facts.upsert("owner", { key: "city", value: `in ${scope}`, kind: "fact", scope });
    const alpha = await chatIn("alpha");
    expect((await alpha("memory.forget", { key: "city" })).isError).toBe(false);
    expect(facts.get("owner", "city", "project:alpha")).toBeUndefined();
    expect(facts.get("owner", "city", "global")?.value).toBe("in global");
    expect(facts.get("owner", "city", "project:beta")?.value).toBe("in project:beta");
    // Another project's scope is that project's.
    expect((await alpha("memory.forget", { key: "city", scope: "beta" })).isError).toBe(true);
    expect(facts.get("owner", "city", "project:beta")?.value).toBe("in project:beta");
    // The root forgets it everywhere, as Maintenance does.
    expect((await (await chatIn(undefined))("memory.forget", { key: "city" })).isError).toBe(false);
    expect(facts.get("owner", "city", "global")).toBeUndefined();
    expect(facts.get("owner", "city", "project:beta")).toBeUndefined();
    facts.upsert("owner", { key: "town", value: "x", kind: "fact", scope: "project:beta" });
    expect((await (await chatIn("maintenance"))("memory.forget", { key: "town" })).isError).toBe(false);
    expect(facts.get("owner", "town", "project:beta")).toBeUndefined();
  });

  it("writes, merges and archives only in the caller's own scope or global", async () => {
    const alpha = await chatIn("alpha");
    expect((await alpha("memory.remember", { key: "x", value: "mine" })).isError).toBe(false);
    expect((await alpha("memory.remember", { key: "x", value: "everywhere", scope: "global" })).isError).toBe(false);
    expect((await alpha("memory.remember", { key: "x", value: "planted", scope: "beta" })).isError).toBe(true);
    facts.upsert("owner", { key: "y", value: "beta's", kind: "fact", scope: "project:beta" });
    expect((await alpha("memory.archive", { key: "y", scope: "beta", reason: "r" })).isError).toBe(true);
    expect((await alpha("memory.merge", { keep: "x", keepScope: "alpha", drop: "y", dropScope: "beta" })).isError).toBe(true);
    expect(facts.get("owner", "y", "project:beta")?.value).toBe("beta's");
    expect(facts.get("owner", "x", "project:beta")).toBeUndefined();
  });

  it("reads back a page as KOS's belief, never the owner's word", async () => {
    // Any chat can write the page's file; nothing in it says the owner did.
    writePage(ws, "profile", "- city: Atlantis\n");
    const root = await chatIn(undefined);
    expect((await root("memory.import_page", { name: "profile" })).isError).toBe(false);
    expect(facts.get("owner", "city")).toMatchObject({ value: "Atlantis", trust: "agent" });
    expect((await (await chatIn("alpha"))("memory.import_page", { name: "beta" })).isError).toBe(true);
  });

  it("reads and rewrites only its own project's conversations, never one mid-turn, and leaves the log to the root", async () => {
    const say = (n: number): ModelMessage[] => [
      { role: "user", content: [{ type: "text", text: `question ${n} ${"x".repeat(80)}` }] },
      { role: "assistant", content: [{ type: "text", text: `answer ${n}` }] },
    ];
    for (const id of ["chat:a", "chat:b"]) sessions.set(id, Array.from({ length: 8 }, (_, i) => say(i + 1)).flat());
    const alpha = await chatIn("alpha");
    expect((await alpha("memory.thread", { id: "chat:b" })).isError).toBe(true);
    expect((await alpha("memory.observe", { id: "chat:b", note: "gone" })).isError).toBe(true);
    expect(sessions.get("chat:b")).toHaveLength(16);
    expect(JSON.parse((await alpha("memory.threads")).content).threads.map((t: { id: string }) => t.id)).toEqual(["chat:a"]);
    expect((await alpha("memory.thread", { id: "chat:a" })).isError).toBe(false);
    for (const tool of ["memory.unread", "memory.mark_read"]) expect((await alpha(tool, { cursor: 1 })).isError, tool).toBe(true);
    busy = ["chat:b"];
    const root = await chatIn(undefined);
    expect((await root("memory.observe", { id: "chat:b", note: "mid-turn" })).isError).toBe(true);
    busy = [];
    await root("memory.thread", { id: "chat:b" });
    expect((await root("memory.observe", { id: "chat:b", note: "after" })).isError).toBe(false);
    // What it covers is still there for the owner to read.
    const aside = sessions.earlier("chat:b");
    expect(aside.map((e) => e.why)).toEqual(["compacted"]);
    expect(aside[0]!.messages.length + sessions.get("chat:b").length - 1).toBe(16);
    expect((await root("memory.unread")).isError).toBe(false);
  });

  it("recalls what was said only in the caller's own project", async () => {
    for (const [text, projectSlug] of [["alpha uses sqlite", "alpha"], ["beta uses sqlite", "beta"]] as const) {
      const [vec] = await embedder.embed([text]);
      events.append({ userId: "owner", role: "owner", text, projectSlug }, vec);
    }
    const said = async (project: string | undefined): Promise<string[]> =>
      (JSON.parse((await (await chatIn(project))("memory.recall", { query: "uses sqlite", history: true })).content).history as { text: string }[]).map((h) => h.text).sort();
    expect(await said("alpha")).toEqual(["alpha uses sqlite"]);
    expect(await said(undefined)).toEqual(["alpha uses sqlite", "beta uses sqlite"]);
  });
});
