import { describe, expect, it, vi } from "vitest";

import type { Landlock, NoLandlock } from "./landlock.js";

let found: Landlock | NoLandlock;
let looked = 0;
vi.mock("./landlock.js", async (original) => ({ ...(await original<typeof import("./landlock.js")>()), landlock: () => found, landlockForRun: async () => (looked++, found) }));
const { jailedProgram, WallUnsure } = await import("./jail.js");

describe("a program in the container where Landlock does not hold it", () => {
  const start = () => jailedProgram("/bin/true", [], { workspaceRoot: "/w", contained: true, platform: "linux", bubblewrap: false, landlock: true });

  it("runs, saying why, only on the kernel's own no", () => {
    found = { why: "this kernel has no Landlock" };
    expect(start()).toEqual({ file: "/bin/true", args: [], bare: "this kernel has no Landlock" });
  });

  it("does not run while KOS cannot tell, and looks again", () => {
    found = { why: "it took too long", unsure: true };
    expect(start).toThrow(WallUnsure);
    expect(looked).toBe(1);
  });
});
