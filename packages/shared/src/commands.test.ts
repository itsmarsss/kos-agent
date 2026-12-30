import { describe, expect, it } from "vitest";

import { CHAT_COMMANDS, commandIn, needsChat, parseChatCommand } from "./commands.js";

describe("the command table", () => {
  it("says which commands need no open chat; every other is about the one it is typed in", () => {
    expect(CHAT_COMMANDS.filter((c) => c.noChat).map((c) => c.name)).toEqual(["new", "chats", "switch", "project", "inbox", "status", "run", "halt", "resume", "btw", "files", "help"]);
  });

  it("holds every name the parser reads, each once, and the parser every name it holds", () => {
    const names = CHAT_COMMANDS.flatMap((c) => [c.name, ...(c.aliases ?? []), ...(c.also ?? [])]);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(parseChatCommand(`/${name}`), name).not.toBeNull();
    // The names KOS has always answered to.
    const KNOWN = "new n chats chat ls list switch s go goto target here home mode inbox pending run halt kill resume rename title fork copy archive close done retry again stop cancel brief instructions agent spawn agents dispatch delegate project approve yes deny no reject status compact summarise summarize clear reset trust browsing browse tools scope btw aside export download files workspace help ?";
    expect([...names].sort()).toEqual(KNOWN.split(" ").sort());
  });

  it("says which words need an open chat", () => {
    expect(["/reset", "/Done", " /mode auto", "/status", "/n Trip", "/etc/hosts", "clear"].map(needsChat)).toEqual([true, true, true, false, false, false, false]);
  });

  it("names the command words begin with, by any of its names, and none for a path", () => {
    expect(["/Mode auto", "/target 2", "/etc/hosts is broken", "/", "mode"].map((w) => commandIn(w)?.name)).toEqual(["mode", "switch", undefined, undefined, undefined]);
  });
});
