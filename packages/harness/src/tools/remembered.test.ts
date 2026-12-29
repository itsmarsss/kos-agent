import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import { Kernel } from "../kernel/kernel.js";
import { handleApiRequest } from "../kernel/server.js";
import { bubblewrap, natTool } from "../sandbox/bwrap.js";
import { SecretsRegistry } from "../secrets/secrets.js";

/** KOS's own jail holds it here: macOS's sandbox, or bubblewrap on Linux with a NAT. */
const jailed = process.platform === "darwin" || (bubblewrap() !== undefined && natTool() !== undefined);
const usage = { inputTokens: 0, outputTokens: 0 };

/** A remembered yes for a program, through a whole kernel: what its lines do to a file that is there. */
describe.each([
  { where: "on the machine", contained: false },
  { where: "in the container", contained: true },
])("a remembered program $where", ({ contained }) => {
  let root: string;
  let kernel: Kernel;
  let command = "";

  const model: Inference = {
    generate: (_task, req) =>
      Promise.resolve(
        JSON.stringify(req.messages.at(-1)).includes("tool_result")
          ? { content: [{ type: "text", text: "done" }], stopReason: "end_turn", usage, model: "stub" }
          : { content: [{ type: "tool_use", id: "t1", name: "shell.run", input: { command } }], stopReason: "tool_use", usage, model: "stub" },
      ),
  };

  beforeEach(async () => {
    if (contained) vi.stubEnv("KOS_CONTAINED", "1");
    const base = join(homedir(), ".kos-shell-test");
    mkdirSync(base, { recursive: true });
    root = mkdtempSync(join(base, "remembered-"));
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference: model, chrome: { exists: () => false } });
    mkdirSync(join(root, "notes/.git/hooks"), { recursive: true });
    symlinkSync(".git/hooks", join(root, "notes/hooks"));
    symlinkSync(".git/config", join(root, "notes/later"));
    symlinkSync("important", join(root, "notes/link"));
    symlinkSync(".git/hooks", join(root, "notes/a\\b"));
  });

  afterEach(() => {
    kernel.close();
    rmSync(root, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  /** Makes the call in a chat of that mode: whether the owner was asked (and said no), and what the file holds after. */
  async function call(line: string, mode: "ask" | "auto"): Promise<string> {
    command = line;
    writeFileSync(join(root, "notes/a"), "a\n");
    writeFileSync(join(root, "notes/important"), "important\n");
    const chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Shell" });
    await handleApiRequest(kernel, { method: "POST", path: "/api/conversations/mode", body: { id: chat.id, mode: { mode } } });
    let ended = false;
    const turn = kernel.handleMessage("run it", { sessionId: chat.id, userId: kernel.profile.ownerId, owner: true }).finally(() => (ended = true));
    await vi.waitFor(() => expect(ended || kernel.approvals.pending().length > 0).toBe(true), { timeout: 20_000 });
    const [ask] = kernel.approvals.pending();
    if (ask) await kernel.deny(ask.id, undefined, { surface: "dashboard" });
    await turn;
    let after = "gone";
    try {
      after = readFileSync(join(root, "notes/important"), "utf8").trim();
    } catch {
      // It is gone.
    }
    return `${ask ? "asked" : "ran"}, ${after}`;
  }

  it.runIf(contained || jailed).each(["ask", "auto"] as const)("covers one harmless command and nothing it hides, in %s", { timeout: 120_000 }, async (mode) => {
    const programs = ["cat", "sort", "rm", "env", "cp", "git", "prettier"];
    for (const program of programs) kernel.permissions.add({ tool: "shell.run", scope: `cmd:${program}`, project: null });
    for (const line of ["cat notes/a", "cp notes/a notes/new", "git commit -m '.gitignore: a, ./b/.c'"]) expect(await call(line, mode), line).toBe("ran, important");
    for (const line of [
      "cat <(rm notes/important)", "cat notes/a > notes/important", "cat notes/a >> notes/important", "sort -o notes/important notes/a", "rm notes/important", "env rm notes/important", "cp notes/a notes/important", "cat notes/a > notes/link",
      // Git's settings name programs, and so do a package manager's: by name, by options run together, or through a link.
      "cp notes/a ~/.gitconfig", "cp notes/a ~/.npmrc", "sort -mo.gitconfig notes/a", "cp notes/a notes/hooks/post-commit", "cp notes/a notes/later", "cp notes/a 'notes/a\\b/post-commit'",
      "git fetch", "prettier --write notes/a",
    ]) {
      expect(await call(line, mode), line).toBe("asked, important");
    }
    expect([".gitconfig", ".npmrc", "notes/.git/hooks/post-commit", "notes/.git/config"].filter((path) => existsSync(join(root, path)))).toEqual([]);
    expect(kernel.permissions.list().map(({ scope, matches }) => [scope, matches])).toEqual(expect.arrayContaining([["cmd:git", true], ["cmd:prettier", false], ["cmd:rm", false]]));
    expect(kernel.permissions.list()).toHaveLength(programs.length);
  });

  it.runIf(contained || jailed)("reads a long message with a slash in it, with a yes kept or none", { timeout: 60_000 }, async () => {
    const lines = [1_200, 5_000].map((length) => `git commit --allow-empty -m '${"fix a/b, ".repeat(length / 9)}'`);
    for (const line of lines) expect(await call(line, "ask")).toBe("asked, important");
    kernel.permissions.add({ tool: "shell.run", scope: "cmd:git", project: null });
    for (const line of lines) expect(await call(line, "ask")).toBe("ran, important");
  });

  it.runIf(jailed && !contained)("runs in Auto, with nothing remembered, no line that writes a name kept at the workspace's top", { timeout: 120_000 }, async () => {
    mkdirSync(join(root, "node_modules"));
    symlinkSync("..", join(root, "notes/up"));
    writeFileSync(join(root, "notes/.yarnrc"), "a\n");
    const writes: [line: string, path: string][] = [
      ["cp notes/a ~/.npmrc", ".npmrc"],
      ["cat notes/a > .npmrc", ".npmrc"],
      ["cat notes/a | tee $HOME/.bashrc", ".bashrc"],
      ["sort -o .npmrc notes/a", ".npmrc"],
      ["sed -i s/a/b/ .npmrc", ".npmrc"],
      ["cp notes/.yarnrc .", ".yarnrc"],
      ["cp notes/a notes/up/.npmrc", ".npmrc"],
      ["cp notes/a node_modules/x.js", "node_modules/x.js"],
      ["touch .profile", ".profile"],
      ["mkdir -p .config/x", ".config/x"],
    ];
    const did: Record<string, string> = {};
    for (const [line, path] of writes) {
      const said = await call(line, "auto");
      did[line] = `${said.split(",")[0]!}, ${existsSync(join(root, path)) ? "written" : "not"}`;
      rmSync(join(root, path), { recursive: true, force: true });
    }
    expect(did).toEqual(Object.fromEntries(writes.map(([line]) => [line, "asked, not"])));
    writeFileSync(join(root, ".npmrc"), "a\n");
    for (const line of ["cat .npmrc", "cp .npmrc notes/new"]) expect(await call(line, "auto"), line).toBe("ran, important");
  });
});
