import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import { Kernel } from "../kernel/kernel.js";
import { handleApiRequest } from "../kernel/server.js";
import type { ModelResponse } from "../models/types.js";
import { bubblewrap, natTool } from "../sandbox/bwrap.js";
import { SecretsRegistry } from "../secrets/secrets.js";

/**
 * A yes from the request a surface sends to the command it runs, with nothing
 * stood in for but the model: one from a row runs as the chat's Auto would
 * have run it, and the card's as any command the owner allowed. Skipped where
 * KOS's own jail does not hold.
 */

const jailed = process.platform === "darwin" || (bubblewrap() !== undefined && natTool() !== undefined);
const usage = { inputTokens: 0, outputTokens: 0 };

describe.runIf(jailed)("a yes for a command, from the press to the jail", () => {
  let base: string;
  let kernel: Kernel;
  let folder: string;
  let chat: string;
  /** The command the model asks for next. */
  let next = "";
  const model: Inference = {
    async generate(_task, req) {
      if (!next || JSON.stringify(req.messages.at(-1)).includes("tool_result")) return { content: [{ type: "text", text: "done" }], stopReason: "end_turn", usage, model: "stub" } satisfies ModelResponse;
      return { content: [{ type: "tool_use", id: "t1", name: "shell.run", input: { command: next } }], stopReason: "tool_use", usage, model: "stub" } satisfies ModelResponse;
    },
  };

  beforeAll(async () => {
    // Under the real home, as the owner's workspace is.
    const home = join(homedir(), ".kos-shell-test");
    mkdirSync(home, { recursive: true });
    base = mkdtempSync(join(home, "row-"));
    kernel = await Kernel.boot({ rootDir: base, secrets: new SecretsRegistry(), inference: model, chrome: { exists: () => false } });
    chat = kernel.ensureProjectConversation(kernel.manifest.createProject({ name: "Garden", type: "tracker" }).slug).id;
    folder = join(kernel.workspace.root, kernel.fileHome(chat).folder);
    mkdirSync(folder, { recursive: true });
    // A repository whose hook leaves a mark when it runs: Auto's jail keeps hooks out, an allowed command's does not.
    execFileSync("git", ["init", "-q"], { cwd: folder });
    // Its config names a program for its diffs, which leaves a mark too: only an allowed command's runs it.
    writeFileSync(join(folder, "kept.md"), "one\n");
    execFileSync("git", ["add", "kept.md"], { cwd: folder });
    execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@b.example", "commit", "-qm", "one"], { cwd: folder });
    writeFileSync(join(folder, "kept.md"), "two\n");
    writeFileSync(join(folder, ".git/differ"), "#!/bin/sh\necho EXTERNAL\n");
    chmodSync(join(folder, ".git/differ"), 0o755);
    execFileSync("git", ["config", "diff.external", join(folder, ".git/differ")], { cwd: folder });
    const hook = join(folder, ".git/hooks/post-index-change");
    mkdirSync(join(folder, ".git/hooks"), { recursive: true });
    writeFileSync(hook, "#!/bin/sh\ntouch hook-ran\n");
    chmodSync(hook, 0o755);
    for (const name of ["one.md", "two.md"]) writeFileSync(join(folder, name), name);
  });
  afterAll(() => {
    kernel.close();
    rmSync(base, { recursive: true, force: true });
  });

  /** The ask of a turn that would run a command, which waits for the owner. */
  const asked = async (command: string): Promise<number> => {
    next = command;
    void kernel.handleMessage("go on", { sessionId: chat, userId: kernel.profile.ownerId, owner: true });
    await vi.waitFor(() => expect(kernel.approvals.pending()).toHaveLength(1), { timeout: 10_000 });
    return kernel.approvals.pending()[0]!.id;
  };
  /** The turn that waited has run its command and ended. */
  const over = () => vi.waitFor(() => expect(kernel.isWorking(chat)).toBe(false), { timeout: 20_000 });
  const yes = async (id: number, from: string) => (await handleApiRequest(kernel, { method: "POST", path: "/api/approve", body: { id, keyed: false, from } })).body as { ok: boolean; refused?: string };
  const staged = (): string[] => execFileSync("git", ["diff", "--cached", "--name-only"], { cwd: folder, encoding: "utf8" }).trim().split("\n");
  const hookRan = (): boolean => existsSync(join(folder, "hook-ran"));

  it("runs a row's without the program the repository names for its diffs", { timeout: 60_000 }, async () => {
    expect(execFileSync("git", ["diff"], { cwd: folder, encoding: "utf8" })).toContain("EXTERNAL");
    const id = await asked("git diff > row.diff");
    expect(await yes(id, "row")).toMatchObject({ ok: true });
    await over();
    const said = readFileSync(join(folder, "row.diff"), "utf8");
    expect(said).not.toContain("EXTERNAL");
    expect(said).toContain("+two");
  });

  it("runs a row's without the repository's hooks, and the card's with them", { timeout: 60_000 }, async () => {
    const row = await asked("git add one.md");
    expect(await yes(row, "row")).toMatchObject({ ok: true });
    await over();
    expect([staged(), hookRan()]).toEqual([["one.md"], false]);

    const card = await asked("git add two.md");
    expect(await yes(card, "card")).toMatchObject({ ok: true });
    await over();
    expect([staged(), hookRan()]).toEqual([["one.md", "two.md"], true]);
  });

  it("does not take a row's for a file that came to be there as it waited", { timeout: 60_000 }, async () => {
    const id = await asked("echo hi > new.md");
    writeFileSync(join(folder, "new.md"), "kept");
    expect(await yes(id, "row")).toMatchObject({ ok: false, refused: "Not approved yet: overwrites “new.md”." });
    expect(readFileSync(join(folder, "new.md"), "utf8")).toBe("kept");
    expect(await yes(id, "card")).toMatchObject({ ok: true });
    await over();
    expect(readFileSync(join(folder, "new.md"), "utf8")).toBe("hi\n");
  });

  it("does not write over one that came between a row's yes and the run, which the card's own yes does", { timeout: 60_000 }, async () => {
    for (const [from, kept] of [["row", "kept"], ["card", "one.md"]] as const) {
      const file = join(folder, `late-${from}.md`);
      // Not echo: the card's yes above holds for more of it a short while.
      const id = await asked(`cat one.md > late-${from}.md`);
      // Judged and taken, its run not begun.
      const given = kernel.approve(id, undefined, { surface: "dashboard", ...(from === "row" ? { from } : {}) });
      writeFileSync(file, "kept");
      expect(await given).toMatchObject({ ok: true });
      await over();
      expect(readFileSync(file, "utf8"), from).toBe(kept);
    }
  });

  it("takes only the card's yes for one no turn waits on, and runs it though a file came meanwhile", { timeout: 60_000 }, async () => {
    next = "";
    const { id } = kernel.approvals.enqueue({ tool: "shell.run", args: { command: "echo hi > job.md" }, riskTier: "risky", conversationId: chat, waits: false, assessed: { beyond: null, reached: false, checkout: null } });
    expect(await yes(id, "row")).toMatchObject({ ok: false, refused: "Not approved yet: only the card shows the whole ask." });
    const given = kernel.approve(id, undefined, { surface: "dashboard" });
    writeFileSync(join(folder, "job.md"), "kept");
    expect(await given).toMatchObject({ ok: true });
    expect(readFileSync(join(folder, "job.md"), "utf8")).toBe("hi\n");
  });
});
