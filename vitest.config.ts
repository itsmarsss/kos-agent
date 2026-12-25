import { defineConfig } from "vitest/config";
import ByTime from "./scripts/ci/sequencer.js";

/**
 * Root test config. `.claude/` is excluded because agent worktrees live there:
 * they hold full copies of the tree at other commits, and collecting their
 * specs produces failures that look like this checkout's but are not.
 * A sharded run (CI) is split by recorded time (scripts/ci/sequencer.ts).
 * vitest.setup.ts stops what a Chrome test left running as its worker goes.
 */
export default defineConfig({
  test: {
    sequence: { sequencer: ByTime },
    globalSetup: ["./vitest.home-setup.ts"],
    setupFiles: ["./vitest.setup.ts"],
    // A stylesheet imported as text (?raw) is text a frame is given, so it is read as the build reads it, not emptied.
    css: { include: [/\.css\?raw$/] },
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/dist.next/**",
      "**/dist.old/**",
      "**/.claude/**",
      "**/.git/**",
    ],
  },
});
