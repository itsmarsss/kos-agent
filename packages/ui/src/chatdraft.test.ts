import { describe, expect, it } from "vitest";

import { changedParts, changeOf, changeWords, draftOf, elsewhereWords, heldWords, modeOf, modeWords, offDefault, rebase, resetParts, settled, widenings, widens, type ConfigDraft, type ConfigSay, type DraftMode } from "./chatdraft.js";
import { scopeAdds, scopeWords } from "./ToolPicker.js";

const NOW = Date.parse("2026-12-16T12:00:00Z");
const HOUR = 3_600_000;
const FAMILIES = ["files", "search", "http", "browser", "memory", "shell", "python", "danger"];

const chat = { title: "Flour order", brief: "Say the delivery date.", toolAllow: ["files", "http"], modelPick: { model: "atlas-large" }, mode: undefined };
const base = draftOf(chat, NOW);
const say: ConfigSay = { tools: (allow) => scopeWords(allow, FAMILIES), adds: (was, next) => scopeAdds(was, next, FAMILIES), model: (pick) => pick.model ?? "Default" };
const auto = (span: Extract<DraftMode, { mode: "auto" }>["span"], sessions = false, until?: number): DraftMode => ({ mode: "auto", span, sessions, ...(until !== undefined ? { until } : {}) });
const inAuto = (mode: DraftMode): ConfigDraft => ({ ...base, mode });

describe("a chat's draft", () => {
  it("is the chat as it stands: no brief is an empty one, Auto past its time is Ask", () => {
    expect(draftOf({ title: "A", brief: null, toolAllow: null }, NOW)).toEqual({ title: "A", brief: "", tools: null, model: {}, mode: { mode: "ask" } });
    expect(draftOf({ title: "A", brief: null, toolAllow: null, modelPick: null, mode: { mode: "ask" } }, NOW).model).toEqual({});
    expect(draftOf({ ...chat, mode: { mode: "auto", until: NOW - 1 } }, NOW).mode).toEqual({ mode: "ask" });
    expect(draftOf({ ...chat, mode: { mode: "auto", until: NOW + HOUR, sessions: true } }, NOW).mode).toEqual(auto("kept", true, NOW + HOUR));
    expect(draftOf({ ...chat, mode: { mode: "auto", until: "task" } }, NOW).mode).toEqual(auto("task"));
  });

  it("sets Auto's end from when it is saved, keeps the end it already has, and always says how long", () => {
    expect(modeOf({ mode: "ask" }, NOW)).toEqual({ mode: "ask" });
    expect(modeOf(auto("off"), NOW)).toEqual({ mode: "auto" });
    expect(modeOf(auto("1h", true), NOW)).toEqual({ mode: "auto", until: NOW + HOUR, sessions: true });
    expect(modeOf(auto("kept", false, NOW + 5), NOW)).toEqual({ mode: "auto", until: NOW + 5 });
    expect(modeWords(auto("8h"), NOW)).toBe("Auto · 8 hours");
    expect(modeWords(auto("off"), NOW)).toBe("Auto · until off");
    expect(modeWords(auto("task"), NOW)).toBe("Auto · this task");
    expect(modeWords(auto("kept", false, NOW + 45 * 60_000), NOW)).toBe("Auto · 45m");
  });

  it("reads time Auto was keeping as Ask once it has run out, so the line never says Ask beside a save that sets the past", () => {
    const kept = inAuto(auto("kept", false, NOW + 1000));
    expect(settled(kept, NOW)).toBe(kept);
    expect(settled(kept, NOW + 1000).mode).toEqual({ mode: "ask" });
    expect(settled(inAuto(auto("1h")), NOW + 9 * HOUR).mode).toEqual(auto("1h"));
  });

  it("counts a change by what it means: spaces round a name, a scope's order and a brief's ends are none", () => {
    expect(changedParts(base, { ...base, title: " Flour order ", brief: "Say the delivery date.\n", tools: ["http", "files"] })).toEqual([]);
    expect(changedParts(base, { ...base, title: "Flour", tools: [], mode: auto("off") })).toEqual(["title", "mode", "tools"]);
    expect(changedParts(base, { ...base, tools: null, model: { model: "atlas-large", effort: "high" } })).toEqual(["model", "tools"]);
  });

  it("says what is set away from the defaults, and puts one part or all of them back, the name kept", () => {
    expect(offDefault(base)).toEqual(["model", "brief", "tools"]);
    expect(offDefault(resetParts(base, "tools"))).toEqual(["model", "brief"]);
    expect(resetParts(base)).toEqual({ title: "Flour order", brief: "", tools: null, model: {}, mode: { mode: "ask" } });
    expect(offDefault(resetParts(base))).toEqual([]);
  });

  it("sends only the parts that changed, as one change", () => {
    expect(changeOf(base, base, NOW)).toEqual({});
    expect(changeOf(base, { title: " Flour ", brief: "  ", tools: null, model: {}, mode: auto("1h") }, NOW)).toEqual({ title: "Flour", brief: null, toolAllow: null, model: {}, mode: { mode: "auto", until: NOW + HOUR } });
    expect(changeOf(base, { ...base, tools: ["files"] }, NOW)).toEqual({ toolAllow: ["files"] });
  });

  it("holds a save while there is no name", () => {
    expect(heldWords({ ...base, title: "  " })).toBe("Give it a name first.");
    expect(heldWords(base)).toBeUndefined();
  });
});

