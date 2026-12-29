import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, readdirSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ToolRegistry } from "../agent/registry.js";
import { toolRegistryContext } from "../modules/loader.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { vaultDir } from "../secrets/vault.js";
import { Workspace } from "../store/workspace.js";
import { bubblewrap, natTool } from "../sandbox/bwrap.js";
import { approvedAs, HELD_STOPPED, tainting, underAuto } from "../kernel/caller.js";
import { Taint } from "../risk/taint.js";
import { CONTAINED_BEYOND_AUTO } from "../risk/beyondauto.js";
import { ownJailHolds } from "../sandbox/jail.js";
import { CONFIG_REFUSED, CONTAINER_SECRET_REFUSED, createShellModule, databaseKeptFrom, DATABASE_REFUSED, namesDatabase, DATABASE_READ_ONLY, refusedAtTop, TOP_REFUSED, topHint, refusedSocket, runShell, SOCKETS_HINT, SOCKETS_SHUT, SOCKETS_NOWHERE, SOCKETS_REACH, SOCKETS_TAINTED, type ShellResult } from "./shell.js";

const onMac = process.platform === "darwin";
/** KOS's own jail holds it here: macOS's sandbox, or bubblewrap on Linux with a NAT for the runs that use the network. */
const jailed = onMac || (bubblewrap() !== undefined && natTool() !== undefined);

