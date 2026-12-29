import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import type { ModelMessage } from "../models/types.js";
import { Workspace } from "../store/workspace.js";
import { historySize, PICTURE_CHARS, picturesIn, SessionStore } from "./session.js";

/** One full exchange: owner turn, a tool round-trip, then the final reply. */
function toolExchange(userText: string, toolName: string): ModelMessage[] {
  return [
    { role: "user", content: [{ type: "text", text: userText }] },
    {
      role: "assistant",
      content: [
        { type: "tool_use", id: `tu-${toolName}`, name: toolName, input: {} },
      ],
    },
    {
      role: "user",
      content: [
        {
          type: "tool_result",
          toolUseId: `tu-${toolName}`,
          content: `{"slug":"budget-2026"}`,
        },
      ],
    },
    { role: "assistant", content: [{ type: "text", text: "done" }] },
  ];
}

describe("SessionStore", () => {
  let root: string;
  let ws: Workspace;
  let sessions: SessionStore;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-session-"));
    ws = Workspace.open(root);
    sessions = new SessionStore(ws.db);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("starts empty and records a plain turn", () => {
    expect(sessions.get("cli:owner")).toEqual([]);
    sessions.record("cli:owner", [
      { role: "user", content: [{ type: "text", text: "hello" }] },
      { role: "assistant", content: [{ type: "text", text: "hi" }] },
    ]);
    const hist = sessions.get("cli:owner");
    expect(hist).toHaveLength(2);
    expect(hist[0]?.role).toBe("user");
    expect(hist[1]?.role).toBe("assistant");
  });

  it("retains tool calls and their results across turns", () => {
    sessions.record("s", toolExchange("make me a budget", "systems.project_create"));
    const hist = sessions.get("s");
    expect(hist).toHaveLength(4);
    expect(hist[1]?.content[0]?.type).toBe("tool_use");
    expect(hist[2]?.content[0]?.type).toBe("tool_result");
    // The slug the agent just created is still visible on the next turn.
    expect(JSON.stringify(hist)).toContain("budget-2026");
  });

  it("truncates whole exchanges, never orphaning a tool_result", () => {
    const store = new SessionStore(ws.db, { maxChars: 700 });
    let history: ModelMessage[] = [];
    for (let i = 0; i < 6; i++) {
      history = [...history, ...toolExchange(`turn ${i}`, `tool.${i}`)];
      history = store.record("s2", history);
    }
    const hist = store.get("s2");
    expect(hist.length).toBeGreaterThan(0);
    // History must begin with a real owner turn, not a dangling tool_result.
    expect(hist[0]?.role).toBe("user");
    expect(hist[0]?.content[0]?.type).toBe("text");
    // Every tool_result must have its tool_use earlier in the history.
    const useIds = new Set(
      hist.flatMap((m) =>
        m.content.filter((b) => b.type === "tool_use").map((b) => b.id),
      ),
    );
    for (const m of hist) {
      for (const b of m.content) {
        if (b.type === "tool_result") expect(useIds.has(b.toolUseId)).toBe(true);
      }
    }
  });

  it("keeps the latest exchange even when it alone exceeds the budget", () => {
    const store = new SessionStore(ws.db, { maxChars: 10 });
    store.record("s3", toolExchange("big one", "systems.migrate"));
    expect(store.get("s3").length).toBe(4);
  });

  it("appends a running turn's steps capped and untrimmed, and trims once when the turn records", () => {
    let trims = 0;
    const store = new SessionStore(ws.db, { maxChars: 700, maxToolResultChars: 20, onTrimmed: () => void trims++ });
    for (let i = 0; i < 3; i++) store.record("s5", toolExchange(`old ${i} ${"x".repeat(300)}`, "files.read"));
    trims = 0;
    const before = store.get("s5").length;
    const step = toolExchange("now", "files.read").slice(1, 3);
    store.append("s5", [{ role: "user", content: [{ type: "text", text: "y".repeat(600) }] }, ...step, ...step]);
    expect(trims).toBe(0);
    expect(store.get("s5").length).toBe(before + 5);
    const result = store.get("s5").at(-1)?.content[0] as { content: string };
    expect(result.content.length).toBeLessThan(200);
    store.record("s5", store.get("s5"));
    expect(trims).toBe(1);
  });

  it("caps oversized tool results instead of dropping the block", () => {
    const store = new SessionStore(ws.db, { maxToolResultChars: 20 });
    store.record("s4", [
      { role: "user", content: [{ type: "text", text: "query it" }] },
      {
        role: "assistant",
        content: [{ type: "tool_use", id: "t1", name: "sql", input: {} }],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", toolUseId: "t1", content: "x".repeat(5000) },
        ],
      },
    ]);
    const hist = store.get("s4");
    const result = hist[2]?.content[0];
    expect(result?.type).toBe("tool_result");
    expect((result as { content: string }).content).toContain("[truncated");
    expect((result as { content: string }).content.length).toBeLessThan(200);
  });

  it("keeps the owner's words heard with a capped result whole", () => {
    const store = new SessionStore(ws.db, { maxToolResultChars: 20 });
    const heard = { mark: "ab12cd34", words: [{ text: "skip the ebooks", via: "discord" }] };
    store.record("s5", [
      { role: "user", content: [{ type: "text", text: "find it" }] },
      { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "browser.look", input: {} }] },
      { role: "user", content: [{ type: "tool_result", toolUseId: "t1", content: "x".repeat(30_000), heard }] },
    ]);
    const result = store.get("s5")[2]?.content[0];
    expect(result).toMatchObject({ type: "tool_result", heard });
    expect((result as { content: string }).content).toContain("[truncated");
  });

  it("clears a session", () => {
    sessions.record("x", [
      { role: "user", content: [{ type: "text", text: "a" }] },
      { role: "assistant", content: [{ type: "text", text: "b" }] },
    ]);
    sessions.clear("x");
    expect(sessions.get("x")).toEqual([]);
  });

  it("sets a cleared chat aside rather than dropping it, and keeps only a few stretches", () => {
    sessions.record("s1", toolExchange("first", "sql"));
    sessions.clear("s1");
    // The model starts afresh; the owner's page keeps what was said, marked as cleared.
    expect(sessions.get("s1")).toEqual([]);
    expect(sessions.earlier("s1")).toMatchObject([{ why: "cleared", messages: [{ role: "user" }, { role: "assistant" }, { role: "user" }, { role: "assistant" }] }]);
    // Clearing an empty chat sets nothing aside.
    sessions.clear("s1");
    expect(sessions.earlier("s1")).toHaveLength(1);
    // A compaction sets the long version aside and keeps the summary as the chat.
    sessions.record("s1", toolExchange("second", "sql"));
    sessions.fold("s1", sessions.get("s1"), [{ role: "user", content: [{ type: "text", text: "summary" }] }]);
    expect(sessions.get("s1")).toHaveLength(1);
    expect(sessions.earlier("s1").map((e) => e.why)).toEqual(["cleared", "compacted"]);
    // Only so many stretches are kept: the oldest goes.
    for (let n = 0; n < 9; n += 1) {
      sessions.record("s1", toolExchange(`round ${n}`, "sql"));
      sessions.clear("s1");
    }
    const kept = sessions.earlier("s1");
    expect(kept).toHaveLength(8);
    expect(kept[0]!.why).toBe("cleared");
    expect(JSON.stringify(kept[0])).toContain("round 1");
  });
});

