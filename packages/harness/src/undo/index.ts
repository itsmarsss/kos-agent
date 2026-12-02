import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";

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
  const base = env.KOS_UNDO_DIR?.trim() || join(homedir(), ".kos", "undo");
  return join(base, createHash("sha256").update(root).digest("hex").slice(0, 16));
}

export interface UndoStore {
  journal: UndoJournal;
  blobs: BlobStore;
  files: FileWatch;
}

/** A workspace's journal, its copies and the watch that fills them; nothing is made on disk until first used. */
export function openUndoStore(ws: Workspace, dir = undoDir(ws.root)): UndoStore {
  const blobs = new BlobStore(dir);
  return { journal: new UndoJournal(join(dir, "journal.sqlite")), blobs, files: new FileWatch(ws, blobs) };
}
