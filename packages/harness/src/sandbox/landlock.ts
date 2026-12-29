import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { constants } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";

import { watchGit } from "./gitwatch.js";
import type { JailedCommand, JailOptions } from "./jail.js";
import { offlineFilter } from "./seccomp.js";
import { findTrusted } from "./trusted.js";
import { KEPT_AT_TOP_PY } from "./topkept.js";

/**
 * The jail inside KOS's container: Landlock, the kernel's own sandbox a
 * program puts on itself, which needs no privilege and nothing of the host.
 *
 * Landlock only allows: what no rule names is refused, and nothing can be
 * carved out of a folder once it is allowed. So a hidden path is left out by
 * allowing its neighbours one by one. A run that may write the whole
 * workspace is given what is in it the same way, never its top: KOS's
 * database and settings are there, and a program KOS trusts reads its own
 * there. So such a run makes, renames and removes no name at the top. Node cannot make the
 * calls, so a short Python program (the image has it) does: it closes what
 * it inherited, holds itself to the rules, and becomes the program.
 *
 * What the kernel can hold is asked of it, never guessed from its version:
 * files from ABI 2, a file's length from 3, signals from 6. A run meant to
 * be offline is so on any of them, by a seccomp filter with Landlock's own
 * refusal of TCP (ABI 4) beside it.
 */

/** Readable by every run, and its programs runnable: the image's own, none of it KOS's or the owner's. */
const SYSTEM = ["/usr", "/bin", "/sbin", "/lib", "/lib64", "/etc", "/opt", "/proc", "/sys/fs/cgroup", "/sys/devices/system"];

/**
 * Written by every run. /tmp is not here: keys saved in Settings are kept
 * there. Nor is a terminal: one of the owner's in the container takes their
 * sign-in codes and passphrases, and Landlock cannot tell it from a run's own.
 */
const DEVICES = ["/dev/null", "/dev/zero", "/dev/full", "/dev/random", "/dev/urandom", "/dev/tty", "/dev/shm"];

/** The oldest Landlock used: the first lets nothing be moved from one folder to another. */
const OLDEST_ABI = 2;

/** What the launcher is told, as JSON. Paths are real ones: one that turns out to be reached through a link is not allowed. */
export interface LandlockPlan {
  read: string[];
  write: string[];
  devices: string[];
  /** Never readable, though inside what is. */
  hidden: string[];
  /** Never written, though inside what is. */
  kept: string[];
  /** The workspace, for a run that names no folder: each thing in it may be written but KOS's own (topkept.ts), and nothing made beside them. */
  top?: string;
  /** The seccomp filter that refuses every socket but a unix one, in base64: for a run meant to be offline. */
  offline?: string;
}