describe("a chat folded into a summary", () => {
  const ws = Workspace.open(mkdtempSync(join(tmpdir(), "kos-fold-")));
  const say = (text: string): ModelMessage[] => [{ role: "user", content: [{ type: "text", text }] }, { role: "assistant", content: [{ type: "text", text: `re ${text}` }] }];
  const summary: ModelMessage[] = [{ role: "user", content: [{ type: "text", text: "summary" }] }];
  const words = (all: readonly ModelMessage[]): string[] => all.map((m) => (m.content[0] as { text: string }).text);
  afterAll(() => {
    ws.close();
    rmSync(ws.root, { recursive: true, force: true });
  });

  it("keeps all said since after the summary, and what a trim let go is set aside once", () => {
    const sessions = new SessionStore(ws.db, { maxExchanges: 3 });
    sessions.record("a", [...say("1"), ...say("2"), ...say("3")]);
    const part = sessions.get("a");
    sessions.record("a", [...part, ...say("4")]);
    expect(sessions.fold("a", part, summary)).toBe(true);
    expect(words(sessions.get("a"))).toEqual(["summary", "4", "re 4"]);
    expect(sessions.earlier("a").map((e) => [e.why, ...words(e.messages)])).toEqual([["trimmed", "1", "re 1"], ["compacted", "2", "re 2", "3", "re 3"]]);
  });

  it("does nothing when the part no longer stands: cut, cleared or folded", () => {
    const sessions = new SessionStore(ws.db);
    for (const change of [(id: string) => sessions.set(id, sessions.get(id).slice(0, 2)), (id: string) => sessions.clear(id), (id: string) => void sessions.fold(id, sessions.get(id), summary)]) {
      const id = `b${sessions.earlier("b").length}-${change}`;
      sessions.record(id, [...say("1"), ...say("2")]);
      const part = sessions.get(id);
      change(id);
      sessions.append(id, say("3"));
      const before = sessions.get(id);
      expect(sessions.fold(id, part, summary)).toBe(false);
      expect(sessions.get(id)).toEqual(before);
    }
  });
});

