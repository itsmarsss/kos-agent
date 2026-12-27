import { describe, expect, it } from "vitest";

import { commandsFact } from "./System.js";

describe("what Settings, System says of commands in the container", () => {
  it("says nothing off a VM, or of an older host", () => {
    expect(commandsFact({})).toEqual([]);
  });

  it("says they are walled off, and warns with the reason where they are not", () => {
    expect(commandsFact({ commands: { holds: "all" } })).toEqual([{ label: "Sandbox", value: "Commands walled off" }]);
    expect(commandsFact({ commands: { holds: "part", detail: "why" } })).toEqual([{ label: "Sandbox", value: "Commands partly walled off", detail: "why", tone: "warn" }]);
    expect(commandsFact({ commands: { holds: "none", detail: "why" } })).toMatchObject([{ value: "Commands not walled off", tone: "warn" }]);
  });
});
