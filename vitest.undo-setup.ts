import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Every test's undo journals, connected accounts and older Google sign-in
 * in one folder of its own, removed when the run ends: a kernel keeps its
 * journal in KOS's home (undo/index.ts) and moves ~/.kos/google into
 * ~/.kos/connections at boot (connections/registry.ts), and a test must
 * never read or write the owner's.
 */
export default function setup(): () => void {
  const dir = mkdtempSync(join(tmpdir(), "kos-undo-test-"));
  process.env.KOS_UNDO_DIR = dir;
  process.env.KOS_CONNECTIONS_DIR = join(dir, "connections");
  process.env.KOS_GOOGLE_DIR = join(dir, "google");
  return () => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
