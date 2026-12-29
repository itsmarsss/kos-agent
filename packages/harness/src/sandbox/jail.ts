import { existsSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

import { envFilePath } from "../secrets/envpath.js";
import { realOf, vaultDir } from "../secrets/vault.js";
import { bubblewrap, bwrapCommand } from "./bwrap.js";
import type { JailNat } from "./jailrun.js";
import { commandWall, landlock, landlockCommand, landlockForRun, type CommandWall } from "./landlock.js";
import { OWN_PROCESSES_ONLY } from "./processes.js";
import { BUT, KEPT_AT_TOP_RE } from "./topkept.js";
import { SET_AND_RUN } from "./walledenv.js";
import { backupFile, connectionsDir, registryFile } from "../connections/registry.js";
import { googleDir, googlePort } from "../google/account.js";

/**
 * How a shell command is kept inside the workspace.
 *
 * resolvePath() is the perimeter for every tool the harness writes, but a
 * shell is the owner's whole machine unless something outside the process
 * says otherwise. In the container the container says so. On the owner's
 * Mac, where iMessage keeps the host out of the container, the kernel's
 * own sandbox does: the command may read the system and write the
 * workspace, and the owner's home directory, where the keys, the mail and
 * this project's .env live, is not there at all. On bare Linux bubblewrap
 * does the same with namespaces and bind mounts (see bwrap.ts). Anywhere
 * else there is no jail, and the shell is refused rather than run unconfined.
 */

/**
 * The homes shut to a jailed program: the one HOME names, and the account's
 * own whatever HOME says. A host started with another HOME (a scratch host,
 * a service's unit) would otherwise leave the owner's real one open to read.
 */
export function shutHomes(account: () => string = () => userInfo().homedir): string[] {
  const homes = [homedir()];
  try {
    homes.push(account());
  } catch {
    // An account the system does not list has no home of its own.
  }
  return [...new Set(homes)].filter((home) => home !== "" && resolve(home) !== "/");
}

/** Every folder shut to a program jailed on macOS: this account's homes, everyone else's with what they share, and mounted disks. */
export function shutFolders(): string[] {
  return [...new Set([...shutHomes(), "/Users", "/Volumes"])];
}

export interface JailOptions {
  workspaceRoot: string;
  /** Folders whose contents the command must not see. `shutFolders` by default. */
  homes?: string[];
  platform?: NodeJS.Platform;
  /** True when the host itself runs in the container, which is the jail. */
  contained?: boolean;
  /**
   * True for a program the container alone does not hold: Landlock narrows it
   * there, as far as the kernel's can (landlock.ts). Every kind but a
   * build, which runs as the container lets it. `readyJail` is
   * awaited before such a run; where the kernel has none, `bare` says so.
   */
  landlock?: boolean;
  /** The bwrap that jails on Linux, or false for none: found and tried once when not given. */
  bubblewrap?: string | false;
  /** The NAT that gives a networked bwrap run its own network, or false for none: found when not given. */
  nat?: JailNat | false;
  /** Where it may write, and read back; the whole workspace by default. */
  writes?: string[];
  /** Under the workspace yet not to be read: KOS's own state, for a program that runs without asking. */
  hidden?: string[];
  /** Under the workspace yet not to be written: KOS's own settings and database, whatever path, glob or link names them; a folder ends in a slash. */
  readOnly?: string[];
  /** Whether the names kept at the workspace's top (topkept.ts) are not to be written, .kos aside, which readOnly names: on a Mac one not there yet either, under bubblewrap one there when the run starts and no link. Landlock holds them for every run. */
  keptTop?: boolean;
  /** Inside a read-only folder yet writable again: KOS's temp and caches under its own state. Or beside the workspace, or holding it: what is read-only in it stays so. */
  writableWithin?: string[];
  /** Regexes over absolute paths not to be written, wherever they fall: a repository's config and hooks. */
  unwritable?: string[];
  /** Regexes over absolute paths not to be read, wherever they fall. */
  unreadable?: string[];
  /**
   * True to keep the program from reaching past the sandbox through the
   * system's daemons too: no signal past its own process group, and only the
   * mach services a plain program needs, so no LaunchServices, pasteboard or
   * other daemon does its bidding. Apple Events, preference writes and the
   * hand-off programs are denied to every jailed program, sealed or not.
   * Under bubblewrap every run is sealed: its own namespaces, no /run.
   */
  sealed?: boolean;
  /** Mach services a sealed program may look up besides the plain ones: com.apple.dnssd.service to resolve names. */
  services?: string[];
  /** Readable although under a denied home: an interpreter's own libraries. */
  reads?: string[];
  /**
   * False for a program that must not reach the network at all; "local" for
   * one that may reach this machine (a test server it starts) and nothing
   * past it. KOS's own ports are refused either way, and never bound.
   */
  network?: boolean | "local";
  /**
   * KOS's own ports, which no jailed program may connect to, on any address
   * (a v4 address in v6 form included): see `kosPorts`.
   */
  kosPorts?: number[];
  /**
   * True to let it reach unix sockets outside the workspace on macOS, and
   * through them programs outside the sandbox: only for a command the owner
   * was told that of. Under bubblewrap no such socket is there.
   */
  outsideSockets?: boolean;
  /** Files and folders never read, wherever they are: see `kosSecretFiles`. */
  secretFiles?: string[];
}

/** Where the Chrome of a KOS before the pipe listened: one a crash left running still would, signed in, until it is next replaced. */
const OLD_CHROME_PORT = 9225;

/** Where a Node program sent SIGUSR1 opens its debugger. */
const NODE_DEBUGGER_PORT = 9229;

/** A port named in the environment, or the default. */
function portIn(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n < 65_536 ? n : fallback;
}

/**
 * Every port KOS itself listens on, as this host was started: the API, the
 * sites server after it, the Wi-Fi listener for phones (the API's plus two
 * unless KOS_DEVICE_LAN_PORT says), and the Google sign-in's callback (4327
 * unless KOS_GOOGLE_PORT says), where a code handed in would sign KOS in. Two
 * more KOS never listens on, refused in case: where an older KOS's Chrome did,
 * and where a Node program opens its debugger (cli's debugger.ts).
 */
export function kosPorts(env: NodeJS.ProcessEnv = process.env): number[] {
  const api = portIn(env.KOS_PORT, 4317);
  return [...new Set([api, api + 1, portIn(env.KOS_DEVICE_LAN_PORT, api + 2), OLD_CHROME_PORT, googlePort(env), NODE_DEBUGGER_PORT])];
}

/**
 * Files no jailed program may read wherever they are: this boot's write key,
 * the env file wherever it is (envFilePath), KOS's keys under every home's
 * ~/.kos, HOME's own even where HOME is "/", and the secrets vault's folder
 * (with its key and scrub index) and sequence record wherever KOS_VAULT_DIR puts them, and
 * the Google sign-in wherever KOS_GOOGLE_DIR puts it, and the owner's
 * connected accounts and their record wherever KOS_CONNECTIONS_DIR puts them.
 */
export function kosSecretFiles(env: NodeJS.ProcessEnv = process.env, homes: readonly string[] = shutHomes()): string[] {
  // Real, so a vault folder reached through a link is denied where it really is.
  const vault = realOf(vaultDir(env));
  const kos = [homedir(), ...homes].map((home) => realOf(resolve(home, ".kos")));
  // One in a ~/.kos is shut with that folder.
  const envFile = realOf(envFilePath(env));
  return [...new Set([env.KOS_WRITE_KEY_FILE?.trim(), kos.some((folder) => envFile.startsWith(`${folder}${sep}`)) ? undefined : envFile, env.KOS_WEBPUSH_KEY_FILE?.trim() ? resolve(env.KOS_WEBPUSH_KEY_FILE.trim()) : undefined, env.KOS_APNS_KEY_FILE?.trim() ? resolve(env.KOS_APNS_KEY_FILE.trim()) : undefined, env.KOS_UNDO_DIR?.trim() ? realOf(env.KOS_UNDO_DIR.trim()) : undefined, ...kos, vault, `${vault}.seq`, resolve(googleDir(env)), `${resolve(googleDir(env))}.settings.json`, realOf(connectionsDir(env)), registryFile(realOf(connectionsDir(env))), backupFile(realOf(connectionsDir(env)))].filter((p): p is string => !!p))];
}

export interface JailedCommand {
  file: string;
  args: string[];
  /** A wall is put up before the program runs: started only with `walledEnv` of its environment. Absent, there is none, and it is started with its own. */
  walled?: true;
  /** Why the container alone holds it, where Landlock was asked for and the kernel has none: to be told, never kept quiet. */
  bare?: string;
  /**
   * Undoes what jailing it put in place, once the program has ended (see
   * placeholder.ts), and says what it moved out of the workspace after a
   * run nobody approved (see gitwatch.ts).
   */
  release?: () => Released;
}

/** What a jailed run's release did after it: see gitwatch.ts. */
export interface Released {
  /** Git control the run planted, moved to .kos/quarantine (or removed), from the workspace. */
  quarantined: string[];
  /** Planted control that could be neither moved nor removed: unapproved runs there are refused while it stands. */
  quarantineFailed: string[];
}

/** Quote for a sandbox profile string: backslashes and double quotes. */
function sb(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** Both spellings of a path on macOS, where /tmp and /var are links into /private. */
function spellings(path: string): string[] {
  const abs = resolve(path);
  return abs.startsWith("/private/") ? [abs, abs.slice("/private".length)] : [abs, `/private${abs}`];
}

/** Each path, both spellings, as subpath filters. */
function subpaths(paths: string[]): string {
  return paths.flatMap(spellings).map((p) => `(subpath ${sb(p)})`).join(" ");
}

/** The mach services a sealed program may look up: name lookup, notifications, logging. */
const SEALED_SERVICES = [
  "com.apple.system.opendirectoryd.libinfo",
  "com.apple.system.notification_center",
  "com.apple.system.logger",
  "com.apple.logd",
  "com.apple.diagnosticd",
];

/**
 * The system's own ways out of the sandbox, programs that hand their work
 * to something outside it: an app launched through LaunchServices, a
 * script or workflow run by another process, a preference written for an
 * app to act on, a launchd job started.
 */
export const HANDOFF_PROGRAMS = ["/usr/bin/open", "/usr/bin/osascript", "/usr/bin/automator", "/usr/bin/shortcuts", "/usr/bin/defaults", "/bin/launchctl"];

/**
 * Held for every jailed program, an approved or remembered run included: no
 * Apple Event to an app, no preference written, none of the hand-off
 * programs run, no launchd job made, and no look into a process outside the
 * run nor signal to one. Mach lookups
 * stay open, which builds and test servers need; LaunchServices is still
 * reachable through them by a program that calls it itself rather than
 * through /usr/bin/open: the README's Constraints name that residual.
 * A run signals its own processes in whatever group, as a test runner stops
 * its server; one an earlier run left is the owner's to stop (docs/security.md).
 */
const HELD = [
  "(deny appleevent-send)",
  "(deny user-preference-write)",
  "(deny job-creation)",
  `(deny process-exec ${HANDOFF_PROGRAMS.map((p) => `(literal ${sb(p)})`).join(" ")})`,
  ...OWN_PROCESSES_ONLY,
];

/**
 * A program with the network open reaches unix sockets in the workspace
 * alone, and the resolver's: Docker's or a terminal multiplexer's runs what
 * it is sent outside the sandbox, and ssh-agent signs in as the owner.
 * Without the network it reaches none.
 */
function ownSocketsOnly(workspace: string): string[] {
  return ["(deny network-outbound (remote unix-socket))", `(allow network-outbound (literal "/private/var/run/mDNSResponder") ${workspace})`];
}

/** Sealed besides: no signal to a process group of its own making either, and only the mach services a plain program needs and those named, so no daemon does its bidding. */
function sealedRules(extra: readonly string[]): string[] {
  const services = [...new Set([...SEALED_SERVICES, ...extra])];
  return ["(deny signal (target others))", "(deny mach-lookup)", `(allow mach-lookup ${services.map((name) => `(global-name ${sb(name)})`).join(" ")})`];
}

/**
 * The profile: everything allowed, then writes denied except in the
 * workspace (or the folders named), then the home directories denied for
 * reading except the workspace, which may itself be under one, then what is
 * hidden inside the workspace, then the writable folders carved back out of
 * that, then what is read-only inside it. A later rule wins over an earlier one, which is what lets the
 * workspace be carved back out of a denied home. No temp tree is opened up:
 * the child's TMPDIR is inside the workspace, and a program that insists on
 * /tmp fails where it can be seen.
 */
/**
 * The network a jailed program has. Every program is kept off KOS's own
 * ports, to connect to (on any address, a v4 one in v6 form included) and
 * to bind (so it cannot squat on one while KOS restarts). "local" allows
 * this machine and nothing past it, the order mattering: a later rule wins.
 */
function networkRules(network: JailOptions["network"], ports: readonly number[]): string[] {
  const kos = [
    ...ports.map((p) => `(deny network-outbound (remote ip ${sb(`*:${p}`)}))`),
    ...ports.map((p) => `(deny network-bind (local ip ${sb(`*:${p}`)}))`),
  ];
  if (network === false) return ["(deny network*)"];
  if (network === "local") {
    return ["(deny network*)", '(allow network* (remote ip "localhost:*"))', '(allow network-bind (local ip "localhost:*"))', '(allow network-inbound (local ip "localhost:*"))', ...kos];
  }
  return kos;
}

/** Whether a folder is a path, or holds it. */
const holds = (folder: string, path: string): boolean => path === folder || path.startsWith(folder.endsWith(sep) ? folder : `${folder}${sep}`);

/** The folders that hold a path, up to `outer`, itself among them. */
function upTo(outer: string, path: string): string[] {
  const at = dirname(path);
  return at === path || !holds(outer, at) ? [] : [at, ...upTo(outer, at)];
}

/** The names kept at the workspace's top, there yet or not, but for those a run may write and KOS's own folder. */
function topRule(root: string): string {
  const roots = spellings(realOf(root));
  const top = roots.map((at) => `(regex #"^${regexOf(at)}/${KEPT_AT_TOP_RE}(/|$)")`).join(" ");
  return `(deny file-write* (require-all (require-any ${top}) (require-not (require-any ${subpaths([...BUT, ".kos"].map((name) => join(realOf(root), name)))}))))`;
}

/** A path as a regex matching it exactly, for the jail's rules. */
export function regexOf(path: string): string {
  return path.replace(/[.^$*+?()[\]{}|\\]/g, "\\$&");
}

export function sandboxProfile(options: JailOptions): string {
  const homes = options.homes ?? shutFolders();
  const ws = subpaths([options.workspaceRoot]);
  const writes = options.writes ? subpaths(options.writes) : ws;
  const shut = (options.readOnly ?? []).map(realOf);
  const [inside, around] = [true, false].map((is) => (options.writableWithin ?? []).filter((path) => shut.some((p) => holds(p, realOf(path))) === is)) as [string[], string[]];
  // Each folder from such a one down to what it holds read-only stays in its place: moved away, another could be put there.
  const above = [...new Set(around.map(realOf).flatMap((outer) => shut.filter((path) => holds(outer, path)).flatMap((path) => upTo(outer, path))))];
  const lines = [
    "(version 1)",
    "(allow default)",
    ...networkRules(options.network, options.kosPorts ?? kosPorts()),
    ...((options.network ?? true) === true && !options.outsideSockets ? ownSocketsOnly(ws) : []),
    "(deny file-write*)",
    `(allow file-write* ${writes} (literal "/dev/null") (literal "/dev/tty"))`,
    // Each home as named and where it really is: a home reached through a link is denied at its real place too.
    ...[...new Set(homes.flatMap((h) => [resolve(h), realOf(h)]))].map((h) => `(deny file-read* (subpath ${sb(h)}))`),
    `(allow file-read* ${[ws, ...(options.reads?.length ? [subpaths(options.reads)] : [])].join(" ")})`,
    ...(options.hidden?.length ? [`(deny file-read* ${subpaths(options.hidden)})`] : []),
    ...(options.writes?.length ? [`(allow file-read* ${writes})`] : []),
    // The later rule wins: a folder that holds what is read-only is opened before that is shut, one inside it after.
    ...(around.length ? [`(allow file-write* ${subpaths(around)})`] : []),
    ...(options.readOnly?.length ? [`(deny file-write* ${subpaths(options.readOnly)})`] : []),
    ...(above.length ? [`(deny file-write* ${above.flatMap(spellings).map((p) => `(literal ${sb(p)})`).join(" ")})`] : []),
    ...(inside.length ? [`(allow file-write* ${subpaths(inside)})`] : []),
    ...(options.keptTop ? [topRule(options.workspaceRoot)] : []),
    ...(options.unwritable?.length ? [`(deny file-write* ${options.unwritable.map((r) => `(regex #"${r}")`).join(" ")})`] : []),
    ...(options.unreadable?.length ? [`(deny file-read* ${options.unreadable.map((r) => `(regex #"${r}")`).join(" ")})`] : []),
    // Last, so no allow above carves them back out.
    ...((options.secretFiles ?? kosSecretFiles()).length ? [`(deny file-read* ${subpaths(options.secretFiles ?? kosSecretFiles())})`] : []),
    "(allow file-read-metadata)",
    ...HELD,
    ...(options.sealed ? sealedRules(options.services ?? []) : []),
    "",
  ];
  return lines.join("\n");
}

export function isContained(): boolean {
  return process.env.KOS_CONTAINED === "1" || existsSync("/.dockerenv");
}

/** True where KOS has a jail of its own, not the container's: macOS's sandbox, or a working bubblewrap on Linux. */
export function ownJail(platform: NodeJS.Platform = process.platform, bwrap?: string | false): boolean {
  return platform === "darwin" || (platform === "linux" && !!(bwrap ?? bubblewrap()));
}

/** Whether the programs KOS starts here run in that jail, so what it hides is hidden from them; bubblewrap holds in the container too. */
export function ownJailHolds(platform: NodeJS.Platform = process.platform, bwrap?: string | false, contained: boolean = isContained()): boolean {
  return ownJail(platform, bwrap) && (platform === "linux" || !contained);
}

/** How far a command is held in the container, as last found; nothing to say outside it. */
export function containerWall(contained: boolean = isContained()): CommandWall | undefined {
  if (!contained) return undefined;
  return ownJailHolds(process.platform, undefined, true) ? { holds: "all" } : commandWall(landlock());
}

/** Looks for the container's Landlock where it is not known yet, without blocking the host: awaited before a run it is to hold. */
export async function readyJail(options: Pick<JailOptions, "contained" | "platform" | "bubblewrap"> = {}): Promise<void> {
  if (!(options.contained ?? isContained()) || (options.platform ?? process.platform) !== "linux" || (options.bubblewrap ?? bubblewrap())) return;
  await landlockForRun();
}

/** KOS could not find out what holds a program here, so it was not run: looked for again meanwhile, so the next try may. */
export class WallUnsure extends Error {}

/** How long a program waits, when KOS could not tell what holds it here, before it is tried again. */
export const LOOK_AGAIN_MS = 15_000;

/** Starts again what `WallUnsure` stopped, a while after it was last told of one: one wait, however many it stopped. */
export function lookAgain(start: () => unknown, ms = LOOK_AGAIN_MS): () => void {
  let waiting: NodeJS.Timeout | undefined;
  return () => {
    waiting ??= setTimeout(() => {
      waiting = undefined;
      start();
    }, ms).unref();
  };
}

/** A program and its arguments, jailed for this platform. */
export function jailedProgram(file: string, args: string[], options: JailOptions): JailedCommand {
  const platform = options.platform ?? process.platform;
  // Bubblewrap where it works, the container included: it narrows what the container allows.
  const bwrap = platform === "linux" ? (options.bubblewrap ?? bubblewrap()) : undefined;
  if (bwrap) return bwrapCommand(bwrap, file, args, { ...options, secretFiles: options.secretFiles ?? kosSecretFiles() });
  // The container is the jail. Landlock narrows a run in it, but not off KOS's ports or the network, so shell.run is never Auto's in it.
  if (options.contained ?? isContained()) {
    const wall = options.landlock && platform === "linux" ? landlock() : undefined;
    // Only the kernel's own no lets a run go without the wall.
    if (wall && "why" in wall && wall.unsure) {
      void landlockForRun();
      throw new WallUnsure(`not run, as its sandbox could not be set up: ${wall.why}. Try again`);
    }
    if (wall && "abi" in wall) return landlockCommand(wall, file, args, { ...options, homes: options.homes ?? shutHomes(), secretFiles: options.secretFiles ?? kosSecretFiles() });
    return { file, args, ...(wall ? { bare: wall.why } : {}) };
  }
  if (platform === "darwin") {
    return { file: "/usr/bin/sandbox-exec", args: ["-p", sandboxProfile(options), "/bin/dash", "-c", SET_AND_RUN, "kos", file, ...args], walled: true };
  }
  throw new Error("this needs a jail: install bubblewrap (bwrap), run the host in the container (docker compose up), or run on macOS");
}

/** The process to spawn for a shell command, jailed for this platform. */
export function jailedCommand(command: string, options: JailOptions): JailedCommand {
  return jailedProgram("/bin/sh", ["-c", command], options);
}
