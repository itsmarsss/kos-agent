import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join, sep } from "node:path";

import { realOf } from "../secrets/vault.js";
import type { Workspace } from "../store/workspace.js";
import { BlobStore } from "./blobs.js";
import { FileWatch } from "./files.js";
import { UndoJournal } from "./journal.js";

export { UndoRecorder, type CallPlace } from "./recorder.js";
export { TurnUndo } from "./undo.js";
export type { TurnRef } from "./journal.js";

/** How long a turn's journal is kept by default, in days (Behaviour: undoDays). */
export const UNDO_DAYS_DEFAULT = 14;

/**
 * Where a workspace's journal lives: KOS's home, never the workspace, one
 * folder per workspace so two never share pre-images.
 */
export function undoDir(root: string, env: NodeJS.ProcessEnv = process.env): string {
  const base = realOf(undoBase(env));
  const ws = realOf(root);
  // Inside the workspace a program or a file tool could read a pre-image, or plant one to be restored.
  if (base === ws || base.startsWith(`${ws}${sep}`)) throw new Error(`KOS_UNDO_DIR (${base}) is inside the workspace; the undo journal must live outside it`);
  return join(base, createHash("sha256").update(root).digest("hex").slice(0, 16));
}

/** The folder every workspace's journal sits under. */
export function undoBase(env: NodeJS.ProcessEnv = process.env): string {
  return env.KOS_UNDO_DIR?.trim() || join(homedir(), ".kos", "undo");
}

export interface UndoStore {
  journal: UndoJournal;
  blobs: BlobStore;
  files: FileWatch;
}

/** A workspace's journal, its copies and the watch that fills them; nothing is made on disk until first used. */
export function openUndoStore(ws: Workspace, dir = undoDir(ws.root), options: { free?: () => number } = {}): UndoStore {
  if (process.platform === "darwin" && !process.env.KOS_UNDO_DIR?.trim()) keepOutOfBackups(undoBase());
  const blobs = new BlobStore(dir);
  return { journal: new UndoJournal(join(dir, "journal.sqlite")), blobs, files: new FileWatch(ws, blobs, options.free ? { free: options.free } : {}) };
}

/**
 * Pre-images are short-lived copies of what a turn replaced, secrets and
 * all: Time Machine is told to leave them out. Best effort; a sticky
 * exclusion needs no permission.
 */
function keepOutOfBackups(base: string): void {
  try {
    mkdirSync(base, { recursive: true, mode: 0o700 });
    execFile("tmutil", ["addexclusion", base], { timeout: 10_000 }, () => undefined);
  } catch {
    // No folder, no tmutil: nothing to exclude it from.
  }
}
