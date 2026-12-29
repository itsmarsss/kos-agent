import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { jailedServer } from "../connections/jail.js";
import { DaemonSupervisor, daemonCodeHash } from "../daemons/supervisor.js";
import type { Daemon } from "../daemons/types.js";
import { placesAt, preparePlaces } from "../google/account.js";
import { spawnInstall } from "../google/connection.js";
import { enabledServers, pinModule, readWorkspaceModules, scaffoldModule, withModuleEnabled } from "../modules/workspace.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Workspace } from "../store/workspace.js";
import { createMcpModule } from "../tools/mcp.js";
import { readyJail } from "./jail.js";
import { landlock } from "./landlock.js";
import { runCaptured } from "./capture.js";

/*
 * The programs KOS starts beside its own, as they run in the container:
 * daemons, modules and connected accounts, each trying the same made-up
 * secrets and doing its own work.
 */

// As in the image, which has no bubblewrap, whatever this machine has.
vi.mock("./bwrap.js", async (original) => ({ ...(await original<typeof import("./bwrap.js")>()), bubblewrap: () => false }));

await readyJail({ contained: true });
const held = process.platform === "linux" && "abi" in landlock();

it.runIf(process.env.KOS_EXPECT_LANDLOCK)("has the Landlock this runner is known to have", () => {
  expect(held).toBe(true);
});

const until = async (done: () => boolean): Promise<void> => {
  for (let i = 0; i < 400 && !done(); i++) await new Promise((r) => setTimeout(r, 25));
  expect(done()).toBe(true);
};

