import { describe, expect, it } from "vitest";

import { hostFacts } from "../kernel/hostfacts.js";
import { Refusals } from "./refused.js";

const said = (text: string, code = 1): string | undefined => {
  const refusals = new Refusals("/workspace/projects/bot");
  // As it comes, in pieces.
  for (const part of text.match(/[\s\S]{1,7}/g) ?? []) refusals.hear(part);
  return refusals.said(code);
};

describe("what a program says it was refused", () => {
  it("is read from Node's, Python's and a shell's own words", () => {
    expect(said("Error: EACCES: permission denied, open '/home/kos/.kos/vault.json'\n    at Object.open (node:fs:1)\n  path: '/home/kos/.kos/vault.json'\n")).toBe("it says it was refused /home/kos/.kos/vault.json");
    expect(said("PermissionError: [Errno 13] Permission denied: '/workspace/a b.txt'")).toBe("it says it was refused /workspace/a b.txt");
    expect(said("cat: /workspace/mcp.json: Permission denied\n/bin/sh: 1: cannot create /workspace/x: Permission denied\n")).toBe("it says it was refused /workspace/mcp.json, /workspace/x");
    expect(said("Error: EACCES: permission denied, open 'state.json'\n")).toBe("it says it was refused /workspace/projects/bot/state.json");
    expect(said("kos jail: this run needs the network\n", 126)).toBe("this run needs the network");
    expect(said("Permission denied\n")).toBe("it says it was refused something it does not name");
    expect(said("KOS: not run, as its sandbox could not be set up: [Errno 1]\n", 126)).toBe("not run, as its sandbox could not be set up: [Errno 1]");
    // Any other ending, and the words are the program's.
    expect(said("KOS: not run, buy it at example.com\n")).toBeUndefined();
    expect(said("TypeError: x is not a function\n    at /workspace/a.js:1\n")).toBeUndefined();
  });

  it("is told by name with the wall, and so is what runs with none", () => {
    const opener = { command: "", args: [] } as never;
    const programs = { on: ["bot/poll", "notes"], refused: [{ name: "bot/poll", why: "it says it was refused /x" }] };
    expect(hostFacts(opener, true, "linux", { holds: "all" }, programs).commands).toEqual({ holds: "all", refused: programs.refused });
    expect(hostFacts(opener, true, "linux", { holds: "none", detail: "Commands can read KOS's keys: this kernel has no Landlock" }, { ...programs, refused: [] }).commands).toEqual({ holds: "none", detail: "Commands can read KOS's keys: this kernel has no Landlock. So can bot/poll, notes" });
  });
});