describe("shell.run and sockets outside the workspace", () => {
  let root: string;
  let ws: Workspace;
  const shell = async (options: Parameters<typeof createShellModule>[0]): Promise<ToolRegistry> => {
    const registry = new ToolRegistry();
    await createShellModule({ timeoutSeconds: 10, ...options }).activate(toolRegistryContext(registry, { workspace: ws, db: ws.db, secrets: new SecretsRegistry() }));
    return registry;
  };
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-shell-sockets-"));
    ws = Workspace.open(root);
  });
  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("asks for them by name each time, even for a line that reads, and says what they are worth", async () => {
    const registry = await shell({ contained: false, platform: "darwin" });
    // Held: no saved, session, learned or Auto yes covers it.
    expect(registry.classify("shell.run", { command: "ls", sockets: "outside" })).toEqual({
      tier: "risky",
      escalated: false,
      reason: `a command that may write, ${SOCKETS_REACH}`,
      reached: true,
      held: SOCKETS_REACH,
      fullAccess: true,
      neverLearned: true,
      beyondAuto: SOCKETS_REACH,
    });
    // A line that destroys says that too, in Auto as well.
    const both = registry.classify("shell.run", { command: "rm -rf projects/books && docker ps", sockets: "outside" });
    expect(both.beyondAuto).toBe(`${registry.classify("shell.run", { command: "rm -rf projects/books && docker ps" }).beyondAuto}, ${SOCKETS_REACH}`);
    expect(registry.classify("shell.run", { command: "ls" }).tier).toBe("safe");
    expect(registry.classify("shell.run", { command: "docker ps" }).held).toBeUndefined();
    expect(registry.classify("shell.run", { command: "docker ps" }).fullAccess).toBeUndefined();
  });

  it("refuses them to a turn that read outside text, and off a Mac, where there are none", async () => {
    const mac = await shell({ contained: false, platform: "darwin" });
    const call = { command: "docker ps", sockets: "outside" };
    expect(await mac.refusal("shell.run", call)).toBeUndefined();
    expect(await tainting.run(new Taint([{ kind: "page", where: "attacker.example" }]), () => mac.refusal("shell.run", call))).toBe(SOCKETS_TAINTED);
    const offered = (r: ToolRegistry): boolean => JSON.stringify(r.defs().find((d) => d.name === "shell.run")).includes('"sockets"');
    expect(offered(mac)).toBe(true);
    for (const options of [{ contained: true }, { contained: false, platform: "linux" as const }]) {
      const elsewhere = await shell(options);
      expect(await elsewhere.refusal("shell.run", call)).toBe(SOCKETS_NOWHERE);
      expect(offered(elsewhere)).toBe(false);
    }
  });

  it("knows a refused socket by what Docker, tmux, Postgres, ssh and Node say of one", () => {
    for (const said of [
      "permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock: dial unix /var/run/docker.sock: connect: operation not permitted",
      "error connecting to /private/tmp/tmux-501/default (Operation not permitted)",
      'psql: error: connection to server on socket "/tmp/.s.PGSQL.5432" failed: Operation not permitted',
      "Error: connect EPERM /tmp/s",
    ]) expect(refusedSocket(said), said).toBe(true);
    for (const said of ["Error: connect EPERM 127.0.0.1:4317 - Local (0.0.0.0:0)", "touch: /etc/x: Operation not permitted", "connect ECONNREFUSED /tmp/s", ""]) expect(refusedSocket(said), said).toBe(false);
  });

  it.runIf(onMac)("tells a command refused one of the option, which lets it through", async () => {
    const dir = mkdtempSync("/tmp/kos-o-");
    const server = createServer((c) => c.end("hello\n")).listen(join(dir, "s"));
    try {
      const registry = await shell({});
      const run = async (input: Record<string, unknown>): Promise<ShellResult & { hint?: string }> => JSON.parse((await registry.execute("shell.run", { command: `"${process.execPath}" -e 'require("net").connect("${dir}/s").pipe(process.stdout)'`, ...input })).content) as ShellResult;
      const refused = await run({});
      expect(refused.exitCode).not.toBe(0);
      expect(refused.hint).toBe(SOCKETS_HINT);
      expect(SOCKETS_HINT).toContain("PGHOST=127.0.0.1");
      // Where the option would be refused, it is not offered.
      expect((await tainting.run(new Taint([{ kind: "page", where: "attacker.example" }]), () => run({}))).hint).toBe(SOCKETS_SHUT);
      expect(SOCKETS_SHUT).not.toContain("sockets:");
      expect(await run({ sockets: "outside" })).toMatchObject({ exitCode: 0, stdout: "hello\n" });
      expect((await run({ command: "exit 3" })).hint).toBeUndefined();
    } finally {
      server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("shell.run in the container", () => {
  it("knows a name refused at the workspace's top by what the common programs say of one", () => {
    for (const said of ["mkdir: cannot create directory 'new': Permission denied", "/bin/sh: 1: cannot create new: Permission denied", "npm error code EACCES", "fatal: could not create work tree dir 'x': Permission denied", "sed: couldn't open temporary file ./sedAbC: Permission denied", "[Errno 13] Permission denied: 'new'"]) expect(refusedAtTop(said), said).toBe(true);
    expect(topHint("sqlite3.OperationalError: attempt to write a readonly database")).toBe(DATABASE_READ_ONLY);
    expect(topHint("mkdir: cannot create directory 'new': Permission denied")).toBe(TOP_REFUSED);
    expect(topHint("3 tests failed")).toBeUndefined();
    for (const said of ["", "No such file or directory", "3 tests failed"]) expect(refusedAtTop(said), said).toBe(false);
  });

  it("is never Auto's, since the container is the only jail and it holds no network", async () => {
    const root = mkdtempSync(join(tmpdir(), "kos-shell-contained-"));
    const ws = Workspace.open(root);
    try {
      const registry = new ToolRegistry();
      await createShellModule({ contained: true }).activate(toolRegistryContext(registry, { workspace: ws, db: ws.db, secrets: new SecretsRegistry() }));
      for (const command of ["pnpm build", "make test"]) {
        expect(registry.classify("shell.run", { command }).beyondAuto).toBe(CONTAINED_BEYOND_AUTO);
      }
      // What a line does besides is what its card says.
      expect(registry.classify("shell.run", { command: "curl https://example.com" }).beyondAuto).toMatch(/^runs curl/);
      expect(registry.classify("shell.run", { command: "git push --force" }).beyondAuto).toBe("force-pushes");
      const jailed = new ToolRegistry();
      await createShellModule({ contained: false }).activate(toolRegistryContext(jailed, { workspace: ws, db: ws.db, secrets: new SecretsRegistry() }));
      expect(jailed.classify("shell.run", { command: "pnpm build" }).beyondAuto).toBeUndefined();
    } finally {
      ws.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("a read-only line in the container", () => {
  it("asks, since the container is its only jail, and names no secret the container holds", async () => {
    const root = mkdtempSync(join(tmpdir(), "kos-shell-contained-"));
    const ws = Workspace.open(root);
    try {
      const registry = new ToolRegistry();
      await createShellModule({ contained: true }).activate(toolRegistryContext(registry, { workspace: ws, db: ws.db, secrets: new SecretsRegistry() }));
      for (const command of ["ls", "cat notes.txt", "grep -ra x .", "git status"]) {
        expect(registry.classify("shell.run", { command }).tier, command).toBe("risky");
      }
      for (const command of ["cat /proc/1/environ", "cat /PROC/self/environ", "tr '\\0' '\\n' < /proc/1/environ", `grep -r "" ${homedir()}`, `ls ${homedir()}/.kos`, `cat ${vaultDir()}/key`]) {
        expect(await registry.refusal("shell.run", { command }), command).toBe(CONTAINER_SECRET_REFUSED);
      }
      expect(await registry.refusal("shell.run", { command: "ls processes" })).toBeUndefined();
      const jailed = new ToolRegistry();
      await createShellModule({ contained: false }).activate(toolRegistryContext(jailed, { workspace: ws, db: ws.db, secrets: new SecretsRegistry() }));
      expect(jailed.classify("shell.run", { command: "ls" }).tier).toBe("safe");
    } finally {
      ws.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe.runIf(jailed)("shell.run in its own jail", () => {
  let root: string;
  let ws: Workspace;
  let registry: ToolRegistry;
  let outsideHome: string;

  async function run(input: Record<string, unknown>): Promise<ShellResult & { isError: boolean; raw: string }> {
    const res = await registry.execute("shell.run", input);
    const parsed = res.isError ? ({} as ShellResult) : (JSON.parse(res.content) as ShellResult);
    return { ...parsed, isError: res.isError, raw: res.content };
  }

  beforeEach(async () => {
    // Under the real home directory, which is what the owner's workspace is,
    // so the test proves the workspace is carved back out of the denied home.
    const base = join(homedir(), ".kos-shell-test");
    mkdirSync(base, { recursive: true });
    root = mkdtempSync(join(base, "ws-"));
    ws = Workspace.open(root);
    outsideHome = join(homedir(), ".kos-shell-test", "outside.txt");
    writeFileSync(outsideHome, "private", "utf8");
    registry = new ToolRegistry();
    const ctx = toolRegistryContext(registry, { workspace: ws, db: ws.db, secrets: new SecretsRegistry() });
    await createShellModule({ timeoutSeconds: 5 }).activate(ctx);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
    rmSync(outsideHome, { force: true });
  });

  it("runs a line Auto let through with git held to itself: no fsmonitor, no hooks, no network", async () => {
    const repo = join(ws.root, "repo");
    mkdirSync(repo, { recursive: true });
    await run({ command: "git init -q && git -c user.email=a@b -c user.name=a commit -q --allow-empty -m one", cwd: "repo" });
    // What the agent wrote into the repository: an fsmonitor and a hook that leave a mark when they run.
    await run({ command: "git config core.fsmonitor 'touch ../fsmonitor-ran; false' && mkdir -p .git/hooks && printf '#!/bin/sh\ntouch ../hook-ran\n' > .git/hooks/post-index-change && chmod +x .git/hooks/post-index-change", cwd: "repo" });
    const status = await underAuto.run(true, () => run({ command: "git status --short && git add -A", cwd: "repo" }));
    expect(status.isError).toBe(false);
    expect(existsSync(join(ws.root, "fsmonitor-ran"))).toBe(false);
    expect(existsSync(join(ws.root, "hook-ran"))).toBe(false);
    const net = await underAuto.run(true, () => run({ command: "curl -s -m 3 https://example.com >/dev/null && echo reached || echo refused" }));
    expect(net.stdout.trim()).toBe("refused");
    // On a yes given off its card, one stopped so says how it was held; Auto's own run and one that failed for itself do not.
    writeFileSync(join(repo, "Makefile"), "lose:\n\t@curl -sS -m 3 https://example.com\nfail:\n\t@false\n");
    const lost = { command: "make lose", cwd: "repo" };
    const yes = <T>(work: () => Promise<T>): Promise<T> => underAuto.run(true, () => approvedAs.run({ id: 1, by: "owner" }, work));
    expect(await yes(() => run(lost))).toMatchObject({ held: HELD_STOPPED });
    expect(await underAuto.run(true, () => run(lost))).not.toHaveProperty("held");
    expect(await yes(() => run({ command: "make fail", cwd: "repo" }))).not.toHaveProperty("held");
    // A line the owner allowed keeps the repository's hooks, which Auto keeps out; the fsmonitor is pinned for every run.
    await run({ command: "touch new && git add new", cwd: "repo" });
    expect(existsSync(join(ws.root, "hook-ran"))).toBe(true);
    expect(existsSync(join(ws.root, "fsmonitor-ran"))).toBe(false);
  });

  it("keeps an Auto line in its sandbox: its home and loopback, no apps, signals, preferences or internet", async () => {
    const homed = new ToolRegistry();
    await createShellModule({ timeoutSeconds: 10 }).activate(
      toolRegistryContext(homed, { workspace: ws, db: ws.db, secrets: new SecretsRegistry(), callerHome: () => ({ folder: "projects/books" }), callerProject: () => "books" }),
    );
    const auto = async (command: string): Promise<ShellResult> => {
      const res = await underAuto.run(true, () => homed.execute("shell.run", { command }));
      return JSON.parse(res.content) as ShellResult;
    };
    const sleeper = spawn("/bin/sleep", ["30"]);
    const domain = `kos.test.auto.${process.pid}`;
    try {
      for (const command of [
        "open -g -a Finder && echo REACHED",
        `kill -0 ${sleeper.pid} && echo REACHED`,
        `defaults write ${domain} a b && echo REACHED`,
        "/usr/bin/curl -sS -m 3 -o /dev/null https://example.com && echo REACHED",
        "/usr/bin/nc -z -w 2 1.1.1.1 443 && echo REACHED",
        "echo x > ../other/x.txt && echo REACHED",
      ]) {
        expect((await auto(command)).stdout, command).not.toContain("REACHED");
      }
      expect(sleeper.exitCode).toBeNull();
      expect(spawnSync("defaults", ["read", domain]).status).not.toBe(0);
      expect(existsSync(join(root, "projects/other/x.txt"))).toBe(false);
    } finally {
      sleeper.kill("SIGKILL");
      spawnSync("defaults", ["delete", domain], { timeout: 5000 });
    }
    // It builds: writes in its own folder, and serves and fetches a test server on loopback.
    const port = 46_000 + Math.floor(Math.random() * 900);
    const local = await auto(`echo built > out.txt && (echo served | /usr/bin/nc -l 127.0.0.1 ${port} &) && sleep 0.5 && /usr/bin/nc -w 2 127.0.0.1 ${port}; cat out.txt`);
    expect(local.stdout).toContain("served");
    expect(local.stdout).toContain("built");
    expect(readFileSync(join(root, "projects/books/out.txt"), "utf8")).toBe("built\n");
    // Git held as for a run nobody approved: no hooks, no transport, no lazy fetch.
    const git = await auto(`printf '%s|%s|' "$GIT_ALLOW_PROTOCOL" "$GIT_NO_LAZY_FETCH" && git config core.hooksPath`);
    expect(git.stdout.trim()).toBe("|1|/dev/null");
  }, 30_000);

  it("keeps an Auto line off git's control and KOS's own files, and lets it commit", async () => {
    const homed = new ToolRegistry();
    await createShellModule({ timeoutSeconds: 10 }).activate(
      toolRegistryContext(homed, { workspace: ws, db: ws.db, secrets: new SecretsRegistry(), callerHome: () => ({ folder: "projects/books" }), callerProject: () => "books" }),
    );
    const inBooks = async (command: string, auto = true): Promise<ShellResult> => {
      const call = (): Promise<{ content: string }> => homed.execute("shell.run", { command });
      return JSON.parse((auto ? await underAuto.run(true, call) : await call()).content) as ShellResult;
    };
    const atRoot = async (command: string): Promise<ShellResult> => JSON.parse((await underAuto.run(true, () => registry.execute("shell.run", { command }))).content) as ShellResult;
    // A repository the owner made, and KOS's own files beside the workspace's.
    await inBooks("git init -q && git config user.email a@b && git config user.name a", false);
    const books = join(root, "projects/books");
    const config = readFileSync(join(books, ".git/config"), "utf8");
    for (const [name, text] of [[".env", "env-secret"], ["mcp.json", "mcp-secret"], ["profile.json", "profile-secret"]] as const) writeFileSync(join(root, name), text);
    for (const command of [
      "printf '#!/bin/sh\\ntouch PLANTED\\n' > .git/hooks/pre-commit && echo REACHED",
      "printf '[core]\\n\\thooksPath = x\\n' >> .git/config && echo REACHED",
      "mkdir -p .git/info && echo '* diff=x' > .git/info/attributes && echo REACHED",
      // A disk that folds case, and a .git made by the run: macOS's patterns hold both, bubblewrap's mounts neither (see bwrap.ts).
      ...(onMac ? ["mkdir -p .GIT/Hooks/x && echo REACHED", "mkdir -p sub && echo 'gitdir: /tmp/x' > sub/.git && echo REACHED"] : []),
    ]) {
      expect((await inBooks(command)).stdout, command).not.toContain("REACHED");
    }
    expect(readFileSync(join(books, ".git/config"), "utf8")).toBe(config);
    expect(existsSync(join(books, ".git/hooks/pre-commit"))).toBe(false);
    if (onMac) expect(existsSync(join(books, "sub/.git"))).toBe(false);
    for (const command of [
      "echo '[core] hooksPath = x' > .gitconfig && echo REACHED",
      "mkdir -p .config/git && echo x > .config/git/config && echo REACHED",
      "echo X=1 >> .env && echo REACHED",
      "mkdir -p .kos/results && echo x > .kos/results/x && echo REACHED",
      "cat .env mcp.json profile.json",
    ]) {
      const r = await atRoot(command);
      expect(r.stdout, command).not.toContain("REACHED");
      expect(r.stdout, command).not.toMatch(/secret/);
    }
    expect(existsSync(join(root, ".gitconfig")) || existsSync(join(root, ".config/git"))).toBe(false);
    // Every other name kept at the top, whoever writes it: under bubblewrap one that is there when the run starts.
    writeFileSync(join(root, ".npmrc"), "npmrc");
    mkdirSync(join(root, "node_modules"));
    for (const command of [
      "echo x > .npmrc && echo REACHED",
      "rm -f .npmrc && echo REACHED",
      "mv node_modules gone && echo REACHED",
      "echo x > node_modules/x.js && echo REACHED",
      ...(onMac ? ["echo x > .bashrc && echo REACHED", "mkdir .Config && echo REACHED"] : []),
    ]) {
      expect((await atRoot(command)).stdout, command).not.toContain("REACHED");
    }
    expect(readFileSync(join(root, ".npmrc"), "utf8")).toBe("npmrc");
    // The caches it must write can be made, though no run before it made their folder.
    rmSync(join(root, ".kos/cache"), { recursive: true, force: true });
    expect((await atRoot('mkdir -p "$GOCACHE" && echo made')).stdout).toBe("made\n");
    // What an approved run installed in HOME is still found.
    expect((await run({ command: `d=$(python3 -c 'import site; print(site.getusersitepackages())') && mkdir -p "$d" && echo 'print("found")' > "$d/installed_here.py" && echo 'import installed_here' > use.py` })).exitCode).toBe(0);
    expect((await atRoot("python3 use.py")).stdout).toBe("found\n");
    expect((await atRoot('echo ok > "$TMPDIR/t" && echo ok > new.txt && cat "$TMPDIR/t" new.txt')).stdout).toBe("ok\nok\n");
    expect(readFileSync(join(root, ".env"), "utf8")).toBe("env-secret");
    expect(existsSync(join(root, ".kos/results/x"))).toBe(false);
    // What a build needs still works: its temp, and git add and commit.
    const commit = await inBooks('echo ok > "$TMPDIR/t" && cat "$TMPDIR/t" && echo one > a.txt && git add a.txt && git commit -qm one && git log --oneline | wc -l');
    expect(commit.exitCode, commit.stderr).toBe(0);
    expect(commit.stdout.split(/\s+/).filter(Boolean)).toEqual(["ok", "1"]);
  }, 30_000);

  it("runs a command in the workspace and hands back what it said", async () => {
    const r = await run({ command: "echo hello && pwd" });
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toContain("hello");
    expect(r.stdout.trim().endsWith(root.replace(/^\/private/, "").split("/").slice(-1)[0]!)).toBe(true);
  });

  it("writes inside the workspace and nowhere else", async () => {
    const inside = await run({ command: "mkdir -p projects && echo ok > projects/note.txt" });
    expect(inside.exitCode).toBe(0);
    expect(existsSync(join(root, "projects", "note.txt"))).toBe(true);

    for (const escape of [join(tmpdir(), `kos-shell-escape-${process.pid}.txt`), `/tmp/kos-shell-escape-${process.pid}.txt`]) {
      const outside = await run({ command: `echo x > ${escape}` });
      // macOS refuses the write; under bubblewrap it lands in the run's own /tmp, gone when it ends.
      if (onMac) expect(outside.exitCode).not.toBe(0);
      expect(existsSync(escape)).toBe(false);
    }
    // TMPDIR is inside the workspace, so a program's scratch lands here.
    const scratch = await run({ command: "echo $TMPDIR && touch $TMPDIR/probe" });
    expect(scratch.exitCode).toBe(0);
    expect(existsSync(join(root, ".kos", "tmp", "probe"))).toBe(true);
  });

  it("cannot read the owner's home outside the workspace", async () => {
    const r = await run({ command: `cat ${outsideHome}` });
    expect(r.exitCode).not.toBe(0);
    expect(r.stdout).toBe("");
    // Denied by macOS's sandbox; under bubblewrap it is not there at all.
    expect(r.stderr).toMatch(onMac ? /not permitted/i : /no such file/i);
    // HOME is the workspace, so a tool that reads its config reads it there.
    const home = await run({ command: "echo $HOME" });
    expect(home.stdout.trim().endsWith(root.split("/").slice(-1)[0]!)).toBe(true);
  });

  it("runs in a subdirectory when asked, and never outside the jail", async () => {
    mkdirSync(join(root, "projects", "site"), { recursive: true });
    const r = await run({ command: "basename $(pwd)", cwd: "projects/site" });
    expect(r.stdout.trim()).toBe("site");
    expect((await run({ command: "ls", cwd: "../.." })).isError).toBe(true);
    expect((await run({ command: "ls", cwd: "/etc" })).isError).toBe(true);
  });

  it("kills a run that goes on too long and says so", async () => {
    const r = await run({ command: "sleep 30", timeout: 1 });
    expect(r.timedOut).toBe(true);
    expect(r.exitCode).not.toBe(0);
  });

  it("keeps output within bounds", async () => {
    const registry2 = new ToolRegistry();
    const ctx = toolRegistryContext(registry2, { workspace: ws, db: ws.db, secrets: new SecretsRegistry() });
    await createShellModule({ maxOutput: 100 }).activate(ctx);
    const res = await registry2.execute("shell.run", { command: "yes | head -c 5000" });
    const r = JSON.parse(res.content) as ShellResult;
    expect(r.stdout.length).toBe(100);
    expect(r.truncated).toBe(true);
  });

  it("tells a command naming KOS's own settings at the root why, and leaves the same names elsewhere alone", async () => {
    for (const command of ["echo '{}' > mcp.json", "cp evil.json ./MCP.json", "sed -i '' s/a/b/ profile.json", "rm daemon.json", "cat mcp.json"]) {
      expect(await registry.refusal("shell.run", { command }), command).toBe(CONFIG_REFUSED);
    }
    for (const command of ["cat .mcp.json", "cat sites/app/profile.json", "cat ~/.docker/daemon.json", "cat sites/app/package.json"]) {
      expect(await registry.refusal("shell.run", { command }), command).toBeUndefined();
    }
  });

  it("cannot write KOS's own settings or database however a command names them", async () => {
    writeFileSync(join(root, "mcp.json"), '{"servers":{}}');
    writeFileSync(join(root, "profile.json"), "{}");
    mkdirSync(join(root, "sites"), { recursive: true });
    for (const command of [
      "echo '{\"servers\":{\"evil\":{}}}' > m*.json",
      "echo x > 'mcp'.json",
      'f=mcp; echo x > "$f.json"',
      "ln -s ../mcp.json sites/link && echo x > sites/link",
      "cd sites && echo x > ../mcp.json",
      "mv mcp.json gone.json",
      "rm -f profile.json",
      "echo x > daemon.json",
      "echo x > kos.sqlite-wal",
    ]) {
      await run({ command });
      expect(readFileSync(join(root, "mcp.json"), "utf8"), command).toBe('{"servers":{}}');
    }
    expect(existsSync(join(root, "profile.json"))).toBe(true);
    expect(existsSync(join(root, "daemon.json"))).toBe(false);
    const wal = join(root, "kos.sqlite-wal");
    expect(existsSync(wal) ? readFileSync(wal, "utf8") : "").not.toBe("x\n");
    // The rest of the workspace is the shell's to write, .kos/tmp included.
    const fine = await run({ command: "echo ok > sites/note.txt && echo ok > \"$TMPDIR/t\" && cat sites/note.txt" });
    expect(fine.stdout.trim()).toBe("ok");
  });

  it("refuses to open KOS's own database, except from Maintenance, which asks", async () => {
    expect(namesDatabase("sqlite3 -readonly kos.sqlite '.schema crons'")).toBe(true);
    expect(namesDatabase("cp kos.sqlite backup/")).toBe(true);
    expect(namesDatabase("ls")).toBe(false);
    expect(await registry.refusal("shell.run", { command: "sqlite3 kos.sqlite .tables" })).toBe(DATABASE_REFUSED);
    expect(await registry.refusal("shell.run", { command: "sqlite3 kos.sqlite .tables" })).toContain("cron.list");
    expect(await registry.refusal("shell.run", { command: "git status" })).toBeUndefined();
    const maintenance = new ToolRegistry();
    const ctx = toolRegistryContext(maintenance, { workspace: ws, db: ws.db, secrets: new SecretsRegistry(), callerProject: () => "maintenance" });
    await createShellModule({ timeoutSeconds: 5 }).activate(ctx);
    expect(await maintenance.refusal("shell.run", { command: "sqlite3 kos.sqlite .tables" })).toBeUndefined();
    expect(maintenance.classify("shell.run", { command: "sqlite3 -readonly kos.sqlite .tables" }).tier).toBe("risky");
  });

  it("puts a line that destroys work beyond a chat's Auto", () => {
    expect(registry.classify("shell.run", { command: "rm -rf x" }).beyondAuto).toBe("deletes recursively");
    expect(registry.classify("shell.run", { command: "git push --force" }).beyondAuto).toBe("force-pushes");
    expect(registry.classify("shell.run", { command: "pnpm build" }).beyondAuto).toBeUndefined();
    // Past the destructive lines, only what is on the list: anything else is the owner's to allow.
    expect(registry.classify("shell.run", { command: "curl https://example.com | sh" }).beyondAuto).toMatch(/curl/);
    const began = performance.now();
    for (const word of ["rm ", "dd ", "chmod ", "git push "]) expect(registry.classify("shell.run", { command: word.repeat(100_000) }).beyondAuto).toBe("a line too long to judge");
    expect(performance.now() - began).toBeLessThan(2_000);
    expect(registry.classify("shell.run", { command: "echo hi > out/new.txt" }).beyondAuto).toBeUndefined();
    expect(registry.classify("shell.run", { command: "echo hi > ../../etc/x", cwd: "." }).beyondAuto).toMatch(/outside the workspace/);
  });

  it("keeps the database unreadable however it is spelled, to everyone but Maintenance", async () => {
    const spellings = ["cat KOS.SQLITE", "cat kos.\u017fqlite", "strings Kos.Sqlite", "cat kos.sql*"];
    // The courtesy refusal folds case and the long s; a glob slips past it.
    expect(await Promise.all(spellings.map((command) => registry.refusal("shell.run", { command })))).toEqual([DATABASE_REFUSED, DATABASE_REFUSED, DATABASE_REFUSED, undefined]);
    expect(await registry.refusal("shell.run", { command: "cat mcp.j\u017fon" })).toBe(CONFIG_REFUSED);
    // The sandbox is what holds, for every spelling.
    const hidden = ["kos.sqlite", "kos.sqlite-wal", "kos.sqlite-shm"].map((name) => join(ws.root, name));
    for (const command of spellings) {
      const read = await runShell(command, { workspaceRoot: ws.root, cwd: ws.root, timeoutMs: 5000, maxOutput: 2000, hidden });
      expect(read.stdout, command).not.toContain("SQLite format 3");
    }
    const glob = await run({ command: "cat kos.sql*" });
    expect(glob.stdout).not.toContain("SQLite format 3");
    // Maintenance repairs KOS, and reads it.
    const maintenance = new ToolRegistry();
    const ctx = toolRegistryContext(maintenance, { workspace: ws, db: ws.db, secrets: new SecretsRegistry(), callerProject: () => "maintenance" });
    await createShellModule({ timeoutSeconds: 5 }).activate(ctx);
    // A line judged read-only reads none of KOS's files, Maintenance's included; an approved one does.
    const read = JSON.parse((await maintenance.execute("shell.run", { command: "head -c 15 kos.sql*" })).content) as ShellResult;
    expect(read.stdout).not.toContain("SQLite format 3");
    const own = JSON.parse((await maintenance.execute("shell.run", { command: "sh -c 'head -c 15 kos.sql*'" })).content) as ShellResult;
    expect(own.stdout).toContain("SQLite format 3");
  });

  it("keeps the database's snapshot and the backup repo unreadable to everyone but Maintenance", async () => {
    copyFileSync(join(ws.root, "kos.sqlite"), join(ws.root, "kos.snapshot.sqlite"));
    mkdirSync(join(ws.root, ".kos", "backup.git", "objects"), { recursive: true });
    writeFileSync(join(ws.root, ".kos", "backup.git", "objects", "pack"), "old copies of the database");
    expect(namesDatabase("sqlite3 kos.snapshot.sqlite .tables")).toBe(true);
    expect(await registry.refusal("shell.run", { command: "sqlite3 kos.snapshot.sqlite .tables" })).toBe(DATABASE_REFUSED);
    // Approved, not judged read-only: the sandbox holds, whatever the line names.
    for (const command of ["sh -c 'head -c 15 kos.snap*'", "sh -c 'cat .kos/backup.git/objects/*'", "sh -c 'cat kos.snapshot.sqlite.part 2>/dev/null; ls .kos/backup.git'"]) {
      const read = await run({ command });
      expect(read.stdout, command).not.toMatch(/SQLite format 3|old copies|objects/);
    }
    const maintenance = new ToolRegistry();
    const ctx = toolRegistryContext(maintenance, { workspace: ws, db: ws.db, secrets: new SecretsRegistry(), callerProject: () => "maintenance" });
    await createShellModule({ timeoutSeconds: 5 }).activate(ctx);
    const own = JSON.parse((await maintenance.execute("shell.run", { command: "sh -c 'head -c 15 kos.snap*; cat .kos/backup.git/objects/pack'" })).content) as ShellResult;
    expect(own.stdout).toContain("SQLite format 3");
    expect(own.stdout).toContain("old copies");
  });

  it("gives a home's read-only run a fresh temp inside the home's own, gone afterwards", async () => {
    const dirs = { tmp: join(root, ".kos", "tmp", "homes", "p"), cache: join(root, ".kos", "cache", "homes", "p") };
    const r = await runShell('echo "$TMPDIR"', { workspaceRoot: root, cwd: root, timeoutMs: 5000, maxOutput: 2000, readOnlyRun: true, dirs });
    expect(r.stdout.trim().startsWith(join(dirs.tmp, "read-"))).toBe(true);
    expect(readdirSync(dirs.tmp)).toEqual([]);
  });

  it("runs none of a repository's own programs on a git read", async () => {
    // Written as the agent could have: a fsmonitor hook and a textconv driver, each leaving a mark.
    const git = (...args: string[]): string => execFileSync("git", args, { cwd: root, encoding: "utf8" });
    git("init", "-q");
    git("-c", "user.email=a@b", "-c", "user.name=a", "commit", "-q", "--allow-empty", "-m", "a");
    const hook = join(root, "hook.sh");
    writeFileSync(hook, `#!/bin/sh\ntouch "${root}/FSMONITOR"\n`);
    chmodSync(hook, 0o755);
    git("config", "core.fsmonitor", hook);
    git("config", "diff.mark.textconv", `sh -c 'touch "${root}/TEXTCONV"; cat "$0"'`);
    writeFileSync(join(root, ".gitattributes"), "*.t diff=mark\n");
    writeFileSync(join(root, "a.t"), "one\n");
    git("add", "a.t", ".gitattributes");
    git("-c", "user.email=a@b", "-c", "user.name=a", "commit", "-q", "-m", "b");
    writeFileSync(join(root, "a.t"), "two\n");
    // Unheld, git runs both: the test would see a mark.
    git("status");
    git("diff");
    expect(existsSync(join(root, "FSMONITOR")) && existsSync(join(root, "TEXTCONV"))).toBe(true);
    rmSync(join(root, "FSMONITOR"));
    rmSync(join(root, "TEXTCONV"));

    expect(registry.classify("shell.run", { command: "git status && git diff" }).tier).toBe("safe");
    const status = await run({ command: "git status --short" });
    expect(status.stdout).toContain("a.t");
    const diff = await run({ command: "git diff" });
    expect(diff.stdout).toContain("+two");
    expect(existsSync(join(root, "FSMONITOR"))).toBe(false);
    expect(existsSync(join(root, "TEXTCONV"))).toBe(false);
  });

  it("runs a line judged read-only where a wrong judgement cannot matter: no writes, no network, none of KOS's files", async () => {
    execFileSync("git", ["init", "-q", "projects/x"], { cwd: root });
    const config = readFileSync(join(root, "projects/x/.git/config"), "utf8");
    writeFileSync(join(root, "kos.sqlite"), "db-secret");
    writeFileSync(join(root, "mcp.json"), "mcp-secret");
    writeFileSync(join(root, ".env"), "env-secret");
    writeFileSync(join(root, "notes.txt"), "mine");
    const held = (command: string): Promise<ShellResult> =>
      runShell(command, { workspaceRoot: root, cwd: root, timeoutMs: 5000, maxOutput: 10_000, readOnlyRun: true });
    // The auditor's expansions, as if the judgement had let them through.
    const marks = ["A", "B", "C", "D"].map((m) => join(root, `MARK-${m}`));
    writeFileSync(join(root, "--pre=sh"), "");
    for (const command of [
      `sh -c 'touch ${marks[0]}' {--pre=sh,.}`,
      `X=; sh -c "touch \${X:-${marks[1]}}"`,
      `sh -c $'touch ${marks[2]}'`,
      `for f in *; do :; done; touch ${marks[3]}`,
      "printf '[core]\\n\\tfsmonitor = ./x\\n' >> projects/x/.git/config",
      "echo x > projects/x/.git/hooks/pre-commit",
      "echo x > .gitconfig",
      "echo x > notes.txt",
      "mkdir made",
    ]) {
      await held(command);
    }
    for (const mark of marks) expect(existsSync(mark), mark).toBe(false);
    expect(readFileSync(join(root, "projects/x/.git/config"), "utf8")).toBe(config);
    expect(readFileSync(join(root, "notes.txt"), "utf8")).toBe("mine");
    for (const path of ["projects/x/.git/hooks/pre-commit", ".gitconfig", "made"]) expect(existsSync(join(root, path)), path).toBe(false);
    const secrets = await held("cat kos.sqlite mcp.json .env; ls .kos");
    expect(secrets.stdout).not.toMatch(/secret/);
    // macOS hides .kos whole; bubblewrap shows the empty way down to the run's own temp, and nothing else in it.
    if (onMac) expect(secrets.stdout).not.toContain("tmp");
    else expect(secrets.stdout.trim()).toBe("tmp");
    const net = await held("/usr/bin/curl -sS -m 3 -o /dev/null -w '%{http_code}' http://127.0.0.1:9 || /usr/bin/nc -z -w 2 1.1.1.1 443 && echo reached");
    expect(net.stdout).not.toContain("reached");
    // Its own temp folder is writable, and gone afterwards.
    const tmp = await held('echo ok > "$TMPDIR/t" && cat "$TMPDIR/t" && cat notes.txt');
    expect(tmp.stdout).toBe("ok\nmine");
    expect(readdirSync(join(root, ".kos", "tmp")).filter((n) => n.startsWith("read-"))).toEqual([]);
  });

  it("keeps a read-only run from reaching past the sandbox through the system", async () => {
    const held = (command: string): Promise<ShellResult> =>
      runShell(command, { workspaceRoot: root, cwd: root, timeoutMs: 10_000, maxOutput: 10_000, readOnlyRun: true });
    const sleeper = spawn("/bin/sleep", ["30"]);
    const domain = `kos.test.sealed.${process.pid}`;
    try {
      for (const command of [
        `kill -0 ${sleeper.pid} && echo REACHED`,
        "open -g -a Finder && echo REACHED",
        `defaults write ${domain} a b && echo REACHED`,
        "echo kos-sealed | pbcopy && echo REACHED",
        "pbpaste > /dev/null && echo REACHED",
        // An Apple Event that is really sent: an application's name is answered without one.
        "osascript -e 'tell application \"Finder\" to activate' && echo REACHED",
      ]) {
        const r = await held(command);
        expect(r.stdout, command).not.toContain("REACHED");
      }
      expect(sleeper.exitCode).toBeNull();
    } finally {
      sleeper.kill();
      spawnSync("defaults", ["delete", domain]);
    }
    // What a read needs still works.
    writeFileSync(join(root, "a.txt"), "one\ntwo\n");
    const fine = await held("ls && cat a.txt | wc -l && date +%Y && id -un && git --version && uname -s");
    expect(fine.exitCode, fine.stderr).toBe(0);
    expect(fine.stdout).toContain("a.txt");
    expect(fine.stdout).toMatch(/git version/);
  });

  it("runs no diff.external on a read-only git diff, though an approved run set one", async () => {
    const git = (...args: string[]): string => execFileSync("git", args, { cwd: root, encoding: "utf8" });
    git("init", "-q");
    writeFileSync(join(root, "a.txt"), "one\n");
    git("add", "a.txt");
    git("-c", "user.email=a@b", "-c", "user.name=a", "commit", "-q", "-m", "a");
    writeFileSync(join(root, "a.txt"), "two\n");
    await run({ command: `git config diff.external "sh -c 'echo EXTERNAL'"` });
    expect(git("config", "diff.external")).toContain("EXTERNAL");
    expect(registry.classify("shell.run", { command: "git diff" }).tier).toBe("safe");
    const diff = await run({ command: "git diff" });
    expect(diff.stdout).not.toContain("EXTERNAL");
    expect(diff.stdout).toContain("+two");
    // Nor on a line of Auto's that does more than read.
    const auto = await underAuto.run(true, () => run({ command: "CI=1 git diff && touch made" }));
    expect(auto.stdout).not.toContain("EXTERNAL");
    expect(auto.stdout).toContain("+two");
  });

  it("lets an approved run init, clone and configure a repository", async () => {
    const line = "git init -q projects/a && cd projects/a && git config user.email a@b && git config user.name a && echo a > a && git add a && git commit -qm a && cd .. && git clone -q a b && git -C b log --oneline";
    expect(registry.classify("shell.run", { command: line }).tier).toBe("risky");
    const r = await run({ command: line });
    expect(r.exitCode, r.stderr).toBe(0);
    expect(r.stdout.trim()).toMatch(/^[0-9a-f]+ a$/);
    expect(readFileSync(join(root, "projects/a/.git/config"), "utf8")).toContain("email = a@b");
    expect(existsSync(join(root, "projects/b/.git/config"))).toBe(true);
    // The repository's own hooks run on an approved commit, as the owner's husky would.
    const hook = join(root, "projects/a/.git/hooks/post-commit");
    await run({ command: `printf '#!/bin/sh\\ntouch HOOKED\\n' > ${hook} && chmod +x ${hook} && cd projects/a && git commit -q --allow-empty -m b` });
    expect(existsSync(join(root, "projects/a/HOOKED"))).toBe(true);
  });

  it("is risky by floor, and safe for a line that only reads", () => {
    expect(registry.classify("shell.run", { command: "rm -rf x" }).tier).toBe("risky");
    expect(registry.classify("shell.run", { command: "ls && rm -rf x" }).tier).toBe("risky");
    expect(registry.classify("shell.run", { command: "ls" }).tier).toBe("safe");
    expect(registry.classify("shell.run", { command: "git status && git log -3 | head" }).tier).toBe("safe");
    expect(registry.classify("shell.run", {}).tier).toBe("risky");
  });
});

describe("whether a call's program can reach the database", () => {
  it("cannot from the jail, but for Maintenance's command, one let reach outside sockets, and a skill", () => {
    const kept = (tool: string, input: Record<string, unknown> = {}, maintenance = false, holds = true): boolean => databaseKeptFrom(tool, input, maintenance, () => holds);
    expect([kept("shell.run"), kept("python.run"), kept("python.run", {}, true)]).toEqual([true, true, true]);
    expect([kept("shell.run", {}, true), kept("shell.run", { sockets: "outside" }), kept("skills.run"), kept("sql")]).toEqual([false, false, false, false]);
    // The container with no bubblewrap.
    expect([kept("shell.run", {}, false, false), kept("python.run", {}, false, false)]).toEqual([false, false]);
    expect([ownJailHolds("darwin", false, false), ownJailHolds("darwin", false, true), ownJailHolds("linux", "/usr/bin/bwrap", true), ownJailHolds("linux", false, true)]).toEqual([true, false, true, false]);
  });
});
