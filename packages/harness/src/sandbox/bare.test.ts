import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import type { Landlock, NoLandlock } from "./landlock.js";

let found: Landlock | NoLandlock;
let looked = 0;
vi.mock("./landlock.js", async (original) => ({ ...(await original<typeof import("./landlock.js")>()), landlock: () => found, landlockForRun: async () => (looked++, found) }));
vi.mock("./bwrap.js", async (original) => ({ ...(await original<typeof import("./bwrap.js")>()), bubblewrap: () => false }));
const { jailedProgram, lookAgain, WallUnsure } = await import("./jail.js");
const { jailedServer } = await import("../connections/jail.js");
const { placesAt } = await import("../google/account.js");
const { enabledServers, pinModule, readWorkspaceModules, scaffoldModule, withModuleEnabled } = await import("../modules/workspace.js");
const { Workspace } = await import("../store/workspace.js");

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

  it("is tried again if it is a module, as a daemon is", async () => {
    const root = mkdtempSync(join(tmpdir(), "kos-unsure-"));
    const ws = Workspace.open(root);
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { ...platform, value: "linux" });
    try {
      scaffoldModule(ws, "notes", "Made up");
      const [module] = readWorkspaceModules(ws).modules;
      const settings = withModuleEnabled({ enabled: [], disabledBuiltins: [] }, "notes", true, pinModule(ws, module!));
      const servers = () => enabledServers(ws, settings, { contained: true, onUnsure: again })["notes"]!;
      let up!: (server: unknown) => void;
      const came = new Promise((done) => (up = done));
      const again = lookAgain(() => up(servers()), 5);
      found = { why: "it took too long", unsure: true };
      expect(servers().refused).toContain("it took too long");
      found = { why: "this kernel has no Landlock" };
      expect(await came).not.toHaveProperty("refused");
    } finally {
      Object.defineProperty(process, "platform", platform);
      ws.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("is tried again if it is an account", async () => {
    const jailed = (): unknown => jailedServer(placesAt("/w/acc"), { program: process.execPath, install: "node", args: [], accounts: "/w", what: "the test server", contained: true, platform: "linux" });
    found = { why: "it took too long", unsure: true };
    expect(jailed).toThrow(WallUnsure);
  });
});