describe("what lets a chat do more", () => {
  it("is a tool family it did not have, by any road: a switch, the full toolkit, a reset", () => {
    expect(widens(base, { ...base, tools: ["files"] }, NOW)).toBe(false);
    expect(widens(base, { ...base, tools: [] }, NOW)).toBe(false);
    expect(widens(base, { ...base, tools: ["files", "http", "shell"] }, NOW)).toBe(true);
    expect(widens(base, { ...base, tools: null }, NOW)).toBe(true);
    // Reset the tools and Reset all are the full toolkit.
    expect(widens(base, resetParts(base, "tools"), NOW)).toBe(true);
    expect(widens(base, resetParts(base), NOW)).toBe(true);
    expect(widens({ ...base, tools: null }, { ...base, tools: ["files"] }, NOW)).toBe(false);
    expect(widens(base, { ...base, brief: "Anything", title: "Other", model: {} }, NOW)).toBe(false);
  });

  it("names each group added, and a family added inside a group that was already on", () => {
    expect(widenings(base, { ...base, tools: ["files", "http", "shell", "python"] }, say, NOW)).toEqual(["adds Run code"]);
    // Run code is on already (shell): its danger family is said by its own name.
    const some = { ...base, tools: ["files", "http", "shell"] };
    expect(widenings(some, { ...some, tools: ["files", "http", "shell", "danger"] }, say, NOW)).toEqual(["adds danger in Run code"]);
    expect(widenings(base, { ...base, tools: ["files", "search", "http", "memory"] }, say, NOW)).toEqual(["adds search in Files and folders, Memory"]);
    expect(widenings(base, { ...base, tools: null }, say, NOW)).toEqual(["adds search in Files and folders, browser in The web, Memory, Run code and what is added later"]);
    // The toolkit not read yet: widening all the same, said without names.
    expect(widenings(base, { ...base, tools: null }, { adds: () => [] }, NOW)).toEqual(["adds tools and what is added later"]);
  });

  it("is Auto set, lasting longer, or given sessions; a shorter span or sessions off is not", () => {
    expect(widenings(base, inAuto(auto("task")), say, NOW)).toEqual(["goes ahead without asking"]);
    expect(widenings(base, inAuto(auto("1h", true)), say, NOW)).toEqual(["goes ahead without asking", "Start sessions too"]);
    const hour = inAuto(auto("kept", false, NOW + HOUR));
    expect(widenings(hour, inAuto(auto("8h")), say, NOW)).toEqual(["Auto may last longer"]);
    expect(widenings(hour, inAuto(auto("off")), say, NOW)).toEqual(["Auto may last longer"]);
    expect(widenings(hour, inAuto(auto("kept", true, NOW + HOUR)), say, NOW)).toEqual(["Start sessions too"]);
    // This task against a clock time cannot be told apart: a task may outlast the hour. Either way round asks.
    expect(widenings(hour, inAuto(auto("task")), say, NOW)).toEqual(["Auto may last longer"]);
    expect(widenings(inAuto(auto("task")), inAuto(auto("1h")), say, NOW)).toEqual(["Auto may last longer"]);
    expect(widens(inAuto(auto("kept", false, NOW + 600_000)), inAuto(auto("task")), NOW)).toBe(true);
    expect(widens(inAuto(auto("task")), inAuto(auto("off")), NOW)).toBe(true);
    expect(widens(inAuto(auto("task")), inAuto(auto("task")), NOW)).toBe(false);
    // Clearly shorter, or the same with less: no Allow.
    expect(widens(inAuto(auto("off")), inAuto(auto("task")), NOW)).toBe(false);
    expect(widens(inAuto(auto("off")), inAuto(auto("8h")), NOW)).toBe(false);
    expect(widens(inAuto(auto("off", true)), inAuto(auto("off")), NOW)).toBe(false);
    expect(widens(inAuto(auto("kept", false, NOW + 2 * HOUR)), inAuto(auto("1h")), NOW)).toBe(false);
    expect(widens(inAuto(auto("off")), { ...base, mode: { mode: "ask" } }, NOW)).toBe(false);
    expect(widens(hour, hour, NOW)).toBe(false);
    // A narrower mode does not hide a wider scope: both in one save still says Allow, for the tools.
    expect(widenings(inAuto(auto("off")), { ...base, mode: { mode: "ask" }, tools: ["files", "http", "shell"] }, say, NOW)).toEqual(["adds Run code"]);
  });

  it("says in the line beside Save what is being allowed, not only where the chat ends up", () => {
    expect(changeWords(base, base, say, NOW)).toBe("");
    expect(changeWords(base, { title: "Flour", brief: "", tools: null, model: {}, mode: auto("1h") }, say, NOW)).toBe("Name: Flour; Model: Default; Mode: Auto · 1 hour; Brief removed; Tools: Everything, adds search in Files and folders, browser in The web, Memory, Run code and what is added later");
    expect(changeWords({ ...base, brief: "" }, { ...base, brief: "New" }, say, NOW)).toBe("Brief added");
    expect(changeWords(base, { ...base, brief: "Other" }, say, NOW)).toBe("Brief changed");
    // A name emptied on the way to another is not said as "Name: ".
    expect(changeWords(base, { ...base, title: " ", brief: "Other" }, say, NOW)).toBe("Brief changed");
    expect(changeWords(base, inAuto(auto("off")), say, NOW)).toBe("Mode: Auto · until off");
    // Sessions switched on over an Auto already there: said.
    const on = inAuto(auto("off"));
    expect(changeWords(on, inAuto(auto("off", true)), say, NOW)).toBe("Mode: Auto · until off, Start sessions too");
    expect(changeWords(inAuto(auto("off", true)), on, say, NOW)).toBe("Mode: Auto · until off, no sessions");
    expect(changeWords(inAuto(auto("kept", false, NOW + HOUR)), inAuto(auto("8h")), say, NOW)).toBe("Mode: Auto · 8 hours (may last longer)");
    expect(changeWords(inAuto(auto("kept", false, NOW + HOUR)), inAuto(auto("task")), say, NOW)).toBe("Mode: Auto · this task (may last longer)");
    // A family inside a group already on: the count of groups does not move, the line does.
    const some = { ...base, tools: ["files", "http", "shell"] };
    expect(changeWords(some, { ...some, tools: ["files", "http", "shell", "danger"] }, say, NOW)).toBe("Tools: 3 of 4 groups, adds danger in Run code");
    expect(changeWords(some, { ...some, tools: ["files", "shell"] }, say, NOW)).toBe("Tools: 2 of 4 groups");
  });
});

