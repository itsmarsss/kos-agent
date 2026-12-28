// Which jobs a changed file can matter to: the one list the plan of a run is made from (docs/ci.md).
// The first row that matches a file decides. A file no row names is every job's: unsure means run.
// scripts/ci/jobs.test.mjs fails when a job reads a file that its row leaves the job out of.

export const JOBS = ["static", "unit", "chrome", "check-macos", "linux-jail", "docker", "device-macos", "device-macos-app", "device-shared", "device-ios", "device-ios-app"];

/** The jobs split over runners, and over how many: the workflow's matrix, which a test holds to this. */
export const SHARDS = { unit: 2, chrome: 6 };

const PACKAGES = ["static", "unit", "chrome", "docker"];
const JAILS = ["check-macos", "linux-jail"];

/** @type {[RegExp, string[]][]} */
const ROWS = [
  // Words for people: nothing builds or tests them.
  [/^docs\/[^/]+\.md$|^(README|AGENTS|PRIVACY)\.md$|^packages\/device-[a-z]+\/README\.md$/, []],
  // What every install and build reads, of every package.
  [/^packages\/[^/]+\/(package|tsconfig)\.json$/, JOBS],
  // What Swift and TypeScript both hold to: the vectors both test against, and the wire to a device.
  [/^packages\/shared\/fixtures\/|^packages\/ui\/src\/calendar\/repeat\.vectors\.json$|^packages\/computer\/src\/protocol\.ts$/, JOBS],
  // Swift. The unit suites read some of it (the design, the blocks, the cursor); no Chrome suite, jail or image does.
  [/^packages\/device-shared\/.+\.swift$/, ["unit", "device-macos", "device-macos-app", "device-shared", "device-ios", "device-ios-app"]],
  [/^packages\/device-macos\/.+\.swift$/, ["unit", "device-macos", "device-macos-app"]],
  [/^packages\/device-ios\/.+\.swift$/, ["unit", "device-ios", "device-ios-app"]],
  // The packages the jails' suites are in, and those they are built on.
  [/^packages\/(harness|browser|shared|computer)\//, [...PACKAGES, ...JAILS]],
  // The macOS suite of how KOS takes its port is in cli, which is built on client; no jail suite is.
  [/^packages\/(client|cli)\//, [...PACKAGES, "check-macos"]],
  // The packages no jail suite imports.
  [/^packages\/(ui|browser-extension|kit)\//, PACKAGES],
];

/** What decides how a run is planned and judged: a change here runs every job, and no earlier run's word is taken. */
export const isPipeline = (path) => /^\.github\/|^scripts\/ci\//.test(path);

/** The jobs these changed files can matter to, in JOBS' order. */
export function jobsFor(paths) {
  const wanted = new Set(paths.flatMap((path) => ROWS.find(([row]) => row.test(path))?.[1] ?? JOBS));
  return JOBS.filter((job) => wanted.has(job));
}
