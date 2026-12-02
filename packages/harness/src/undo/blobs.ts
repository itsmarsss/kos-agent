import { createHash, randomBytes } from "node:crypto";
import { closeSync, constants, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

/** The most a workspace's journal keeps on disk: past it nothing more is copied, and the sweep forgets the oldest turns. */
export const UNDO_BYTES_MAX = 1024 * 1024 * 1024;

/** How long a measure of the journal's size is trusted before it is taken again. */
const SIZE_FRESH_MS = 60_000;

/**
 * Content-addressed copies of files as they were before a turn changed them.
 *
 * Kept beside the journal in KOS's own home, outside the workspace, so no
 * file tool, jailed program or sql statement can read or rewrite them. A
 * file is first staged (a clone where the disk can, so a folder watched
 * before a run costs little), then kept under its hash only if the call
 * changed it; the rest of the stage is dropped.
 */
export class BlobStore {
  private readonly blobs: string;
  private readonly stages: string;
  private ready = false;

  /**
   * Nothing is made on disk until a file is first staged: a workspace that
   * never changes a file has no folder here. `clone` makes a copy-on-write
   * clone or throws where the disk cannot (the default: COPYFILE_FICLONE_FORCE).
   */
  constructor(
    private readonly dir: string,
    private readonly clone: (from: string, to: string) => void = (from, to) => copyFileSync(from, to, constants.COPYFILE_FICLONE_FORCE),
  ) {
    this.blobs = join(dir, "blobs");
    this.stages = join(dir, "stage");
  }

  private ensure(): void {
    if (this.ready) return;
    mkdirSync(this.blobs, { recursive: true, mode: 0o700 });
    // A stage left by a host that stopped mid-call is nobody's.
    rmSync(this.stages, { recursive: true, force: true });
    mkdirSync(this.stages, { recursive: true, mode: 0o700 });
    this.ready = true;
  }

  /** A fresh folder to stage one call's files in. */
  stage(): string {
    this.ensure();
    const dir = join(this.stages, randomBytes(6).toString("hex"));
    mkdirSync(dir, { mode: 0o700 });
    return dir;
  }

  /**
   * A copy of `abs` in a stage: a clone, which costs almost nothing on a
   * disk that shares blocks (APFS, btrfs); where none can be made, a real
   * copy only if `realLeft` bytes allow it, else nothing. Says which.
   */
  copyInto(stage: string, abs: string, n: number, size: number, realLeft: number): { path: string; cloned: boolean } | undefined {
    const to = join(stage, String(n));
    try {
      this.clone(abs, to);
      return { path: to, cloned: true };
    } catch {
      rmSync(to, { force: true });
    }
    if (size > realLeft) return undefined;
    copyFileSync(abs, to);
    return { path: to, cloned: false };
  }

  private measured?: { bytes: number; at: number };

  /** Whether the journal is past its cap, measured at most once a minute. */
  full(now = Date.now()): boolean {
    if (!this.measured || now - this.measured.at > SIZE_FRESH_MS) this.measured = { bytes: this.bytes(), at: now };
    return this.measured.bytes > UNDO_BYTES_MAX;
  }

  /** Bytes this workspace's journal holds on disk: its copies and its database. */
  bytes(): number {
    const sizeOf = (path: string): number => {
      try {
        return statSync(path).size;
      } catch {
        return 0;
      }
    };
    const copies = existsSync(this.blobs) ? readdirSync(this.blobs).reduce((sum, name) => sum + sizeOf(join(this.blobs, name)), 0) : 0;
    return copies + ["journal.sqlite", "journal.sqlite-wal", "journal.sqlite-shm"].reduce((sum, f) => sum + sizeOf(join(this.dir, f)), 0);
  }

  /** Keep a staged copy under its hash, moving it there; the hash. */
  keep(staged: string): string {
    const sha = hashFile(staged);
    const at = this.path(sha);
    if (existsSync(at)) rmSync(staged, { force: true });
    else renameSync(staged, at);
    return sha;
  }

  /** Where a kept copy is, by its hash. */
  path(sha: string): string {
    if (!/^[0-9a-f]{64}$/.test(sha)) throw new Error("not a blob hash");
    return join(this.blobs, sha);
  }

  has(sha: string): boolean {
    return existsSync(this.path(sha));
  }

  drop(stage: string): void {
    rmSync(stage, { recursive: true, force: true });
  }

  /** Remove every kept copy no live journal entry names; how many went. */
  sweep(live: ReadonlySet<string>): number {
    if (!existsSync(this.blobs)) return 0;
    let removed = 0;
    for (const name of readdirSync(this.blobs)) {
      if (live.has(name)) continue;
      rmSync(join(this.blobs, name), { force: true });
      removed += 1;
    }
    return removed;
  }
}

/** A file's SHA-256, read a megabyte at a time. */
export function hashFile(abs: string): string {
  const hash = createHash("sha256");
  const fd = openSync(abs, "r");
  try {
    const buf = Buffer.allocUnsafe(1 << 20);
    for (let n = readSync(fd, buf, 0, buf.length, null); n > 0; n = readSync(fd, buf, 0, buf.length, null)) {
      hash.update(buf.subarray(0, n));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest("hex");
}