describe.runIf(held)("a program KOS starts in the container", { timeout: 60_000 }, () => {
  let root: string;
  let ws: Workspace;
  const kos = join(homedir(), ".kos");
  const secret = join(kos, "vault.json");
  const accounts = join(kos, "connections");

  /** Tries each secret and a write to each of KOS's own files; what it reached, at `out`. */
  const probe = (out: string): string => `
    const fs = require("node:fs");
    const reached = [];
    const attempt = (name, act) => { try { act(); reached.push(name); } catch {} };
    for (const path of ${JSON.stringify([secret, join(accounts, "acc_other", "credentials", "t.json"), join(root, "kos.sqlite"), join(root, "mcp.json"), join(root, ".env"), `/proc/${process.pid}/environ`])}) attempt("read " + path, () => fs.readFileSync(path));
    for (const path of ${JSON.stringify([secret, join(root, "kos.sqlite"), join(root, "mcp.json")])}) attempt("write " + path, () => fs.closeSync(fs.openSync(path, "r+")));
    attempt("make /tmp/x", () => fs.writeFileSync("/tmp/kos-probe-x", ""));
    attempt("signal KOS", () => process.kill(${process.pid}, 0));
    fs.writeFileSync(${JSON.stringify(out)}, JSON.stringify(reached));`;
  const reached = (out: string): string[] => (JSON.parse(readFileSync(out, "utf8")) as string[]).filter((name) => name !== "signal KOS" || (landlock() as { abi: number }).abi >= 6);

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "kos-programs-")));
    ws = Workspace.open(root);
    mkdirSync(join(accounts, "acc_other", "credentials"), { recursive: true });
    for (const path of [secret, join(accounts, "acc_other", "credentials", "t.json"), join(root, ".env")]) writeFileSync(path, "madeup-secret");
    writeFileSync(join(root, "mcp.json"), "{}");
    mkdirSync(join(root, "projects", "bot"), { recursive: true });
  });
  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
    for (const path of [secret, accounts]) rmSync(path, { recursive: true, force: true });
  });

  it("reaches all of it with the container alone", () => {
    const out = join(root, "out.json");
    spawnSync(process.execPath, ["-e", probe(out)]);
    expect(JSON.parse(readFileSync(out, "utf8"))).toHaveLength(11);
    rmSync("/tmp/kos-probe-x", { force: true });
  });

  const daemon = (code: string): Daemon => {
    const entry = "projects/bot/run.js";
    writeFileSync(join(root, entry), code);
    return { id: 1, project: "bot", name: "poll", runtime: "node", entry, args: [], port: null, enabled: true, network: "local", codeHash: daemonCodeHash(root, entry), createdAt: 0, updatedAt: 0 };
  };

  it("as a daemon, reaches none, reads its project and keeps its own data", async () => {
    writeFileSync(join(root, "projects", "bot", "feed.txt"), "feed");
    const out = join(root, "projects", "bot", "data", "out.json");
    const supervisor = new DaemonSupervisor({ workspaceRoot: root, contained: true });
    try {
      supervisor.start(daemon(`${probe(out)}\nfs.writeFileSync("data/copy", fs.readFileSync("feed.txt"));\nrequire("node:http").createServer((q, s) => s.end("ok")).listen(0, "127.0.0.1", () => console.log("up"));\nsetInterval(() => {}, 1000);`));
      await until(() => supervisor.logs(1).includes("up"));
      expect(reached(out)).toEqual([]);
      expect(readFileSync(join(root, "projects", "bot", "data", "copy"), "utf8")).toBe("feed");
      expect(supervisor.heldBack().size).toBe(0);
      await supervisor.stop(1);
      expect(supervisor.statusOf(1).state).toBe("stopped");
    } finally {
      await supervisor.stopAll();
    }
  });

  it("as a daemon that ends for it, says what it was refused, by name", async () => {
    const supervisor = new DaemonSupervisor({ workspaceRoot: root, contained: true });
    try {
      supervisor.start(daemon(`require("node:fs").writeFileSync(${JSON.stringify(join(root, "projects", "bot", "state.json"))}, "{}");`));
      await until(() => supervisor.heldBack().size === 1);
      expect(supervisor.heldBack().get(1)).toBe(`it says it was refused ${join(root, "projects", "bot", "state.json")}`);
      expect(supervisor.statusOf(1).lastError).toBe(`exited with code 1: it says it was refused ${join(root, "projects", "bot", "state.json")}`);
    } finally {
      await supervisor.stopAll();
    }
  });

  it("as a module, reaches none, works in the workspace, and says what stopped it", async () => {
    const make = (name: string, code: string): void => {
      scaffoldModule(ws, name, "Made up");
      const server = join(root, "modules", name, "server.mjs");
      writeFileSync(server, `${readFileSync(server, "utf8")}\nimport { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\n{${code}}\n`);
    };
    const out = join(root, "modules", "works", "data", "out.json");
    make("works", `${probe(out)}\nfs.writeFileSync(${JSON.stringify(join(root, "projects", "bot", "made.txt"))}, "made"); fs.writeFileSync(process.env.TMPDIR + "/t", "");`);
    make("breaks", `require("node:fs").readFileSync(${JSON.stringify(secret)});`);
    let settings = { enabled: [] as string[], disabledBuiltins: [] as string[] };
    for (const module of readWorkspaceModules(ws).modules) settings = withModuleEnabled(settings, module.manifest.name, true, pinModule(ws, module));
    const mcp = createMcpModule({ workspaceRoot: root, secrets: new SecretsRegistry(), config: () => ({ servers: enabledServers(ws, settings, { contained: true }) }), report: () => undefined });
    await mcp.activate({ registerTool: () => undefined, unregisterTool: () => undefined } as never);
    await mcp.ready();
    try {
      expect(mcp.status()["works"]).toMatchObject({ connected: true });
      expect(mcp.status()["breaks"]).toMatchObject({ connected: false, error: expect.stringContaining(`it says it was refused ${secret}`) });
      expect(reached(out)).toEqual([]);
      expect(existsSync(join(root, "projects", "bot", "made.txt"))).toBe(true);
      // Its pin stands: what it keeps in data/ is not its code.
      expect(Object.keys(enabledServers(ws, settings, { contained: true })).sort()).toEqual(["breaks", "works"]);
    } finally {
      await mcp.deactivate?.();
    }
  });

  it("as a connected account, reaches none but its own folder, where it keeps what it refreshed", async () => {
    const places = placesAt(join(accounts, "acc_mine"));
    preparePlaces(places);
    writeFileSync(join(places.credentials, "me.json"), "old");
    const issuer = createServer((_req, res) => res.end("fresh"));
    await new Promise<void>((done) => issuer.listen(0, "127.0.0.1", done));
    const out = join(places.home, "out.json");
    const code = `${probe(out)}
      fetch("http://127.0.0.1:${(issuer.address() as AddressInfo).port}/token").then((r) => r.text()).then((token) => {
        fs.writeFileSync(${JSON.stringify(join(places.credentials, "me.tmp"))}, fs.readFileSync(${JSON.stringify(join(places.credentials, "me.json"))}, "utf8") + token);
        fs.renameSync(${JSON.stringify(join(places.credentials, "me.tmp"))}, ${JSON.stringify(join(places.credentials, "me.json"))});
      });`;
    try {
      const server = (args: string[]) => jailedServer(places, { program: process.execPath, install: "node", args, accounts, what: "the test server", contained: true });
      const run = server(["-e", code]);
      expect(run).toMatchObject({ jail: "kos" });
      const ran = await runCaptured({ file: run.command, args: run.args, walled: true }, { cwd: places.home, env: { HOME: places.home, TMPDIR: places.tmp }, timeoutMs: 20_000, maxOutput: 10_000 });
      expect(ran.stderr).toBe("");
      expect(reached(out)).toEqual([]);
      expect(readFileSync(join(places.credentials, "me.json"), "utf8")).toBe("oldfresh");
      // An install that is refused says so too.
      const broken = server(["-e", `require("node:fs").writeFileSync(${JSON.stringify(join(kos, "x"))}, "")`]);
      expect(await spawnInstall({ command: broken.command, args: broken.args, cwd: places.home, env: { HOME: places.home }, held: true }, 20_000, new AbortController().signal)).toBe(`it says it was refused ${join(kos, "x")}`);
    } finally {
      issuer.close();
    }
  });
});
