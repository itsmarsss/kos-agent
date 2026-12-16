import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Every test run gets a home of its own, removed when the run ends. KOS
 * keeps its state under ~/.kos (undo journals, run files, iMessage locks,
 * connections, the Google sign-in, the vault, the write key), each found
 * from os.homedir(), which follows HOME; a test must never read or write
 * the owner's. Workers and the processes tests start inherit it.
 *
 * A path override set in the shell running the tests would lead back to
 * the owner's files, so each is dropped; the undo journal, accounts and
 * Google sign-in are named outright, as a kernel reads them by override.
 */
const OVERRIDES = [
  "KOS_VAULT_DIR",
  "KOS_WRITE_KEY_FILE",
  "KOS_ENV_FILE",
  "KOS_WORKSPACE",
  "KOS_DEVICE_KEY_FILE",
  "KOS_DEVICE_LOCAL_KEY_FILE",
  "KOS_DEVICE_LAN_CERT_FILE",
  "KOS_APNS_KEY_FILE",
  "KOS_WEBPUSH_KEY_FILE",
  "KOS_UPDATE_DIR",
];

export default function setup(): () => void {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "kos-test-home-")));
  const kos = join(home, ".kos");
  mkdirSync(kos, { mode: 0o700 });
  for (const name of OVERRIDES) delete process.env[name];
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.KOS_UNDO_DIR = join(kos, "undo");
  process.env.KOS_CONNECTIONS_DIR = join(kos, "connections");
  process.env.KOS_GOOGLE_DIR = join(kos, "google");
  return () => rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
