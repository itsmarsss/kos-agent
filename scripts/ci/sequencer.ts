import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { BaseSequencer, type TestSpecification, type Vitest } from "vitest/node";

/** Seconds each slow test file took in CI, by path from the root (scripts/ci/times.mjs writes it). */
const TIMES = JSON.parse(readFileSync(new URL("./times.json", import.meta.url), "utf8")) as Record<string, number>;
/** What starting a file's worker, its environment and its imports cost. */
const START = 0.8;
const drivesChrome = (path: string): boolean => path.includes(".chrome.test.");
const chromeTimes = Object.entries(TIMES).filter(([path]) => drivesChrome(path)).map(([, seconds]) => seconds).sort((a, b) => a - b);
/** What a file with no recorded time is taken to need: only those over a second are recorded, so one that starts no Chrome is quick; one that does, as long as the middle one of its kind. */
const UNLISTED = 0.5;
const UNLISTED_CHROME = chromeTimes[Math.floor(chromeTimes.length / 2)] ?? 10;

/**
 * Splits a sharded run (`vitest run --shard=2/4`) by recorded time rather than
 * by file count: longest first, each file to the shard with the least so far.
 * Every file goes to exactly one shard whatever times.json says; a stale or
 * missing time only makes the shards less even. The same files and times give
 * every shard the same split, so no shard needs to know of another.
 */
export default class ByTime extends BaseSequencer {
  constructor(private readonly vitest: Vitest) {
    super(vitest);
  }

  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.vitest.config.shard!;
    const loads = Array.from({ length: count }, () => 0);
    return this.longestFirst(files).filter((file) => {
      const least = loads.indexOf(Math.min(...loads));
      loads[least]! += this.seconds(file) + START;
      return least === index - 1;
    });
  }

  /** Longest first in a shard too, so its last worker is not left with a long file. Elsewhere vitest's own order. */
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    return this.vitest.config.shard ? this.longestFirst(files) : super.sort(files);
  }

  private longestFirst(files: TestSpecification[]): TestSpecification[] {
    return [...files].sort((a, b) => this.seconds(b) - this.seconds(a) || (this.path(a) < this.path(b) ? -1 : 1));
  }

  private seconds(file: TestSpecification): number {
    const path = this.path(file);
    return TIMES[path] ?? (drivesChrome(path) ? UNLISTED_CHROME : UNLISTED);
  }

  private path(file: TestSpecification): string {
    return relative(this.vitest.config.root, file.moduleId).replaceAll("\\", "/");
  }
}
