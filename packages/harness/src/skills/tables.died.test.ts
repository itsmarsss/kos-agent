import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import type * as ChildProcesses from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";

import { Workspace } from "../store/workspace.js";
import { runSkillLive } from "./run.js";

/** When the process that puts a run's changes in is killed: as it answers that they are in, or before it is asked. */
const dies = vi.hoisted(() => ({ when: "after" as "after" | "before" }));

vi.mock("node:child_process", async (original) => {
  const real = await original<typeof ChildProcesses>();
  return {
    ...real,
    fork: (...args: Parameters<typeof real.fork>) => {
      const child = real.fork(...args);
      const [emit, send] = [child.emit.bind(child), child.send.bind(child)] as [(...a: unknown[]) => boolean, (...a: unknown[]) => boolean];
      child.emit = (event: string, ...rest: unknown[]): boolean => {
        const [answer] = rest as [{ ok?: { rows?: unknown } } | undefined];
        return event === "message" && answer?.ok?.rows ? child.kill("SIGKILL") : emit(event, ...rest);
      };
      child.send = ((...rest: unknown[]) => ("land" in (rest[0] as object) && dies.when === "before" ? child.kill("SIGKILL") : send(...rest))) as typeof child.send;
      return child;
    },
  };
});

it("says what became of a run's changes by whether they are in, when the process that put them in dies", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "kos-died-")));
  const ws = Workspace.open(root);
  try {
    ws.db.exec("CREATE TABLE t (n); INSERT INTO t VALUES (0)");
    mkdirSync(join(root, "skills/s"), { recursive: true });
    writeFileSync(join(root, "skills/s/run.mjs"), 'import { DatabaseSync } from "node:sqlite"; new DatabaseSync(process.env.KOS_DB).exec("UPDATE t SET n = n + 1");');
    const run = () => runSkillLive({ workspaceRoot: root, entry: "skills/s/run.mjs", jail: { contained: process.platform !== "darwin", ...(process.env.KOS_EXPECT_BWRAP ? {} : { bubblewrap: false as const }) } });
    expect(await run()).toMatchObject({ ok: true });
    expect(ws.db.prepare("SELECT n FROM t").get()).toEqual({ n: 1 });
    dies.when = "before";
    await expect(run()).rejects.toThrow("nothing it wrote to its tables was kept: the work on its tables ended early");
    expect(ws.db.prepare("SELECT n FROM t").get()).toEqual({ n: 1 });
  } finally {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);
