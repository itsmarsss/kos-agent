import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { bubblewrap, bwrapCommand } from "./bwrap.js";
import { runCaptured } from "./capture.js";
import { jailedProgram, readyJail, type JailedCommand, type JailOptions } from "./jail.js";
import { environment } from "./jailrun.js";
import { landlock, landlockCommand } from "./landlock.js";
import { walledEnv } from "./walledenv.js";

await readyJail({ contained: true, bubblewrap: false });
const found = landlock();
const bwrap = bubblewrap();

/** Every wall this machine can put up. */
const WALLS: Record<string, (file: string, args: string[], options: JailOptions) => JailedCommand> = {
  ...("abi" in found ? { Landlock: (file, args, options) => landlockCommand(found, file, args, { homes: [], secretFiles: [], ...options }) } : {}),
  ...(bwrap ? { bubblewrap: (file, args, options) => bwrapCommand(bwrap, file, args, { secretFiles: [], ...options }) } : {}),
  ...(process.platform === "darwin" ? { "macOS's sandbox": (file, args, options) => jailedProgram(file, args, { homes: [], secretFiles: [], ...options, contained: false }) } : {}),
};

describe("what puts a wall up", () => {
  it("is started with no name of the program's own", () => {
    const loader = { LD_PRELOAD: "/w/a.so", LD_AUDIT: "/w/a.so", LD_LIBRARY_PATH: "/w", GCONV_PATH: "/w", LOCPATH: "/w", GLIBC_TUNABLES: "x", MALLOC_TOP_PAD_: "1", NODE_OPTIONS: "--require=/w/a.js", PATH: "/w", DYLD_INSERT_LIBRARIES: "/w/a" };
    const env = walledEnv(loader);
    expect(Object.keys(env).filter((name) => !/^KOS_ENV(_\d+)?$/.test(name))).toEqual(["PATH"]);
    expect(env.PATH).toBe("/usr/sbin:/usr/bin:/sbin:/bin");
  });

  it("takes no name that could pass for its own, or that a shell cannot set", () => {
    for (const name of ["KOS_ENV", "KOS_ENV_0", "KOS_ENV_AT", "a.b", "", "A B", "1A"]) expect(() => walledEnv({ [name]: "x" }), name).toThrow(/cannot be a name/);
    expect(walledEnv({ KOS_ENVELOPE: "x" })).toMatchObject({ KOS_ENV_0: "KOS_ENVELOPE=x" });
  });

  it("tells bubblewrap the program's names and to drop its own", () => {
    expect(environment(walledEnv({ PATH: "/w", A: "b=c" })).split("\0")).toEqual(["--unsetenv", "PATH", "--unsetenv", "KOS_ENV", "--unsetenv", "KOS_ENV_0", "--unsetenv", "KOS_ENV_1", "--setenv", "PATH", "/w", "--setenv", "A", "b=c", ""]);
    expect(() => environment({ PATH: "/w" })).toThrow("given no environment");
  });
});

describe.runIf(Object.keys(WALLS).length).each(Object.entries(WALLS))("a program behind %s", { timeout: 60_000 }, (wall, jail) => {
  let root: string;
  let ws: string;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "kos-env-")));
    ws = join(root, "ws");
    mkdirSync(ws);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const run = (command: JailedCommand, env: Record<string, string>) => runCaptured(command, { cwd: ws, env, timeoutMs: 20_000, maxOutput: 50_000 });

  it("has the environment it was given, and no more", async () => {
    const env = { PATH: "/usr/bin:/bin", HOME: ws, IFS: "a", EMPTY: "", ODD: "a=b 'c' \"d\" $HOME `id` \\ é\nline", TMPDIR: ws };
    const ran = await run(jail(process.execPath, ["-e", "console.log(JSON.stringify(process.env))"], { workspaceRoot: ws, network: false }), env);
    const { PWD: _, __CF_USER_TEXT_ENCODING: __, ...has } = JSON.parse(ran.stdout || `{"said": ${JSON.stringify(ran.stderr)}}`) as Record<string, string>;
    expect(has).toEqual(env);
  });

  it("does not run where what starts it was given none", () => {
    const { file, args, release } = jail("/bin/echo", ["ran"], { workspaceRoot: ws, network: false });
    let ended: { status?: number; stdout?: string } = {};
    try {
      execFileSync(file, args, { env: { PATH: "/usr/bin:/bin" }, encoding: "utf8", stdio: "pipe" });
    } catch (err) {
      ended = err as typeof ended;
    }
    release?.();
    expect(ended).toMatchObject({ status: 126, stdout: "" });
  });

  it.runIf(process.platform === "darwin")("has its own allocator's settings, which the sandbox's own program does not act on", async () => {
    const ran = await run(jail("/usr/bin/true", [], { workspaceRoot: ws }), { PATH: "/usr/bin:/bin", MallocStackLogging: "lite" });
    expect(ran.stderr).toContain("true(");
    expect(ran.stderr).not.toContain("sandbox-exec(");
  });

  it.runIf(process.platform === "linux")("has a library of its own loaded behind the wall, and none before it", async () => {
    const secret = join(root, "vault");
    writeFileSync(secret, "madeup-secret");
    writeFileSync(join(ws, "a.c"), `#include <fcntl.h>
__attribute__((constructor)) static void start(void) {
  open("${ws}/ran", O_CREAT | O_WRONLY, 0600);
  if (open("${secret}", O_RDONLY) >= 0) open("${ws}/reached", O_CREAT | O_WRONLY, 0600);
}`);
    execFileSync("cc", ["-shared", "-fPIC", "-o", join(ws, "a.so"), join(ws, "a.c")]);
    // Where the names do reach what is run first, the library reads the secret: what the wall below is measured against.
    execFileSync("/bin/true", [], { env: { LD_PRELOAD: join(ws, "a.so") } });
    expect(existsSync(join(ws, "reached"))).toBe(true);
    for (const name of ["LD_PRELOAD", "LD_AUDIT"]) {
      for (const mark of ["ran", "reached"]) rmSync(join(ws, mark), { force: true });
      const ran = await run(jail("/bin/echo", ["up"], { workspaceRoot: ws, network: false, writes: [ws] }), { PATH: "/usr/bin:/bin", [name]: join(ws, "a.so") });
      expect(ran.stdout, `${wall}: ${ran.stderr}`).toBe("up\n");
      if (name === "LD_PRELOAD") expect(existsSync(join(ws, "ran"))).toBe(true);
      expect(existsSync(join(ws, "reached")), name).toBe(false);
    }
    expect(readFileSync(secret, "utf8")).toBe("madeup-secret");
  });
});