describe("when each message was written", () => {
  let root: string;
  let ws: Workspace;
  let clock: number;
  let sessions: SessionStore;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-session-"));
    ws = Workspace.open(root);
    clock = 1_000;
    sessions = new SessionStore(ws.db, {}, () => clock);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  const said = (text: string, role: "user" | "assistant" = "user"): ModelMessage => ({ role, content: [{ type: "text", text }] });

  it("stamps each message as it is first written, and keeps that time after", () => {
    sessions.record("c", [said("hi")]);
    clock = 5_000;
    sessions.record("c", [...sessions.get("c"), said("hello", "assistant")]);
    clock = 9_000;
    sessions.append("c", [said("more")]);
    expect(sessions.get("c").map((m) => m.at)).toEqual([1_000, 5_000, 9_000]);
  });

  it("keeps a time the message already has", () => {
    sessions.record("c", [{ ...said("hi"), at: 42 }]);
    expect(sessions.get("c")[0]?.at).toBe(42);
  });

  it("never gives a message kept before times a later turn's time", () => {
    ws.db.prepare(`INSERT INTO chat_sessions (id, messages_json, updated_at) VALUES (?, ?, ?)`).run("old", JSON.stringify([said("then"), said("ok", "assistant")]), 0);
    clock = 7_000;
    sessions.record("old", [...sessions.get("old"), said("now")]);
    expect(sessions.get("old").map((m) => m.at)).toEqual([0, 0, 7_000]);
  });

  it("leaves the times out of the size a history takes from its budget", () => {
    const plain = [said("hi"), said("hello", "assistant")];
    expect(historySize(plain.map((m, i) => ({ ...m, at: 1_795_000_000_000 + i })))).toBe(historySize(plain));
    expect(historySize(plain)).toBe(JSON.stringify(plain).length);
  });

  it("counts a picture at its allowance, not its bytes, wherever it came from", () => {
    const photo = "A".repeat(216_000);
    const withPhoto: ModelMessage[] = [
      { role: "user", content: [{ type: "text", text: "what is this" }, { type: "image", mediaType: "image/jpeg", data: photo }] },
      { role: "user", content: [{ type: "tool_result", toolUseId: "t", content: "shot", images: [{ mediaType: "image/png", data: photo }] }] },
    ];
    expect(picturesIn(withPhoto)).toBe(2);
    const size = historySize(withPhoto);
    expect(size).toBeLessThan(2 * PICTURE_CHARS + 1_000);
    expect(size).toBeGreaterThan(2 * PICTURE_CHARS);
  });

  it("stamps a summary put in a compacted chat's place", () => {
    sessions.record("c", [said("hi")]);
    clock = 3_000;
    sessions.fold("c", sessions.get("c"), [said("summary")]);
    expect(sessions.get("c")[0]?.at).toBe(3_000);
    expect(sessions.earlier("c")[0]?.messages[0]?.at).toBe(1_000);
  });
});

