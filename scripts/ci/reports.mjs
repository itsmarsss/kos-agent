// Reads the shards' vitest JSON reports, one folder per shard as download-artifact lays them out; a shard may hold several.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** @returns {{ name: string, files: { path: string, seconds: number, tests: number, skipped: number, passed: boolean }[] }[]} */
export function readReports(dir) {
  return readdirSync(dir)
    .sort()
    .map((name) => {
      const results = readdirSync(join(dir, name)).flatMap((report) => JSON.parse(readFileSync(join(dir, name, report), "utf8")).testResults);
      const files = results.map((file) => ({
        // A runner's checkout is /home/runner/work/<repo>/<repo>/.
        path: file.name.replace(`${process.cwd()}/`, "").replace(/^\/home\/runner\/work\/[^/]+\/[^/]+\//, ""),
        seconds: (file.endTime - file.startTime) / 1000,
        tests: file.assertionResults.length,
        skipped: file.assertionResults.filter((t) => t.status !== "passed" && t.status !== "failed").length,
        passed: file.status === "passed",
      }));
      return { name, files };
    });
}
