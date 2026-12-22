import { describe, expect, it, vi } from "vitest";

import { changedParts, changeWords, draftOf, heldWords, modeOf, modeWords, offDefault, rebase, resetParts, saveConfig, widens, type ConfigDraft, type ConfigWrites } from "./chatdraft.js";

const NOW = Date.parse("2026-12-16T12:00:00Z");
const HOUR = 3_600_000;

const chat = { title: "Flour order", brief: "Say the delivery date.", toolAllow: ["files", "http"], modelPick: { model: "atlas-large" }, mode: undefined };
const base = draftOf(chat, NOW);
const say = { tools: (allow: string[] | null) => (allow === null ? "Everything" : `${allow.length} families`), model: (pick: ConfigDraft["model"]) => pick.model ?? "Default" };

function writes(over: Partial<ConfigWrites> = {}): ConfigWrites & { calls: string[] } {
  const calls: string[] = [];
  const note = (name: string) => vi.fn(async (_id: string, sent: unknown) => void calls.push(`${name} ${JSON.stringify(sent)}`));
  return { calls, rename: note("rename"), configure: note("configure"), setModel: note("model"), setMode: note("mode"), ...over };
}

describe("a chat's draft", () => {
  it("is the chat as it stands: no brief is an empty one, Auto past its time is Ask", () => {
    expect(draftOf({ title: "A", brief: null, toolAllow: null }, NOW)).toEqual({ title: "A", brief: "", tools: null, model: {}, mode: { mode: "ask" } });
    expect(draftOf({ ...chat, mode: { mode: "auto", until: NOW - 1 } }, NOW).mode).toEqual({ mode: "ask" });
    expect(draftOf({ ...chat, mode: { mode: "auto", until: NOW + HOUR, sessions: true } }, NOW).mode).toEqual({ mode: "auto", span: "kept", until: NOW + HOUR, sessions: true });
    expect(draftOf({ ...chat, mode: { mode: "auto", until: "task" } }, NOW).mode).toEqual({ mode: "auto", span: "task", sessions: false });
  });

  it("sets Auto's end from when it is saved, and keeps the end it already has", () => {
    expect(modeOf({ mode: "ask" }, NOW)).toEqual({ mode: "ask" });
    expect(modeOf({ mode: "auto", span: "off", sessions: false }, NOW)).toEqual({ mode: "auto" });
    expect(modeOf({ mode: "auto", span: "1h", sessions: true }, NOW)).toEqual({ mode: "auto", until: NOW + HOUR, sessions: true });
    expect(modeOf({ mode: "auto", span: "kept", until: NOW + 5, sessions: false }, NOW)).toEqual({ mode: "auto", until: NOW + 5 });
    expect(modeWords({ mode: "auto", span: "8h", sessions: false }, NOW)).toBe("Auto · 8 hours");
    // Every span is said, the open-ended one too: the line a save shows never reads as bare "Auto".
    expect(modeWords({ mode: "auto", span: "off", sessions: false }, NOW)).toBe("Auto · until off");
    expect(modeWords({ mode: "auto", span: "task", sessions: false }, NOW)).toBe("Auto · this task");
    expect(changeWords(base, { ...base, mode: { mode: "auto", span: "off", sessions: false } }, say, NOW)).toBe("Mode: Auto · until off");
    expect(modeWords({ mode: "auto", span: "kept", until: NOW + 45 * 60_000, sessions: false }, NOW)).toBe("Auto · 45m");
  });

  it("counts a change by what it means: spaces round a name, a scope's order and a brief's ends are none", () => {
    expect(changedParts(base, { ...base, title: " Flour order ", brief: "Say the delivery date.\n", tools: ["http", "files"] })).toEqual([]);
    expect(changedParts(base, { ...base, title: "Flour", tools: [], mode: { mode: "auto", span: "off", sessions: false } })).toEqual(["title", "mode", "tools"]);
    expect(changedParts(base, { ...base, tools: null, model: { model: "atlas-large", effort: "high" } })).toEqual(["model", "tools"]);
  });

  it("says what is set away from the defaults, and puts one part or all of them back, the name kept", () => {
    expect(offDefault(base)).toEqual(["model", "brief", "tools"]);
    expect(offDefault(resetParts(base, "tools"))).toEqual(["model", "brief"]);
    expect(resetParts(base)).toEqual({ title: "Flour order", brief: "", tools: null, model: {}, mode: { mode: "ask" } });
    expect(offDefault(resetParts(base))).toEqual([]);
  });

  it("asks to be allowed only when the chat may do more: a family added, the full toolkit, Auto", () => {
    expect(widens(base, { ...base, tools: ["files"] })).toBe(false);
    expect(widens(base, { ...base, tools: [] })).toBe(false);
    expect(widens(base, { ...base, tools: ["files", "http", "shell"] })).toBe(true);
    expect(widens(base, { ...base, tools: null })).toBe(true);
    expect(widens({ ...base, tools: null }, { ...base, tools: ["files"] })).toBe(false);
    expect(widens(base, { ...base, brief: "Anything", title: "Other", model: {} })).toBe(false);
    expect(widens(base, { ...base, mode: { mode: "auto", span: "task", sessions: false } })).toBe(true);
    const auto: ConfigDraft = { ...base, mode: { mode: "auto", span: "off", sessions: false } };
    expect(widens(auto, { ...auto, mode: { mode: "ask" } })).toBe(false);
    expect(widens(auto, { ...auto, mode: { mode: "auto", span: "off", sessions: true } })).toBe(true);
    expect(widens(auto, auto)).toBe(false);
  });

  it("says what a save would change in one line, in the sheet's order", () => {
    expect(changeWords(base, base, say, NOW)).toBe("");
    expect(changeWords(base, { title: "Flour", brief: "", tools: null, model: {}, mode: { mode: "auto", span: "1h", sessions: false } }, say, NOW)).toBe("Name: Flour; Model: Default; Mode: Auto · 1 hour; Brief removed; Tools: Everything");
    expect(changeWords({ ...base, brief: "" }, { ...base, brief: "New" }, say, NOW)).toBe("Brief added");
    expect(changeWords(base, { ...base, brief: "Other" }, say, NOW)).toBe("Brief changed");
  });

  it("follows the chat where the owner changed nothing, and keeps what they changed", () => {
    const draft = { ...base, brief: "Mine" };
    const fresh = { ...base, title: "Renamed elsewhere", brief: "Theirs", mode: { mode: "auto", span: "off", sessions: false } as const };
    expect(rebase(base, draft, fresh)).toEqual({ ...fresh, brief: "Mine" });
    expect(rebase(base, base, fresh)).toEqual(fresh);
  });

  it("holds a save while there is no name", () => {
    expect(heldWords({ ...base, title: "  " })).toBe("Give it a name first.");
    expect(heldWords(base)).toBeUndefined();
  });
});

