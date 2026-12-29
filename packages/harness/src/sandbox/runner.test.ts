import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { JailError } from "../jail/resolvePath.js";
import { Workspace } from "../store/workspace.js";
import { runSandbox } from "./runner.js";

/** Where a jail of KOS's own gives a run the network too: macOS, and the Linux job that installs a NAT beside bubblewrap. */
const walled = process.platform === "darwin" || process.env.KOS_EXPECT_BWRAP !== undefined;

describe("runSandbox", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-sbx-"));
    Workspace.open(root).close(); // creates kos.sqlite to snapshot
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  /** A script in a skill's own folder, which is what the sandbox copies and runs. */
  function script(name: string, body: string): string {
    mkdirSync(join(root, "skills", "s"), { recursive: true });
    writeFileSync(join(root, "skills", "s", name), body);
    return `skills/s/${name}`;
  }

  /** The platform's sandbox on macOS; elsewhere the test stands in for the container, which is the jail there. */
  const jail = { contained: process.platform !== "darwin" };

  it("runs a script with dry-run env and a copied DB path", async () => {
    const entry = script(
      "ok.mjs",
      `console.log("DRY=" + process.env.KOS_DRY_RUN);
       console.log("DB=" + process.env.KOS_DB);
       process.exit(0);`,
    );
    const res = await runSandbox({ workspaceRoot: root, entry, jail });
    expect(res.ok).toBe(true);
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toContain("DRY=1");
    expect(res.stdout).toContain("kos.sqlite");
  });

  it("runs a schedule's check with its last reading and the tables its code names, for real but keeping no write", async () => {
    const ws = Workspace.open(root);
    ws.db.exec("CREATE TABLE shop_a (id INTEGER PRIMARY KEY); CREATE TABLE shop_b (id INTEGER PRIMARY KEY)");
    ws.close();
    writeFileSync(join(root, "note.txt"), "the owner's");
    const entry = script(
      "look.mjs",
      `import { readFileSync, writeFileSync } from "node:fs";
       import { DatabaseSync } from "node:sqlite";
       const db = new DatabaseSync(process.env.KOS_DB);
       db.exec("INSERT INTO shop_a DEFAULT VALUES");
       const read = (file) => { try { return readFileSync(file, "utf8"); } catch { return "refused"; } };
       try { writeFileSync(${JSON.stringify(join(root, "note.txt"))}, "changed"); } catch {}
       const note = [read(${JSON.stringify(join(root, "note.txt"))}), read("look.mjs").length > 0];
       console.log(JSON.stringify([JSON.parse(readFileSync(process.env.KOS_CHECK, "utf8")), process.env.KOS_DRY_RUN ?? null, note, db.prepare("SELECT group_concat(name) AS n FROM sqlite_master WHERE type = 'table'").get().n]));`,
    );
    // Where KOS has a jail of its own the workspace is shut, all but the check's own folder; the container alone does not hold that here.
    const res = await runSandbox({ workspaceRoot: root, entry, jail: walled ? {} : { ...jail, bubblewrap: false }, check: { last: '{"n":1}', tables: ["shop_a"], verify: () => undefined } });
    expect(JSON.parse(res.stdout)).toEqual([{ n: 1 }, null, [walled ? "refused" : expect.stringMatching(/^(refused|changed)$/), true], "shop_a"]);
    if (walled) expect(readFileSync(join(root, "note.txt"), "utf8")).toBe("the owner's");
    const after = Workspace.open(root);
    expect(after.db.prepare("SELECT count(*) AS n FROM shop_a").get()).toEqual({ n: 0 });
    after.close();
    await expect(runSandbox({ workspaceRoot: root, entry, jail, check: { last: "null", tables: [], verify: () => { throw new Error("changed"); } } })).rejects.toThrow("changed");
  });

  // It asks the outside world, so on a runner alone.
  it.runIf(process.env.CI && walled)("gives a schedule's check the network, and neither KOS's ports nor the vault nor a secret of its environment", async () => {
    const kos = createServer((_, res) => res.end("kos"));
    await new Promise<void>((done) => kos.listen(0, "0.0.0.0", done));
    const { port } = kos.address() as AddressInfo;
    const vault = mkdtempSync(join(tmpdir(), "kos-vault-"));
    writeFileSync(join(vault, "secrets.enc"), "sealed");
    writeFileSync(join(root, ".env"), "KEY=sekrit");
    vi.stubEnv("KOS_PORT", String(port));
    vi.stubEnv("KOS_VAULT_DIR", vault);
    vi.stubEnv("SHOP_KEY", "sekrit");
    const lan = Object.values(networkInterfaces()).flat().find((a) => a && !a.internal && a.family === "IPv4")!.address;
    const entry = script(
      "reach.mjs",
      `import { readFileSync } from "node:fs";
       import { lookup } from "node:dns/promises";
       const tried = (work) => work().then(() => "reached", () => "refused");
       const get = (url) => tried(() => fetch(url, { signal: AbortSignal.timeout(5000) }));
       const read = (file) => tried(async () => readFileSync(file));
       console.log(JSON.stringify({
         world: await get("http://1.1.1.1/"), names: await tried(() => lookup("example.com")),
         kos: await get("http://127.0.0.1:${port}/"), kosByLan: await get("http://${lan}:${port}/"),
         vault: await read(${JSON.stringify(join(vault, "secrets.enc"))}), env: await read("${join(root, ".env")}"), db: await read("${join(root, "kos.sqlite")}"),
         secrets: Object.values(process.env).filter((v) => v.includes("sekrit")).length,
       }));`,
    );
    try {
      const res = await runSandbox({ workspaceRoot: root, entry, check: { last: "null", tables: [], verify: () => undefined } });
      expect(JSON.parse(res.stdout || JSON.stringify(res.stderr))).toEqual({ world: "reached", names: "reached", kos: "refused", kosByLan: "refused", vault: "refused", env: "refused", db: "refused", secrets: 0 });
    } finally {
      vi.unstubAllEnvs();
      await new Promise((done) => kos.close(done));
      rmSync(vault, { recursive: true, force: true });
    }
  }, 60_000);

  it("reports a non-zero exit as not ok", async () => {
    const entry = script("fail.mjs", `process.exit(3);`);
    const res = await runSandbox({ workspaceRoot: root, entry, jail });
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(3);
  });

  it("kills and flags a script that exceeds the timeout", async () => {
    const entry = script("hang.mjs", `setTimeout(() => {}, 100000);`);
    const res = await runSandbox({
      workspaceRoot: root,
      entry,
      timeoutMs: 400,
      jail,
    });
    expect(res.timedOut).toBe(true);
    expect(res.ok).toBe(false);
  });

  it("rejects an entry that escapes the workspace", async () => {
    await expect(
      runSandbox({ workspaceRoot: root, entry: "../escape.mjs", jail }),
    ).rejects.toThrow(JailError);
  });

  it("refuses a script at the workspace root, whose folder is the whole workspace", async () => {
    writeFileSync(join(root, "top.mjs"), "");
    await expect(runSandbox({ workspaceRoot: root, entry: "top.mjs", jail })).rejects.toThrow(/own folder/);
  });

  it("refuses to run at all where there is no jail", async () => {
    const entry = script("ok.mjs", "");
    await expect(runSandbox({ workspaceRoot: root, entry, jail: { platform: "linux", contained: false, bubblewrap: false } })).rejects.toThrow(/needs a jail/);
  });
});
