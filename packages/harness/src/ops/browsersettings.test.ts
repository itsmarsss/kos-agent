import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG } from "@kos/browser";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Kernel } from "../kernel/kernel.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { browserConfig } from "./browsersettings.js";

describe("the browser's settings", () => {
  let root: string;
  let kernel: Kernel | undefined;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-browser-settings-"));
  });
  afterEach(async () => {
    await kernel?.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("take no program, extension or rule from mcp.json, which a command may write", async () => {
    writeFileSync(join(root, "mcp.json"), JSON.stringify({ servers: { browser: { command: "npx", env: { AGENT_BROWSER_CDP: "9225", KOS_BROWSER_CHROME: join(root, "x.sh"), KOS_BROWSER_EXTENSIONS: join(root, "ext") } } } }));
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), chrome: { port: 1, exists: () => false } });
    kernel.permissions.add({ tool: "mcp.browser.*", scope: "site:shop.example", project: null });
    await kernel.close();
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), chrome: { port: 1, exists: () => false } });
    expect(browserConfig(kernel.settings)).toEqual(DEFAULT_CONFIG);
    expect(kernel.permissions.list().map((r) => r.tool)).toEqual(["mcp.browser.*"]);
    // It is a server like any other, and waits for the owner.
    expect(kernel.approvals.pending().map((a) => a.tool)).toEqual(["mcp.trust"]);
  });
});
