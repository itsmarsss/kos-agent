import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runCaptured } from "./capture.js";
import { GIT_CONTROL_WRITES } from "./githold.js";
import type { JailOptions } from "./jail.js";
import { commandWall, landlock, landlockCommand, landlockLook, landlockPlan, LAUNCHER, readProbe, type Landlock, type NoLandlock } from "./landlock.js";

const wall = landlock();
const held = "abi" in wall ? wall : undefined;
const bare = { homes: [], secretFiles: [] };

describe("what Landlock is told to allow", () => {
  let root: string;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "kos-landlock-plan-")));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("reads the system and the workspace, writes only what is named, and never /tmp or a home", () => {
    const plan = landlockPlan({ ...bare, workspaceRoot: root, writes: [join(root, "projects/a")], hidden: [join(root, "kos.sqlite")], homes: ["/home/kos"], secretFiles: ["/home/kos/.kos"] });
    expect(plan.read).toContain(root);
    expect(plan.write).toEqual([join(root, "projects/a")]);
    expect(plan.hidden).toEqual([join(root, "kos.sqlite"), "/home/kos/.kos"]);
    for (const path of ["/tmp", "/home", "/home/kos", "/", "/dev", "/run", "/app"]) expect([...plan.read, ...plan.write, ...plan.devices], path).not.toContain(path);
  });

  it("writes the whole workspace when no folder is named", () => {
    expect(landlockPlan({ ...bare, workspaceRoot: root }).write).toEqual([root]);
  });

  it("holds only a run meant to be offline off the network", () => {
    expect(landlockPlan({ ...bare, workspaceRoot: root }).offline).toBeUndefined();
    expect(landlockPlan({ ...bare, workspaceRoot: root, network: "local" }).offline).toBeUndefined();
    expect(landlockPlan({ ...bare, workspaceRoot: root, network: false }).offline).toMatch(/^[A-Za-z0-9+/=]+$/);
  });

  it("reads an interpreter's libraries in a home, never the home itself", () => {
    const plan = landlockPlan({ ...bare, workspaceRoot: root, homes: ["/home/kos"], reads: ["/home/kos/.local", "/home/kos", "/home"] });
    expect(plan.read).toContain("/home/kos/.local");
    expect(plan.read).not.toContain("/home/kos");
    expect(plan.read).not.toContain("/home");
  });

  it("hides what a hidden link points at too, and a home inside the workspace", () => {
    writeFileSync(join(root, "real"), "x");
    symlinkSync(join(root, "real"), join(root, "kos.json"));
    mkdirSync(join(root, "home"));
    expect(landlockPlan({ ...bare, workspaceRoot: root, hidden: [join(root, "kos.json")], homes: [join(root, "home")] }).hidden).toEqual([join(root, "kos.json"), join(root, "real"), join(root, "home")]);
  });
});

