import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { JailError } from "../jail/resolvePath.js";
import { readyJail, WallUnsure } from "../sandbox/jail.js";
import { CODE_CHANGED, DaemonSupervisor, daemonCodeHash } from "./supervisor.js";
import type { Daemon } from "./types.js";
import { linesOf } from "../ops/notice.fixture.js";

/**
 * The supervisor runs real child processes, because what these are checking is
 * exactly the part a fake would get wrong: what a spawned program can see, and
 * what happens when it dies.
 */

/** Where these tests run in the jail: on macOS its own, elsewhere as the container would, until Linux has one. */
const contained = process.platform !== "darwin";
await readyJail({ contained });

let root: string;

/** A daemon as the owner approved it: its entry hashed as it is now, when it is there. */
function daemonFor(overrides: Partial<Daemon> = {}): Daemon {
  const entry = overrides.entry ?? "projects/app/server.js";
  let codeHash: string | null = null;
  try {
    codeHash = daemonCodeHash(root, entry);
  } catch {
    // Not there, or outside the jail: start refuses it before the hash matters.
  }
  return {
    id: 1,
    project: "app",
    name: "api",
    runtime: "node",
    entry: "projects/app/server.js",
    args: [],
    port: null,
    enabled: true,
    network: "local",
    codeHash,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

/** Wait for a condition the child process reaches on its own schedule. */
async function until(check: () => boolean, ms = 4000): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out waiting");
}

describe("DaemonSupervisor", () => {
  let supervisor: DaemonSupervisor;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-daemon-"));
    mkdirSync(join(root, "projects", "app"), { recursive: true });
    supervisor = new DaemonSupervisor({ workspaceRoot: root, contained });
  });

  afterEach(async () => {
    await supervisor.stopAll();
    rmSync(root, { recursive: true, force: true });
  });

  it("runs a program and captures what it prints", async () => {
    writeFileSync(
      join(root, "projects", "app", "server.js"),
      "console.log('up'); setInterval(() => {}, 1000);",
    );
    supervisor.start(daemonFor());
    await until(() => supervisor.logs(1).includes("up"));
    expect(supervisor.statusOf(1).state).toBe("running");
    expect(supervisor.statusOf(1).pid).toBeGreaterThan(0);
  });

  it("hands over the port it was given and nothing else", async () => {
    // The whole environment, so what is absent is as much the assertion as
    // what is present: a daemon must not be able to read the owner's keys.
    writeFileSync(
      join(root, "projects", "app", "server.js"),
      "console.log(JSON.stringify(process.env)); setInterval(() => {}, 1000);",
    );
    process.env.KOS_TEST_SECRET = "do-not-leak";
    try {
      supervisor.start(daemonFor({ port: 4455 }));
      await until(() => supervisor.logs(1).length > 0);
      const env = JSON.parse(supervisor.logs(1).join("")) as Record<string, string>;
      expect(env.PORT).toBe("4455");
      expect(env.HOST).toBe("127.0.0.1");
      expect(env.KOS_DAEMON).toBe("1");
      expect(env.KOS_TEST_SECRET).toBeUndefined();
      // HOME points inside the workspace, so anything that scatters caches
      // does it somewhere the agent is allowed to be.
      expect(env.HOME).toContain("projects");
    } finally {
      delete process.env.KOS_TEST_SECRET;
    }
  });

  it("keeps a Node daemon's debugger shut in the container, where a tool may signal it", async () => {
    writeFileSync(join(root, "projects", "app", "server.js"), "console.log(`options:${process.env.NODE_OPTIONS ?? 'none'}`); setInterval(() => {}, 1000);");
    for (const [inside, said] of [[true, "options:--disable-sigusr1"], [false, "options:none"]] as const) {
      const made = new DaemonSupervisor({ workspaceRoot: root, contained: inside });
      try {
        made.start(daemonFor());
        await until(() => made.logs(1).some((l) => l.startsWith("options:")));
        expect(made.logs(1)).toContain(said);
      } catch (err) {
        // Not contained and with no jail of its own (Linux without bubblewrap), nothing starts.
        if (inside || !/needs a jail/.test(String(err))) throw err;
      } finally {
        await made.stopAll();
      }
    }
  });

  it("starts a Node daemon in the container on a Node too old to know that flag", async () => {
    writeFileSync(join(root, "projects", "app", "server.js"), "console.log(`options:${process.env.NODE_OPTIONS ?? 'none'}`); setInterval(() => {}, 1000);");
    const known = vi.spyOn(process, "allowedNodeEnvironmentFlags", "get").mockReturnValue(new Set(["--max-old-space-size"]));
    const made = new DaemonSupervisor({ workspaceRoot: root, contained: true });
    try {
      made.start(daemonFor());
      await until(() => made.logs(1).some((l) => l.startsWith("options:")));
      expect(made.logs(1)).toContain("options:none");
    } finally {
      known.mockRestore();
      await made.stopAll();
    }
  });

  it("waits, and says so, while KOS cannot tell what holds it, then starts", async () => {
    writeFileSync(join(root, "projects", "app", "server.js"), "console.log('up'); setInterval(() => {}, 1000);");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let tries = 0;
    const made = new DaemonSupervisor({
      workspaceRoot: root,
      jail: (file, args) => {
        if (tries++ === 0) throw new WallUnsure("not run, as its sandbox could not be set up: made up. Try again");
        return { file, args };
      },
    });
    try {
      made.start(daemonFor());
      expect(made.statusOf(1)).toMatchObject({ state: "starting", pid: null, lastError: expect.stringContaining("made up") });
      vi.advanceTimersByTime(20_000);
      expect(made.statusOf(1)).toMatchObject({ state: "running", lastError: null });
    } finally {
      vi.useRealTimers();
      await made.stopAll();
    }
  });

  it("refuses to run a program outside the workspace", () => {
    // The jail is the whole perimeter here, so it is checked before anything
    // is spawned rather than after.
    expect(() => supervisor.start(daemonFor({ entry: "../escape.js" }))).toThrow(
      JailError,
    );
  });

  it("refuses to follow a symlink out of the workspace", () => {
    const outside = mkdtempSync(join(tmpdir(), "kos-outside-"));
    writeFileSync(join(outside, "evil.js"), "console.log('out')");
    symlinkSync(join(outside, "evil.js"), join(root, "projects", "app", "link.js"));
    try {
      expect(() =>
        supervisor.start(daemonFor({ entry: "projects/app/link.js" })),
      ).toThrow(JailError);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("restarts a program that dies on its own", async () => {
    writeFileSync(
      join(root, "projects", "app", "server.js"),
      "console.log('run'); process.exit(1);",
    );
    supervisor.start(daemonFor());
    // Two runs means it came back, which is the whole job.
    await until(() => supervisor.logs(1).filter((l) => l === "run").length >= 2, 8000);
    expect(supervisor.statusOf(1).restarts).toBeGreaterThan(0);
  });

  it("leaves a program alone once it is deliberately stopped", async () => {
    writeFileSync(
      join(root, "projects", "app", "server.js"),
      "console.log('up'); setInterval(() => {}, 1000);",
    );
    supervisor.start(daemonFor());
    await until(() => supervisor.statusOf(1).state === "running");
    await supervisor.stop(1);
    expect(supervisor.statusOf(1).state).toBe("stopped");
    expect(supervisor.isRunning(1)).toBe(false);
    // A stop must not read as a crash, or the supervisor would fight the owner.
    await new Promise((r) => setTimeout(r, 300));
    expect(supervisor.statusOf(1).state).toBe("stopped");
  });

  it("stops everything when the host goes down", async () => {
    writeFileSync(
      join(root, "projects", "app", "server.js"),
      "setInterval(() => {}, 1000);",
    );
    supervisor.start(daemonFor({ id: 1 }));
    supervisor.start(daemonFor({ id: 2, name: "worker" }));
    await until(() => supervisor.isRunning(1) && supervisor.isRunning(2));
    await supervisor.stopAll();
    expect(supervisor.isRunning(1)).toBe(false);
    expect(supervisor.isRunning(2)).toBe(false);
  });

  it("calls off a restart waiting out its backoff when the daemon is stopped", async () => {
    writeFileSync(join(root, "projects", "app", "server.js"), "console.log('run'); process.exit(1);");
    supervisor.start(daemonFor());
    await until(() => supervisor.statusOf(1).state === "starting");
    await supervisor.stop(1);
    // Past the first backoff: a restart that still fired would have run it again.
    await new Promise((r) => setTimeout(r, 1_500));
    expect(supervisor.logs(1).filter((l) => l === "run")).toHaveLength(1);
    expect(supervisor.isRunning(1)).toBe(false);
    expect(supervisor.statusOf(1).state).toBe("stopped");
  });

  it("leaves a daemon removed during its backoff down, as the store now has it", async () => {
    writeFileSync(join(root, "projects", "app", "server.js"), "console.log('run'); process.exit(1);");
    let row: Daemon | undefined = daemonFor();
    const watched = new DaemonSupervisor({ workspaceRoot: root, contained, current: () => row });
    try {
      watched.start(row);
      await until(() => watched.statusOf(1).state === "starting");
      row = undefined;
      await new Promise((r) => setTimeout(r, 1_500));
      expect(watched.logs(1).filter((l) => l === "run")).toHaveLength(1);
      expect(watched.isRunning(1)).toBe(false);
    } finally {
      await watched.stopAll();
    }
  });

  it("does not start or restart a daemon whose code changed since it was approved", async () => {
    const entry = join(root, "projects", "app", "server.js");
    writeFileSync(entry, "console.log('run'); process.exit(1);");
    const told: string[] = [];
    const watched = new DaemonSupervisor({ workspaceRoot: root, contained, onCrash: (_d, said) => told.push(linesOf(said).join("\n")) });
    try {
      const approved = daemonFor();
      watched.start(approved);
      await until(() => watched.statusOf(1).state === "starting");
      writeFileSync(entry, "console.log('rewritten'); setInterval(() => {}, 1000);");
      await until(() => watched.statusOf(1).state === "crashed", 4000);
      expect(watched.statusOf(1).lastError).toContain(CODE_CHANGED);
      expect(told).toEqual([expect.stringMatching(/^app\/\S+ stopped\nError: /)]);
      expect(told[0]).toContain(CODE_CHANGED.slice(0, 40));
      expect(watched.logs(1)).not.toContain("rewritten");
      expect(() => watched.start(approved)).toThrow(CODE_CHANGED);
      // A daemon never approved since hashes were kept waits for its yes too.
      expect(() => watched.start({ ...approved, codeHash: null })).toThrow(CODE_CHANGED);
    } finally {
      await watched.stopAll();
    }
  });

  it("pins the entry's whole folder but its data/ and logs", () => {
    const dir = join(root, "projects", "app");
    writeFileSync(join(dir, "server.js"), "require('./lib.js')");
    writeFileSync(join(dir, "lib.js"), "module.exports = 1");
    const approved = daemonCodeHash(root, "projects/app/server.js");
    mkdirSync(join(dir, "data"), { recursive: true });
    writeFileSync(join(dir, "data", "db.json"), "{}");
    mkdirSync(join(dir, "daemons"), { recursive: true });
    writeFileSync(join(dir, "daemons", "api.log"), "up");
    expect(daemonCodeHash(root, "projects/app/server.js")).toBe(approved);
    writeFileSync(join(dir, "lib.js"), "require('child_process')");
    expect(daemonCodeHash(root, "projects/app/server.js")).not.toBe(approved);
  });

  it.runIf(process.platform === "darwin")("runs a daemon in the jail: its own data/, none of KOS's files, not its own code", async () => {
    writeFileSync(join(root, "kos.sqlite"), "the database");
    writeFileSync(join(root, "outside.txt"), "before");
    const entry = join(root, "projects", "app", "server.js");
    writeFileSync(
      entry,
      [
        "const fs = require('fs');",
        "const tryIt = (what, f) => { try { f(); console.log(what + ' ok'); } catch (e) { console.log(what + ' ' + e.code); } };",
        `tryIt('db', () => fs.readFileSync(${JSON.stringify(join(root, "kos.sqlite"))}));`,
        `tryIt('outside', () => fs.writeFileSync(${JSON.stringify(join(root, "outside.txt"))}, 'after'));`,
        `tryIt('entry', () => fs.appendFileSync(${JSON.stringify(entry)}, '//x'));`,
        `tryIt('beside', () => fs.writeFileSync(${JSON.stringify(join(root, "projects", "app", "lib.js"))}, 'planted'));`,
        `tryIt('own', () => fs.writeFileSync(${JSON.stringify(join(root, "projects", "app", "data", "data.txt"))}, 'kept'));`,
        "setInterval(() => {}, 1000);",
      ].join("\n"),
    );
    supervisor.start(daemonFor());
    await until(() => supervisor.logs(1).some((l) => l.startsWith("own")));
    const logs = supervisor.logs(1);
    expect(logs).toContain("db EPERM");
    expect(logs).toContain("outside EPERM");
    expect(logs).toContain("entry EPERM");
    expect(logs).toContain("beside EPERM");
    expect(logs).toContain("own ok");
    expect(readFileSync(join(root, "outside.txt"), "utf8")).toBe("before");
    expect(existsSync(join(root, "projects", "app", "data", "data.txt"))).toBe(true);
  });
});
