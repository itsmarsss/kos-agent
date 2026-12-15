import { execFile } from "node:child_process";
import { lstatSync } from "node:fs";
import { extname, isAbsolute } from "node:path";

import type { Workspace } from "../store/workspace.js";
import { isReserved } from "./files.js";

/**
 * Handing a workspace file to the Mac the host runs on: Show in Finder
 * (`open -R`), and Open with the default app (`open`) for a document.
 *
 * The owner's own act from the dashboard, never a tool: a route behind the
 * token, the write key and the cross-site check like every change, audited
 * by the caller. The path goes through the jail (no traversal, no link out),
 * never names KOS's own files or a hidden one, and is handed to
 * /usr/bin/open as one argument of an array, never through a shell. Opening
 * runs whatever app claims the file, so only a plain document by an
 * allowlisted extension is opened: no bundle, no script, nothing with an
 * execute bit (docs/security.md, "Show in Finder").
 */

export type HandOff = "reveal" | "open";

/** What runs `open`, and on which platform: the host's own unless a test gives another. */
export interface Opener {
  platform: NodeJS.Platform;
  run: (file: string, args: readonly string[]) => Promise<void>;
}

const OPEN = "/usr/bin/open";
const RUN_MS = 10_000;

export function hostOpener(): Opener {
  return {
    platform: process.platform,
    run: (file, args) =>
      new Promise((done, fail) => {
        execFile(file, [...args], { timeout: RUN_MS, windowsHide: true }, (err) => (err ? fail(err) : done()));
      }),
  };
}

/** Whether the host can hand a file to Finder at all: only a Mac's has one. */
export const canHandOff = (opener: Opener): boolean => opener.platform === "darwin";

/**
 * The extensions Open with the default app takes: documents, pictures and
 * media whose default apps only show them. Not HTML or SVG (a browser runs
 * their scripts from file://), not a macro-carrying Office format, not a
 * script, a bundle, a shortcut (.webloc, .inetloc, .fileloc) or a terminal
 * file (.command, .terminal, .tool): those are refused by being absent.
 */
export const OPENABLE = new Set([
  ".md", ".markdown", ".txt", ".rtf", ".csv", ".tsv", ".log", ".json", ".yaml", ".yml",
  ".pdf", ".docx", ".doc", ".xlsx", ".xls", ".pptx", ".ppt", ".pages", ".numbers", ".key", ".odt", ".ods", ".odp",
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".heic", ".tif", ".tiff", ".bmp",
  ".mp3", ".m4a", ".aac", ".wav", ".flac", ".ogg", ".mp4", ".m4v", ".mov", ".webm",
]);

export class HandOffRefused extends Error {}

/** The absolute path to hand over, or a refusal saying why. */
export function handOffTarget(ws: Workspace, path: unknown, how: HandOff): string {
  if (typeof path !== "string" || path.trim() === "") throw new HandOffRefused("path required");
  if (isAbsolute(path)) throw new HandOffRefused("a workspace path, not an absolute one");
  const segments = path.replace(/\\/g, "/").split("/").filter((s) => s !== "" && s !== ".");
  if (segments.some((s) => s.startsWith("."))) throw new HandOffRefused("hidden files are not handed out");
  if (isReserved(ws.root, path)) throw new HandOffRefused("KOS's own files are not handed out");
  const abs = ws.resolve(path);
  let stat;
  try {
    stat = lstatSync(abs);
  } catch {
    throw new HandOffRefused(`no such file or folder: ${path}`);
  }
  if (how === "reveal") return abs;
  if (!stat.isFile()) throw new HandOffRefused("only a document opens in its app; use Show in Finder");
  if ((stat.mode & 0o111) !== 0) throw new HandOffRefused("an executable file is not opened; use Show in Finder");
  if (!OPENABLE.has(extname(abs).toLowerCase())) throw new HandOffRefused("this kind of file is not opened from KOS; use Show in Finder");
  return abs;
}

/** Hands the file over. Refused off a Mac, and for any path handOffTarget refuses. */
export async function handOff(ws: Workspace, path: unknown, how: HandOff, opener: Opener): Promise<{ path: string; how: HandOff }> {
  if (!canHandOff(opener)) throw new HandOffRefused("only a Mac host can show a file in Finder");
  const abs = handOffTarget(ws, path, how);
  await opener.run(OPEN, how === "reveal" ? ["-R", abs] : [abs]);
  return { path: path as string, how };
}
