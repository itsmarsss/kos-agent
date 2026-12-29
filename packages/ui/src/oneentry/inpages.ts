import { join } from "node:path";
import { vi } from "vitest";

/**
 * A Chrome suite run a second time, from its own cases, as the app on an
 * iPhone's Home Screen: each page it builds starts by keeping one history
 * entry (`keepOneEntry`), before its own script, as main.tsx does. Called
 * before the suite is imported. Test-only.
 */
export function oneEntryInPages(): void {
  vi.doMock("esbuild", async (theirs) => {
    const esbuild = await theirs<typeof import("esbuild")>();
    return { ...esbuild, build: (options: import("esbuild").BuildOptions) => esbuild.build({ ...options, inject: [join(import.meta.dirname, "start.ts")] }) };
  });
}