/** Run by `python3 -IS -c`, which reads neither the environment's settings nor the user's packages. */
export const LAUNCHER = `
import ctypes, json, os, signal, stat, struct, sys

CREATE, ADD, RESTRICT = 444, 445, 446
EXECUTE, WRITE_FILE, READ_FILE, READ_DIR = 1, 2, 4, 8
MAKE_CHAR, MAKE_BLOCK, TRUNCATE, IOCTL = 1 << 6, 1 << 11, 1 << 14, 1 << 15
FILE = EXECUTE | WRITE_FILE | READ_FILE | TRUNCATE | IOCTL
libc = ctypes.CDLL(None, use_errno=True)

def call(function, *args):
    done = function(*[ctypes.c_long(a) if isinstance(a, int) else a for a in args])
    if done < 0:
        raise OSError(ctypes.get_errno(), os.strerror(ctypes.get_errno()))
    return done

def under(path, root):
    return path == root or path.startswith(root.rstrip("/") + "/")

def allow(path, rights):
    try:
        fd = os.open(path, os.O_PATH | os.O_CLOEXEC | os.O_NOFOLLOW)
    except OSError:
        return
    try:
        # What was opened, not what was named: a link put in the way leads nowhere.
        if os.readlink("/proc/self/fd/%d" % fd) != path:
            return
        mode = os.fstat(fd).st_mode
        if stat.S_ISLNK(mode):
            return
        rights &= handled if stat.S_ISDIR(mode) else handled & FILE
        if rights:
            call(libc.syscall, ADD, rules, 1, struct.pack("<Qi", rights, fd), 0)
    finally:
        os.close(fd)

def readable(path):
    if any(under(path, h) for h in hidden):
        return
    if not any(under(h, path) for h in hidden):
        return allow(path, EXECUTE | READ_FILE | READ_DIR)
    # Something in here is hidden: the names are listed, and all the rest is allowed one by one.
    allow(path, READ_DIR)
    each(path, readable)

def writable(path):
    if path == plan.get("top"):
        return each(path, at_top)
    outer = [p for p in hidden + kept if under(p, path)]
    if path in outer or any(under(path, p) for p in outer):
        return
    if not outer:
        return allow(path, handled & ~(MAKE_CHAR | MAKE_BLOCK))
    each(path, writable)

def each(path, function):
    try:
        inside = [entry.path for entry in os.scandir(path)]
    except OSError:
        return
    for child in inside:
        function(child)

def at_top(path):
    name = os.path.basename(path)
    if not (${KEPT_AT_TOP_PY}):
        writable(path)

plan = json.loads(sys.argv[1])
probe = len(sys.argv) == 2
try:
    try:
        abi = call(libc.syscall, CREATE, None, 0, 1)
    except OSError as err:
        if not probe:
            raise
        print(json.dumps({"abi": 0, "errno": err.errno}))
        sys.exit(0)
    if abi < ${OLDEST_ABI}:
        if probe:
            print(json.dumps({"abi": abi}))
            sys.exit(0)
        raise OSError("Landlock %d is too old" % abi)
    handled = (1 << 14) - 1 | (TRUNCATE if abi >= 3 else 0) | (IOCTL if abi >= 5 else 0)
    # Files; TCP, bind and connect, with no port allowed; abstract sockets and signals.
    attributes = struct.pack("<QQQ", handled, 3 if "offline" in plan else 0, 3)[: 24 if abi >= 6 else 16 if abi >= 4 else 8]
    rules = call(libc.syscall, CREATE, attributes, len(attributes), 0)
    hidden, kept = plan["hidden"], plan["kept"]
    # The program's own names, which nothing here has acted on (walledenv.ts).
    with open("/proc/self/environ", "rb") as file:
        carried = dict(entry.split(b"=", 1) for entry in file.read().split(b"\\0") if b"=" in entry)
    if not probe and b"KOS_ENV" not in carried:
        raise OSError("it was given no environment")
    given = dict(carried[b"KOS_ENV_%d" % i].split(b"=", 1) for i in range(int(carried.get(b"KOS_ENV", 0))))
    for path in plan["read"]:
        readable(path)
    for path in plan["write"]:
        # One that holds what is kept is opened around it; one inside what is kept is opened itself.
        if any(under(p, path) for p in hidden + kept) and not any(under(path, p) for p in hidden + kept):
            writable(path)
        else:
            allow(path, handled & ~(MAKE_CHAR | MAKE_BLOCK))
    if "top" in plan:
        each(plan["top"], at_top)
    for path in plan["devices"]:
        allow(path, WRITE_FILE | READ_FILE | READ_DIR | TRUNCATE | IOCTL | (1 << 5 | 1 << 8 if path == "/dev/shm" else 0))
    call(libc.prctl, 38, 1, 0, 0, 0)
    call(libc.syscall, RESTRICT, rules, 0)
    if "offline" in plan:
        import base64
        program = ctypes.create_string_buffer(base64.b64decode(plan["offline"]))
        call(libc.prctl, 22, 2, struct.pack("@HP", (len(program) - 1) // 8, ctypes.addressof(program)), 0, 0)
    if probe:
        print(json.dumps({"abi": abi}))
        sys.exit(0)
    # An open file is past the rules: none but the three a program is started with.
    os.closerange(3, os.sysconf("SC_OPEN_MAX"))
    # Python ignores these, and what it becomes would too.
    signal.signal(signal.SIGPIPE, signal.SIG_DFL)
    signal.signal(signal.SIGXFSZ, signal.SIG_DFL)
    os.execve(sys.argv[2], sys.argv[2:], given)
except Exception as err:
    print("KOS: not run, as its sandbox could not be set up: %s" % err, file=sys.stderr)
    sys.exit(126)
`;

