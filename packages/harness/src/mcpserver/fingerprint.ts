import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";

import type { CronJob } from "../cron/types.js";
import type { Fact } from "../memory/facts.js";

/**
 * What a delete's preview stood for, as a short mark kept on the ask: the
 * owner says yes to the thing they were shown, and the delete is refused
 * when the thing under that name is another by then (swapped, rewritten,
 * edited). Compared, never shown.
 */

/** Content read for one mark, in all; past it, a file's size and time stand for it. */
const HASHED_MAX = 16 * 1024 * 1024;
/** Entries under one folder: past it, a delete is the owner's to do by hand. */
const ENTRIES_MAX = 10_000;

/** What one mark has left to read. */
interface Left {
  bytes: number;
  entries: number;
}

function mark(parts: readonly unknown[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function entryMark(abs: string, left: Left): unknown[] {
  if ((left.entries -= 1) < 0) throw new Error(`that folder holds more than ${ENTRIES_MAX} entries: ask for a part of it`);
  const st = lstatSync(abs);
  // A link is where it points, never what is there: nothing is followed out of the folder.
  if (st.isSymbolicLink()) return ["link", readlinkSync(abs)];
  if (st.isDirectory()) {
    // The whole listing, in a fixed order: each entry's name and its own mark.
    return ["folder", readdirSync(abs).sort().map((name) => [name, entryMark(join(abs, name), left)])];
  }
  if (st.size > left.bytes) return ["file", st.size, st.mtimeMs];
  left.bytes -= st.size;
  return ["file", st.size, createHash("sha256").update(readFileSync(abs)).digest("hex")];
}

/** A file by its size and content; a folder by everything under it. */
export function fileMark(abs: string): string {
  return mark(entryMark(abs, { bytes: HASHED_MAX, entries: ENTRIES_MAX }));
}

/** How many files a folder holds, all the way down. */
export function filesUnder(abs: string): number {
  return readdirSync(abs, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory()).length;
}

/** A schedule by what the owner set or could have seen of it: everything but when it was touched and ran. */
export function scheduleMark({ updatedAt: _touched, lastRunAt: _ran, ...job }: CronJob): string {
  return mark(Object.entries(job).sort(([a], [b]) => (a < b ? -1 : 1)));
}

export function claimMark(claim: Fact): string {
  return mark([claim.scope, claim.key, claim.value, claim.source ?? null]);
}