describe("a draft over settings written elsewhere", () => {
  it("follows the chat where the owner changed nothing, keeps what they changed, and says what moved", () => {
    const draft = { ...base, brief: "Mine" };
    const fresh = { ...base, title: "Renamed elsewhere", brief: "Theirs", mode: auto("off") };
    expect(rebase(base, draft, fresh)).toEqual({ draft: { ...fresh, brief: "Mine" }, elsewhere: ["title", "mode", "brief"] });
    expect(rebase(base, base, fresh)).toEqual({ draft: fresh, elsewhere: ["title", "mode", "brief"] });
    expect(rebase(base, draft, base).elsewhere).toEqual([]);
    expect(elsewhereWords(["mode", "tools"], true)).toBe("Changed elsewhere: Mode, Tools. Your changes are kept.");
    expect(elsewhereWords(["title"], false)).toBe("Changed elsewhere: Name.");
  });

  it("turns a draft that only took tools away into one that adds them, once the scope was cut elsewhere", () => {
    const over = { ...base, tools: ["files", "search", "http"] };
    // The owner switched off The web: narrower than what the sheet was opened over.
    const draft = { ...over, tools: ["files", "search"] };
    expect(widens(over, draft, NOW)).toBe(false);
    // Elsewhere the scope became files alone: the same draft now adds search back.
    const cut = { ...over, tools: ["files"] };
    const next = rebase(over, draft, cut);
    expect(next.draft.tools).toEqual(["files", "search"]);
    expect(widenings(cut, next.draft, say, NOW)).toEqual(["adds search in Files and folders"]);
    expect(changeWords(cut, next.draft, say, NOW)).toBe("Tools: 1 of 4 groups, adds search in Files and folders");
  });
});