/** The launcher to run a program with, and the Landlock it found. */
export interface Landlock {
  python: string;
  abi: number;
}

/** Why there is none here, as the owner reads it. */
export interface NoLandlock {
  why: string;
  /** The kernel did not say so: the look itself failed, so no run goes without the wall for it, and the next one looks again. */
  unsure?: true;
}

const launch = (python: string, plan: LandlockPlan, command: string[]): JailedCommand => ({ file: python, args: ["-IS", "-c", LAUNCHER, JSON.stringify(plan), ...command] });

/** What an answer to the probe means: the Landlock, or why there is none. */
export function readProbe(python: string, ran: { status: number | null; stdout: string; stderr: string }): Landlock | NoLandlock {
  let said: { abi?: number; errno?: number } = {};
  try {
    said = JSON.parse(ran.stdout) as typeof said;
  } catch {
    // Said below, in the launcher's own words.
  }
  if (ran.status !== 0 || typeof said.abi !== "number") return { why: `Landlock could not be tried: ${ran.stderr.trim().split("\n").at(-1) || "no answer"}`, unsure: true };
  if (said.abi >= OLDEST_ABI) return { python, abi: said.abi };
  if (said.abi === 1) return { why: "this kernel's Landlock is its first, too old to use" };
  if (said.errno === constants.errno.EPERM) return { why: "Docker refuses Landlock's calls: update Docker on the host" };
  if (said.errno === constants.errno.EOPNOTSUPP) return { why: "Landlock is turned off in this kernel (its lsm= setting)" };
  if (said.errno === constants.errno.ENOSYS) return { why: "this kernel has no Landlock, or Docker is too old to know it" };
  return { why: `Landlock could not be tried: error ${said.errno ?? "unknown"}`, unsure: true };
}

/** Tries a Landlock with every step a run takes, through `ask`; a look that failed is taken again by the next `forRun`, once for runs that wait together. */
export function landlockLook(ask: () => Promise<Landlock | NoLandlock>): { last: () => Landlock | NoLandlock; forRun: () => Promise<Landlock | NoLandlock> } {
  let found: Landlock | NoLandlock = { why: "KOS has not looked yet", unsure: true };
  let looking: Promise<Landlock | NoLandlock> | undefined;
  return {
    last: () => found,
    forRun: () =>
      "unsure" in found
        ? (looking ??= ask()
            .then((answer) => (found = answer))
            .finally(() => (looking = undefined)))
        : Promise.resolve(found),
  };
}

const look = landlockLook(async () => {
  if (process.platform !== "linux") return { why: "only Linux has Landlock" };
  if (!offlineFilter()) return { why: `no sandbox is made for ${process.arch}` };
  const python = findTrusted("python3");
  if (!python) return { why: "python3 is not in the image", unsure: true };
  const { file, args } = launch(python, landlockPlan({ workspaceRoot: "/", writes: [], network: false, secretFiles: [], homes: [] }), []);
  return new Promise((done) => {
    execFile(file, args, { timeout: 10_000, env: {} }, (err, stdout, stderr) => done(readProbe(python, { status: err ? (typeof err.code === "number" ? err.code : null) : 0, stdout, stderr: stderr || (err?.killed ? "no answer in 10 seconds" : (err?.message ?? "")) })));
  });
});

