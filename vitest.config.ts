import { defineConfig } from "vitest/config";

/**
 * Root test config. `.claude/` is excluded because agent worktrees live there:
 * they hold full copies of the tree at other commits, and collecting their
 * specs produces failures that look like this checkout's but are not.
 * vitest.setup.ts stops what a Chrome test left running as its worker goes.
 */
export default defineConfig({
  test: {
    globalSetup: ["./vitest.undo-setup.ts"],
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