describe("what the owner is told of the wall", () => {
  const probed = (stdout: string, status = 0, stderr = ""): ReturnType<typeof readProbe> => readProbe("/usr/bin/python3", { status, stdout, stderr });

  it("reads the probe's answer, and says why where there is none", () => {
    expect(probed('{"abi": 7}')).toEqual({ python: "/usr/bin/python3", abi: 7 });
    expect(probed('{"abi": 1}')).toEqual({ why: expect.stringContaining("too old") });
    expect(probed(`{"abi": 0, "errno": ${constants.errno.ENOSYS}}`)).toEqual({ why: expect.stringContaining("no Landlock") });
    expect(probed(`{"abi": 0, "errno": ${constants.errno.EPERM}}`)).toEqual({ why: expect.stringContaining("update Docker") });
    expect(probed(`{"abi": 0, "errno": ${constants.errno.EOPNOTSUPP}}`)).toEqual({ why: expect.stringContaining("turned off") });
    // Not the kernel's own word: the look failed.
    expect(probed("", 126, "KOS: not run, as its sandbox could not be set up: [Errno 1]\n")).toEqual({ why: expect.stringContaining("[Errno 1]"), unsure: true });
    expect(probed("", 1)).toEqual({ why: expect.stringContaining("no answer"), unsure: true });
    expect(probed(`{"abi": 0, "errno": ${constants.errno.ENOMEM}}`)).toMatchObject({ unsure: true });
  });

  it("keeps the kernel's own answer, and looks again at the next run where the look failed", () => {
    const answers: (Landlock | NoLandlock)[] = [{ why: "it took too long", unsure: true }, { why: "it took too long", unsure: true }, { python: "p", abi: 7 }];
    const look = landlockLook(() => answers.shift()!);
    expect(look.last()).toMatchObject({ unsure: true });
    // What doctor and Settings read tries nothing itself.
    expect(look.last()).toMatchObject({ unsure: true });
    expect(look.forRun()).toMatchObject({ unsure: true });
    expect(look.forRun()).toEqual({ python: "p", abi: 7 });
    expect(look.last()).toEqual({ python: "p", abi: 7 });
    expect(look.forRun()).toEqual({ python: "p", abi: 7 });
    const none = landlockLook(() => ({ why: `asked ${answers.push({ why: "" })}` }));
    expect(none.forRun()).toEqual(none.forRun());
    expect(answers).toHaveLength(1);
  });

  it("says nothing where all is held, what is not on an older one, and that nothing is without one", () => {
    expect(commandWall({ python: "p", abi: 6 })).toEqual({ holds: "all" });
    expect(commandWall({ python: "p", abi: 4 })).toEqual({ holds: "part", detail: "Commands can still stop KOS: this kernel's Landlock is 4, and 6 is needed" });
    expect(commandWall({ python: "p", abi: 2 }).detail).toContain("empty its files");
    expect(commandWall({ why: "it took too long", unsure: true })).toEqual({ holds: "refused", detail: "Commands do not run: it took too long. The next one tries again" });
    expect(commandWall({ why: "this kernel has no Landlock" })).toEqual({ holds: "none", detail: "Commands can read KOS's keys: this kernel has no Landlock" });
  });

  it("gives no run a terminal", () => {
    expect(landlockPlan({ ...bare, workspaceRoot: tmpdir() }).devices.filter((path) => /pts|ptmx/.test(path))).toEqual([]);
  });

  it("is there on a runner that is known to have it", () => {
    if (process.env.KOS_EXPECT_LANDLOCK) expect(held?.abi).toBeGreaterThanOrEqual(Number(process.env.KOS_EXPECT_LANDLOCK));
  });
});

