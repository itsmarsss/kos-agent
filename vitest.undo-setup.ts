import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Every test's undo journals in one folder of its own, removed when the run
 * ends: a kernel keeps its journal in KOS's home (undo/index.ts), which a
 * test must never write to.
 */
export default function setup(): () => void {
  const dir = mkdtempSync(join(tmpdir(), "kos-undo-test-"));
  process.env.KOS_UNDO_DIR = dir;
  return () => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
