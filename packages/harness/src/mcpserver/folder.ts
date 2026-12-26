import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * How much an app's own folder takes unasked. Its key writes there with
 * nobody asked, and the disk is the owner's: past this, each more is the
 * owner's to decide, and what is there stays the app's to change.
 */
export const FOLDER_BYTES_MAX = 100_000_000;
export const FOLDER_FILES_MAX = 1000;

/** What is in a folder, folders counted as files are; no further than the most it may hold. */
function heldIn(folder: string): { bytes: number; files: number } {
  const held = { bytes: 0, files: 0 };
  const waiting = [folder];
  for (let dir = waiting.pop(); dir !== undefined; dir = waiting.pop()) {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      // Not made yet.
      continue;
    }
    for (const entry of entries) {
      held.files += 1;
      if (entry.isDirectory()) waiting.push(join(dir, entry.name));
      else held.bytes += sizeOf(join(dir, entry.name)) ?? 0;
      if (held.files > FOLDER_FILES_MAX || held.bytes > FOLDER_BYTES_MAX) return held;
    }
  }
  return held;
}

/** A file's bytes; undefined when there is none. */
export function sizeOf(path: string): number | undefined {
  return statSync(path, { throwIfNoEntry: false })?.size;
}

/** Whether a folder has room for `bytes` written at `path` in it. */
export function hasRoom(folder: string, path: string, bytes: number): boolean {
  const held = heldIn(folder);
  const there = sizeOf(path);
  return held.bytes - (there ?? 0) + bytes <= FOLDER_BYTES_MAX && (there !== undefined || held.files < FOLDER_FILES_MAX);
}
