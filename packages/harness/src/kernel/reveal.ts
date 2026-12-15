import { execFile, execFileSync } from "node:child_process";
import { lstatSync, readdirSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

import type { Workspace } from "../store/workspace.js";
import { isReserved } from "./files.js";

/**
 * Show in Finder: a workspace file or folder selected in a Finder window on
 * the Mac the host runs on (`open -R`). It runs nothing; Open with the
 * default app is left out on purpose (docs/security.md, "Show in Finder").
 *
 * The owner's own act from the dashboard, never a tool: a route behind the
 * token, the write key and the cross-site check like every change, audited
 * by the caller. The path goes through the jail (no traversal, no link out),
 * never names KOS's own files or a hidden one, and is handed to
 * /usr/bin/open as one argument of an array, never through a shell. A
 * bundle is never shown, nor a folder that holds one: Finder showing a
 * folder registers the bundles in it with LaunchServices, which is how an
 * app an agent wrote would become the default for a kind of file.
 */

/** What runs `open`, and on which platform: the host's own unless a test gives another. */
export interface Opener {
  platform: NodeJS.Platform;
  run: (file: string, args: readonly string[]) => Promise<void>;
  /** Whether a folder carries the package bit: `packageBit` unless a test gives another. */
  isPackage?: (abs: string) => boolean;
}

const OPEN = "/usr/bin/open";
const RUN_MS = 10_000;

/** Names macOS treats as a bundle when they are folders: an app, a plug-in, an extension. */
export const BUNDLE = /\.(app|bundle|framework|plugin|appex|prefpane|saver|qlgenerator|kext|xpc|mdimporter|service|wdgt)$/i;

/** A name as a bundle's suffix is judged: trailing dots and spaces, which the disk may keep but a reader skips, taken off first. */
export const bundleNamed = (name: string): boolean => BUNDLE.test(name.replace(/[.\s]+$/u, ""));

const HAS_BUNDLE = 0x2000;

/**
 * Whether a folder carries Finder's package bit (kHasBundle in its
 * com.apple.FinderInfo), which makes it a bundle whatever it is named.
 * Read without following a link; no FinderInfo, or no xattr tool, is no bit.
 */
export function packageBit(abs: string): boolean {
  try {
    const hex = execFileSync("/usr/bin/xattr", ["-s", "-px", "com.apple.FinderInfo", abs], { stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }).toString().replace(/\s+/g, "");
    // The Finder flags are the big-endian half-word at byte 8, for a folder as for a file.
    const flags = Number.parseInt(hex.slice(16, 20), 16);
    return Number.isInteger(flags) && (flags & HAS_BUNDLE) !== 0;
  } catch {
    return false;
  }
}

export function hostOpener(): Opener {
  return {
    platform: process.platform,
    run: (file, args) =>
      new Promise((done, fail) => {
        execFile(file, [...args], { timeout: RUN_MS, windowsHide: true }, (err) => (err ? fail(err) : done()));
      }),
  };
}

/** Whether the host can show a file in Finder at all: only a Mac's has one. */
export const canReveal = (opener: Opener): boolean => opener.platform === "darwin";

export class RevealRefused extends Error {}

/** A folder entry that could be a bundle: named as one and anything but a plain file (a folder, or a link that may lead to one), or a folder with the package bit. Hidden entries too. */
function bundleIn(dir: string, isPackage: (abs: string) => boolean): string | undefined {
  try {
    return readdirSync(dir, { withFileTypes: true }).find((e) => (bundleNamed(e.name) && !e.isFile()) || (e.isDirectory() && isPackage(join(dir, e.name))))?.name;
  } catch {
    return undefined;
  }
}

/** The absolute path to show, or a refusal saying why. */
export function revealTarget(ws: Workspace, path: unknown, isPackage: (abs: string) => boolean = packageBit): string {
  if (typeof path !== "string" || path.trim() === "") throw new RevealRefused("path required");
  if (isAbsolute(path)) throw new RevealRefused("a workspace path, not an absolute one");
  const segments = path.replace(/\\/g, "/").split("/").filter((s) => s !== "" && s !== ".");
  if (!segments.length) throw new RevealRefused("the workspace itself is not shown; show a folder in it");
  if (segments.some((s) => s.startsWith("."))) throw new RevealRefused("hidden files are not shown");
  if (isReserved(ws.root, path)) throw new RevealRefused("KOS's own files are not shown");
  const abs = ws.resolve(path);
  let stat;
  try {
    stat = lstatSync(abs);
  } catch {
    throw new RevealRefused(`no such file or folder: ${path}`);
  }
  if (segments.some((s, i) => bundleNamed(s) && (i < segments.length - 1 || !stat.isFile()))) throw new RevealRefused("an app or other bundle is not shown in Finder");
  // A folder on the way, or the thing itself, that Finder takes for a package by its bit rather than its name.
  const folders = segments.map((_, i) => ws.resolve(segments.slice(0, i + 1).join("/"))).filter((p, i) => i < segments.length - 1 || stat.isDirectory());
  if (folders.some(isPackage)) throw new RevealRefused("an app or other bundle is not shown in Finder");
  const bundle = bundleIn(dirname(abs), isPackage);
  if (bundle) throw new RevealRefused(`this folder holds a bundle (${bundle}), which Finder would register; not shown`);
  return abs;
}

/** Shows it in Finder. Refused off a Mac, and for any path revealTarget refuses. */
export async function reveal(ws: Workspace, path: unknown, opener: Opener): Promise<{ path: string }> {
  if (!canReveal(opener)) throw new RevealRefused("only a Mac host can show a file in Finder");
  const abs = revealTarget(ws, path, opener.isPackage);
  await opener.run(OPEN, ["-R", abs]);
  return { path: path as string };
}