describe("saying so when it trims", () => {
  let root: string;
  let ws: Workspace;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-trim-note-"));
    ws = Workspace.open(root);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  function conversation(turns: number): ModelMessage[] {
    const many: ModelMessage[] = [];
    for (let i = 0; i < turns; i++) {
      many.push({ role: "user", content: [{ type: "text", text: `q${i}` }] });
      many.push({ role: "assistant", content: [{ type: "text", text: `a${i}` }] });
    }
    return many;
  }

  it("reports what it dropped, so the loss is not silent", () => {
    const seen: [number, number][] = [];
    const store = new SessionStore(ws.db, {
      maxExchanges: 3,
      onTrimmed: (dropped, kept) => seen.push([dropped, kept]),
    });
    store.set("s1", conversation(10));
    expect(seen).toEqual([[7, 3]]);
  });

  it("says nothing when nothing was dropped", () => {
    const seen: number[] = [];
    const store = new SessionStore(ws.db, {
      maxExchanges: 50,
      onTrimmed: (dropped) => seen.push(dropped),
    });
    store.set("s1", conversation(3));
    expect(seen).toEqual([]);
  });

  it("says nothing, and drops nothing, when trimming is off", () => {
    const seen: number[] = [];
    const store = new SessionStore(ws.db, {
      autoTrim: false,
      maxExchanges: 1,
      onTrimmed: (dropped) => seen.push(dropped),
    });
    store.set("s1", conversation(10));
    expect(store.get("s1")).toHaveLength(20);
    expect(seen).toEqual([]);
  });
});

describe("trimming a recorded history", () => {
  /** How much stringify work a call does, which is where trim spends itself. */
  function stringifyCalls(fn: () => void): number {
    let n = 0;
    const real = JSON.stringify;
    (JSON as { stringify: unknown }).stringify = function (
      this: unknown,
      ...args: Parameters<typeof JSON.stringify>
    ) {
      n += 1;
      return real.apply(this, args);
    };
    try {
      fn();
    } finally {
      (JSON as { stringify: unknown }).stringify = real;
    }
    return n;
  }

  it("measures the history once, not twice", () => {
    /*
     * record() trimmed and then handed the result to set(), which trims what
     * it is given -- so every turn capped every tool result and sized every
     * exchange, then did identical work over its own output. The second pass
     * could only agree with the first.
     *
     * Asserted against set() rather than a fixed number: both do one trim and
     * one write for the same input, so they cost the same. Double-trimming
     * makes record() cost strictly more.
     */
    const db = new Database(":memory:");
    const store = new SessionStore(db);
    const history: ModelMessage[] = [];
    for (let i = 0; i < 50; i++) {
      history.push({ role: "user", content: [{ type: "text", text: "x".repeat(200) }] });
      history.push({
        role: "assistant",
        content: [{ type: "text", text: "y".repeat(200) }],
      });
    }

    const forSet = stringifyCalls(() => store.set("a", history));
    const forRecord = stringifyCalls(() => store.record("b", history));
    expect(forRecord).toBe(forSet);
  });

  it("still stores what it returns", () => {
    const db = new Database(":memory:");
    const store = new SessionStore(db);
    store.configure({ maxExchanges: 2 });
    const history: ModelMessage[] = [];
    for (let i = 0; i < 5; i++) {
      history.push({ role: "user", content: [{ type: "text", text: `q${i}` }] });
      history.push({ role: "assistant", content: [{ type: "text", text: `a${i}` }] });
    }

    const returned = store.record("c", history);
    // The point of trimming here is that it happened, and that what came back
    // is what a later turn will read.
    expect(returned.length).toBeLessThan(history.length);
    expect(store.get("c")).toEqual(returned);
  });
});