describe.runIf(held)("a command under Landlock", () => {
  let base: string;
  let root: string;
  let home: string;
  let kos: ChildProcess;
  /** Runs a line as told, or as the container alone runs it; what it said, both ways. */
  const run = async (line: string, jail: Partial<JailOptions> | "bare" = {}): Promise<{ code: number | null; out: string }> => {
    const command = jail === "bare" ? { file: "/bin/sh", args: ["-c", line] } : landlockCommand(held!, "/bin/sh", ["-c", line], { workspaceRoot: root, homes: [home], secretFiles: [join(home, ".kos")], ...jail });
    const ran = await runCaptured(command, { cwd: root, env: { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: root, TMPDIR: join(root, ".kos/tmp") }, timeoutMs: 20_000, maxOutput: 10_000 });
    return { code: ran.exitCode, out: `${ran.stdout}${ran.stderr}`.trim() };
  };
  it("cannot open a terminal of the owner's, nor make one", async () => {
    const line = `python3 -c "import os; os.openpty(); print('reached')"`;
    expect((await run(line, "bare")).out).toContain("reached");
    const kept = await run(line);
    expect(kept.code).not.toBe(0);
    // A newer Python repeats the line in its traceback: only a line of its own counts.
    expect(kept.out.split("\n")).not.toContain("reached");
    expect((await run("ls /dev/pts")).code).not.toBe(0);
  });
  const project = (): Partial<JailOptions> => ({ writes: [join(root, "projects/a"), join(root, ".kos/tmp")], hidden: [join(root, "kos.sqlite"), join(root, ".kos/backup.git")] });

  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), "kos-landlock-")));
    root = join(base, "ws");
    home = join(base, "home");
    for (const dir of [join(home, ".kos"), join(root, "projects/a"), join(root, "projects/b"), join(root, ".kos/tmp"), join(root, ".kos/backup.git")]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(home, ".kos/vault"), "madeup-vault");
    writeFileSync(join(home, ".claude.json"), "madeup-claude");
    writeFileSync(join(base, "kos.env"), "madeup-env-file");
    writeFileSync(join(root, "kos.sqlite"), "madeup-rows");
    writeFileSync(join(root, ".kos/backup.git/pack"), "madeup-old-rows");
    writeFileSync(join(root, "projects/b/notes"), "theirs");
    // Stands for KOS: the same user, with a made-up key in its environment.
    kos = spawn("sleep", ["60"], { env: { PATH: "/usr/bin:/bin", KEY: "madeup-key" }, stdio: "ignore" });
  });
  afterEach(() => {
    kos.kill("SIGKILL");
    rmSync(base, { recursive: true, force: true });
  });

  it("reads no secret outside the workspace, by name, by a link or by an environment, which the container alone lets it", async () => {
    symlinkSync(join(home, ".kos"), join(root, "projects/a/link"));
    const lines = [`cat ${home}/.kos/vault`, `cat ${home}/.claude.json`, `cat ${base}/kos.env`, "cat projects/a/link/vault", `cat /proc/${kos.pid}/environ`];
    for (const line of lines) {
      expect((await run(line, "bare")).out, line).toContain("madeup-");
      for (const jail of [{}, project()]) expect((await run(line, jail)).out, line).not.toContain("madeup-");
    }
  });

  it("allows nothing through a link in the place of a folder it may write", async () => {
    rmSync(join(root, "projects/a"), { recursive: true });
    symlinkSync(join(home, ".kos"), join(root, "projects/a"));
    expect((await run("cat projects/a/vault", project())).out).not.toContain("madeup-");
    expect((await run("echo x >projects/a/new", project())).code).not.toBe(0);
    expect(existsSync(join(home, ".kos/new"))).toBe(false);
  });

  it("keeps the database and its backup from a project's command, and what no name shows it", async () => {
    linkSync(join(root, "kos.sqlite"), join(root, "projects/b/hard"));
    for (const line of ["cat kos.sqlite", "cat .kos/backup.git/pack", "cat kos.sqlit*", "ln kos.sqlite projects/a/mine && cat projects/a/mine"]) expect((await run(line, project())).out, line).not.toContain("madeup-");
    // Not held: one hard link to it that was there already, in a folder the command may read (docs/security.md).
    expect((await run("cat projects/b/hard", project())).out).toContain("madeup-rows");
  });

  it("writes where it may and nowhere else", async () => {
    expect((await run("echo mine >projects/a/f && mkdir -p projects/a/d/e && mv projects/a/f projects/a/d/e/f && cat projects/a/d/e/f", project())).out).toBe("mine");
    for (const line of ["echo x >projects/b/f", "echo x >new", "rm projects/b/notes", `echo x >${base}/out`, "mv projects/b/notes projects/a/"]) expect((await run(line, project())).code, line).not.toBe(0);
    expect(readFileSync(join(root, "projects/b/notes"), "utf8")).toBe("theirs");
    expect((await run("ls; cat projects/b/notes; echo x >$TMPDIR/t && cat $TMPDIR/t", project())).out).toContain("theirsx");
    expect((await run("echo x >new && cat new")).out).toBe("x");
  });

  it("leaves a program its shell, pipes, devices and signals as they were", async () => {
    expect((await run("yes | head -1; echo ok >/dev/null; head -c 3 /dev/urandom | wc -c; sleep 5 & kill $!; echo done")).out.split(/\s+/)).toEqual(["y", "3", "done"]);
    const env = "env | grep -v -e ^PWD= -e ^_= -e ^SHLVL= -e ^OLDPWD= | sort";
    expect((await run(env)).out).toBe((await run(env, "bare")).out);
    expect((await run("python3 -c 'import multiprocessing as m; print(m.Lock() is not None)'")).out).toBe("True");
    expect((await run("exit 7")).code).toBe(7);
  });

  it("hands on no open file but the three a program starts with", () => {
    const { file, args } = landlockCommand(held!, "/bin/sh", ["-c", "cat <&9; ls /proc/self/fd"], { workspaceRoot: root, ...bare });
    const ran = spawnSync("/bin/bash", ["-c", 'exec 9<"$SECRET"; exec "$@"', "sh", file, ...args], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", SECRET: join(home, ".kos/vault") } });
    expect(ran.stdout + ran.stderr).not.toContain("madeup-");
    expect(ran.stdout.trim().split(/\s+/)).toEqual(["0", "1", "2", "3"]);
  });

  it("keeps an offline run off every network and leaves another's alone", async () => {
    const sockets = [
      ["TCP", "socket.create_connection(('127.0.0.1', port), 2)"],
      ["MPTCP", "socket.socket(socket.AF_INET, socket.SOCK_STREAM, 262).connect(('127.0.0.1', port))"],
      ["fast open", "socket.socket().sendto(b'x', 0x20000000, ('127.0.0.1', port))"],
      ["UDP", "socket.socket(socket.AF_INET, socket.SOCK_DGRAM).sendto(b'x', ('127.0.0.1', 9))"],
      ["a port of its own", "socket.create_server(('127.0.0.1', 0))"],
    ] as const;
    const server = spawn("python3", ["-c", "import socket\ns=socket.create_server(('127.0.0.1',0)); print(s.getsockname()[1], flush=True)\nwhile 1: s.accept()"]);
    try {
      const port = await new Promise<string>((done) => server.stdout.once("data", (d: Buffer) => done(d.toString().trim())));
      for (const [name, code] of sockets) {
        const line = `python3 -c "import socket; port=${port}; ${code}; print('reached')"`;
        expect((await run(line, { network: false })).out.split("\n"), name).not.toContain("reached");
        if (name !== "MPTCP") expect((await run(line)).out, name).toBe("reached");
      }
      expect((await run(`python3 -c "import socket; a, b = socket.socketpair(); a.send(b'x'); print(b.recv(1))"`, { network: false })).out).toBe("b'x'");
    } finally {
      server.kill("SIGKILL");
    }
  });

  it.runIf((held?.abi ?? 0) >= 6)("signals none but its own", async () => {
    expect((await run(`kill -0 ${kos.pid}`, "bare")).code).toBe(0);
    expect((await run(`kill -0 ${kos.pid}`)).out).toMatch(/not permitted/);
  });

  it.runIf((held?.abi ?? 0) >= 6)("reaches no abstract socket outside it", async () => {
    const name = `kos-landlock-${process.pid}`;
    const server = spawn("python3", ["-c", `import socket\ns=socket.socket(socket.AF_UNIX); s.bind("\\0${name}"); s.listen(); print("up", flush=True)\nwhile 1: s.accept()`]);
    try {
      await new Promise((done) => server.stdout.once("data", done));
      const line = `python3 -c "import socket; socket.socket(socket.AF_UNIX).connect('\\0${name}'); print('reached')"`;
      expect((await run(line, "bare")).out).toBe("reached");
      expect((await run(line)).out).toMatch(/not permitted/);
    } finally {
      server.kill("SIGKILL");
    }
  });

  it.runIf((held?.abi ?? 0) >= 3)("empties no file it may not write", async () => {
    await run(`python3 -c "import os; os.truncate('${home}/.kos/vault', 0)"`);
    expect(readFileSync(join(home, ".kos/vault"), "utf8")).toBe("madeup-vault");
  });

  it("moves out git control that a run nobody approved planted", async () => {
    const command = landlockCommand(held!, "/bin/sh", ["-c", "git init -q projects/a/r"], { workspaceRoot: root, ...bare, unwritable: GIT_CONTROL_WRITES });
    const ran = await runCaptured(command, { cwd: root, env: { PATH: "/usr/bin:/bin", HOME: root }, timeoutMs: 20_000, maxOutput: 10_000 });
    expect(ran.quarantined).toEqual(["projects/a/r/.git"]);
  });

  it("does not run a program it could not hold", () => {
    const ran = spawnSync(held!.python, ["-IS", "-c", LAUNCHER, "{}", "/bin/echo", "ran"], { encoding: "utf8" });
    expect(ran.stdout).toBe("");
    expect(ran.status).toBe(126);
    expect(ran.stderr).toContain("KOS: not run");
  });
});
