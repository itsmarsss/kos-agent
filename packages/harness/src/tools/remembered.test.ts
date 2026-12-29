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

  it.runIf(contained || jailed).each(["ask", "auto"] as const)("covers one plain command and nothing it hides, in %s", { timeout: 120_000 }, async (mode) => {
    for (const program of ["cat", "sort", "rm", "env", "cp", "git", "prettier"]) kernel.permissions.add({ tool: "shell.run", scope: `cmd:${program}`, project: null });
    const lines = ["cat notes/a", "cp notes/a notes/new", "cat <(rm notes/important)", "cat notes/a > notes/important", "cat notes/a >> notes/important", "sort -o notes/important notes/a", "rm notes/important", "env rm notes/important", "cp notes/a notes/important"];
    const did: Record<string, string> = {};
    for (const line of lines) did[line] = await call(line, mode);
    expect(did).toEqual(Object.fromEntries(lines.map((line, i) => [line, i < 2 ? "ran, important" : "asked, important"])));
    // Git's settings name programs, and so do a package manager's: no kept yes writes one, by its name or through a link.
    for (const [line, path] of [
      ["cp notes/a ~/.gitconfig", ".gitconfig"],
      ["sort -o ~/.gitconfig notes/a", ".gitconfig"],
      ["cp notes/a notes/hooks/post-commit", "notes/.git/hooks/post-commit"],
      ["cp notes/a notes/later", "notes/.git/config"],
    ] as const) {
      const said = await call(line, mode);
      if (mode === "ask") expect(said, line).toBe("asked, important");
      expect(existsSync(join(root, path)), line).toBe(false);
    }
    if (mode === "ask") expect(await call("cp notes/a ~/.npmrc", mode)).toBe("asked, important");
    for (const line of ["git commit -m 'one: a, .b'", "prettier --write notes/a"]) expect(await call(line, mode), line).toBe("ran, important");
    for (const line of ["prettier --write notes/hooks/x", "prettier --write notes/.git/config", "git fetch"]) expect(await call(line, mode), line).toBe("asked, important");
    expect(kernel.permissions.list()).toHaveLength(7);
  });
});