describe("saving a chat's draft", () => {
  it("writes only what changed, what widens last, the brief and the scope each on its own", async () => {
    const w = writes();
    const draft: ConfigDraft = { title: " Flour ", brief: "  ", tools: null, model: {}, mode: { mode: "auto", span: "1h", sessions: false } };
    const out = await saveConfig(w, "c:1", base, draft, NOW);
    expect(w.calls).toEqual(['rename "Flour"', 'configure {"brief":null}', "model {}", 'configure {"toolAllow":null}', `mode {"mode":"auto","until":${NOW + HOUR}}`]);
    expect(out).toEqual({ kept: draft });
  });

  it("writes nothing for a draft that is the chat", async () => {
    const w = writes();
    expect(await saveConfig(w, "c:1", base, base, NOW)).toEqual({ kept: base });
    expect(w.calls).toEqual([]);
  });

  it("stops at a write that fails: what went before is kept and said, what comes after is not sent", async () => {
    const refused = new Error("no such model");
    const w = writes({ setModel: vi.fn(async () => Promise.reject(refused)) });
    const draft: ConfigDraft = { ...base, title: "Flour", model: { model: "gone" }, tools: null, mode: { mode: "auto", span: "off", sessions: false } };
    const out = await saveConfig(w, "c:1", base, draft, NOW);
    expect(w.calls).toEqual(['rename "Flour"']);
    expect(out.failed).toEqual({ part: "model", error: refused });
    expect(out.kept).toEqual({ ...base, title: "Flour" });
    // The rest is still a change to save again; nothing was widened.
    expect(changedParts(out.kept, draft)).toEqual(["model", "mode", "tools"]);
  });
});
