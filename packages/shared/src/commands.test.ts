import { describe, expect, it } from "vitest";

import { CHAT_COMMANDS, commandIn } from "./commands.js";

describe("the command table", () => {
  it("says which commands need no open chat; every other is about the one it is typed in", () => {
    expect(CHAT_COMMANDS.filter((c) => c.noChat).map((c) => c.name)).toEqual(["new", "chats", "switch", "project", "inbox", "status", "run", "halt", "resume", "btw", "files", "help"]);
  });

  it("names the command words begin with, by any of its names, and none for a path", () => {
    expect(["/Mode auto", "/target 2", "/etc/hosts is broken", "/", "mode"].map((w) => commandIn(w)?.name)).toEqual(["mode", "switch", undefined, undefined, undefined]);
  });
});