/** The Landlock of this machine, or why there is none, as last found: what a run is held by, and what doctor and Settings say. */
export const landlock = look.last;

/** The same looked for, again where the last look failed: awaited before a run, and never blocking the host. */
export const landlockForRun = look.forRun;

function under(path: string, root: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** Where a path really is; itself where it is not there. */
function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/** The options as what is allowed. `homes` and `secretFiles` are as for the other jails. */
export function landlockPlan(options: JailOptions & { homes: string[]; secretFiles: string[] }): LandlockPlan {
  const given = resolve(options.workspaceRoot);
  const ws = real(given);
  // Spoken of as the workspace really is, but not looked through: a link below it was the agent's to aim.
  const rebase = (path: string): string => (under(resolve(path), given) ? join(ws, relative(given, resolve(path))) : resolve(path));
  const both = (paths: string[]): string[] => paths.flatMap((path) => [rebase(path), real(path)]);
  const homes = both(options.homes);
  const filter = options.network === false ? offlineFilter() : undefined;
  const wide = options.writes === undefined;
  return {
    // An interpreter's own libraries may be in a home, but a whole home is not a library.
    read: [...new Set([...SYSTEM.map(real), ws, ...(options.reads ?? []).map(real).filter((path) => !homes.some((home) => under(home, path)))])],
    write: options.writes?.map(rebase) ?? [...new Set([join(ws, ".kos", "tmp"), join(ws, ".kos", "cache"), ...(options.writableWithin ?? []).map(rebase)])],
    devices: [...new Set(DEVICES.map(real))],
    hidden: [...new Set([...both(options.hidden ?? []), ...(wide ? [join(ws, ".env")] : []), ...both(options.secretFiles), ...homes.filter((home) => home !== ws && under(home, ws))])],
    kept: (options.readOnly ?? []).map(rebase),
    ...(wide ? { top: ws } : {}),
    ...(filter ? { offline: filter.toString("base64") } : {}),
  };
}

/** A program held by Landlock as far as it can hold the options; docs/security.md says what it cannot. */
export function landlockCommand(wall: Landlock, file: string, args: string[], options: JailOptions & { homes: string[]; secretFiles: string[] }): JailedCommand {
  const plan = landlockPlan(options);
  // A run nobody approved has git's control watched: Landlock cannot hold a config or a hook by its name.
  const release = options.unwritable?.length ? watchGit(real(options.workspaceRoot), [...plan.write, ...(plan.top ? [plan.top] : []), ...(options.writableWithin ?? []).map(real)]) : undefined;
  return { ...launch(wall.python, plan, [file, ...args]), walled: true, ...(release ? { release } : {}) };
}

/** How far a command run in the container is held, and what the owner should know of it. */
export interface CommandWall {
  holds: "all" | "part" | "none" | "refused";
  detail?: string;
  /** Where it holds in part, what a program in it can still do, as words after "can still". */
  leaves?: string;
  /** Daemons it stopped, by name, and what each was refused (kernel/hostfacts.ts). */
  refused?: { name: string; why: string }[];
}

/** The wall this Landlock makes, for doctor and Settings. */
export function commandWall(wall: Landlock | NoLandlock): CommandWall {
  if ("why" in wall && wall.unsure) return { holds: "refused", detail: `Commands do not run: ${wall.why}. The next one tries again` };
  if ("why" in wall) return { holds: "none", detail: `Commands can read KOS's keys: ${wall.why}` };
  if (wall.abi >= 6) return { holds: "all" };
  const leaves = wall.abi < 3 ? "stop KOS and empty its files and yours" : "stop KOS";
  return { holds: "part", leaves, detail: `Commands, daemons, modules and accounts can still ${leaves}: this kernel's Landlock is ${wall.abi}, and 6 is needed` };
}
