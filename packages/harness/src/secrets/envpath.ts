import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The repository KOS runs from: packages/harness/dist/secrets (or src) up four. */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

/**
 * Where the env file is, or where one would go: the settings page needs a
 * path to write even when nothing has been saved yet. KOS_ENV_FILE when the
 * shell names one; else ~/.kos/env when it exists; else the .env at the
 * repository root, where an install made before ~/.kos/env keeps its keys;
 * else ~/.kos/env, a new install's, owner-only and outside any folder a
 * checkout may be synced or shared from.
 */
export function envFilePath(env: NodeJS.ProcessEnv = process.env, repo = REPO_ROOT): string {
  const named = env.KOS_ENV_FILE?.trim();
  if (named) return resolve(named);
  const kos = join(env.HOME || homedir(), ".kos", "env");
  const legacy = join(repo, ".env");
  return !existsSync(kos) && existsSync(legacy) ? legacy : kos;
}
