import { describe, expect, it } from "vitest";

import { hostFacts } from "../kernel/hostfacts.js";
import { Refusals } from "./refused.js";

const said = (text: string): string | undefined => {
  const refusals = new Refusals("/workspace/projects/bot");
  // As it comes, in pieces.
  for (const part of text.match(/[\s\S]{1,7}/g) ?? []) refusals.hear(part);
  return refusals.said();
};

describe("what a program says it was refused", () => {
  it("is read from Node's, Python's and a shell's own words", () => {
    expect(said("Error: EACCES: permission denied, open '/home/kos/.kos/vault.json'\n    at Object.open (node:fs:1)\n  path: '/home/kos/.kos/vault.json'\n")).toBe("KOS's sandbox refused it /home/kos/.kos/vault.json");
    expect(said("PermissionError: [Errno 13] Permission denied: '/workspace/a b.txt'")).toBe("KOS's sandbox refused it /workspace/a b.txt");
    expect(said("cat: /workspace/mcp.json: Permission denied\n/bin/sh: 1: cannot create /workspace/x: Permission denied\n")).toBe("KOS's sandbox refused it /workspace/mcp.json, /workspace/x");
    expect(said("Error: EACCES: permission denied, open 'state.json'\n")).toBe("KOS's sandbox refused it /workspace/projects/bot/state.json");
    expect(said("kos jail: this run needs the network\n")).toBe("this run needs the network");
    expect(said("Permission denied\n")).toBe("KOS's sandbox refused it something it does not name");
    expect(said("KOS: not run, as its sandbox could not be set up: [Errno 1]\n")).toBe("not run, as its sandbox could not be set up: [Errno 1]");
    expect(said("TypeError: x is not a function\n    at /workspace/a.js:1\n")).toBeUndefined();
  });

  it("is told by name with the wall, and so is what runs with none", () => {
    const opener = { command: "", args: [] } as never;
    const programs = { on: ["bot/poll", "notes"], refused: [{ name: "bot/poll", why: "KOS's sandbox refused it /x" }] };
    expect(hostFacts(opener, true, "linux", { holds: "all" }, programs).commands).toEqual({ holds: "all", refused: programs.refused });
    expect(hostFacts(opener, true, "linux", { holds: "none", detail: "Commands can read KOS's keys: this kernel has no Landlock" }, { ...programs, refused: [] }).commands).toEqual({ holds: "none", detail: "Commands can read KOS's keys: this kernel has no Landlock. So can bot/poll, notes" });
  });
});
