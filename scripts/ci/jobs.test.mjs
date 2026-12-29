import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { JOBS, jobsFor } from "./jobs.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 })
  .split("\0")
  .filter((path) => path && existsSync(join(ROOT, path)));
const files = new Set(tracked);
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const under = (folder) => tracked.filter((path) => path === folder || path.startsWith(`${folder}/`));
const workflow = read(".github/workflows/ci.yml");

const isScript = (path) => /\.[cm]?[jt]sx?$/.test(path);
const isTest = (path) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(path);
const isChrome = (path) => path.includes(".chrome.test.");
/** The suites a jail job names on its command line, read from the workflow. */
const suites = (paths) => paths.trim().split(/\s+/).flatMap(under).filter(isTest);
const TESTS = {
  unit: tracked.filter((path) => isTest(path) && !isChrome(path)),
  chrome: tracked.filter((path) => isTest(path) && isChrome(path)),
  "check-macos": suites(/suites=\(([^)]*)\)/.exec(workflow)[1]),
  "linux-jail": suites(/run: pnpm exec vitest run ((?:packages\/\S+ ?)+)\n/.exec(workflow)[1]),
};
/** The Swift packages a job builds or tests. */
const SWIFT = { "device-macos": ["device-macos"], "device-ios": ["device-shared", "device-ios"], "device-apps": ["device-macos", "device-ios"] };

/**
 * The tracked files a source names in strings, whole or in parts in a row, from its folder, its package, packages/ or
 * the root. From the root a bare name says nothing: the suites' made-up folders are full of README.md.
 */
function named(path) {
  const found = [];
  const bases = [dirname(path), path.split("/").slice(0, 2).join("/"), "packages", "."];
  const text = "[\"'`]([\\w@./ -]+)[\"'`]";
  for (const [row] of read(path).matchAll(new RegExp(`${text}(?:\\s*,\\s*${text})*`, "g"))) {
    const parts = [...row.matchAll(new RegExp(text, "g"))].map((part) => part[1]);
    for (let from = 0; from < parts.length; from++)
      for (let to = from + 1; to <= parts.length; to++)
        for (const base of bases) {
          const full = normalize(join(base, ...parts.slice(from, to)));
          if (files.has(full) && (base !== "." || full.includes("/"))) found.push(full);
        }
  }
  return found;
}

/** A workspace package and those it is built on. */
function builtOn(name, seen = new Set()) {
  if (seen.has(name)) return seen;
  seen.add(name);
  const { dependencies = {} } = JSON.parse(read(`packages/${name}/package.json`));
  for (const dep of Object.keys(dependencies)) if (dep.startsWith("@kos/")) builtOn(dep.slice("@kos/".length), seen);
  return seen;
}

/** Every file a job is known to read, with why. */
const inputs = (() => {
  const all = [];
  const add = (job, paths, why) => all.push(...paths.map((path) => ({ job, path, why })));
  add("static", tracked.filter(isScript), "it checks its types and lints it");
  const packages = tracked.filter((path) => /^packages\/(?!device-)/.test(path));
  for (const job of ["unit", "chrome", "docker"]) add(job, packages, "it builds the packages");
  for (const [job, tests] of Object.entries(TESTS)) {
    add(job, tests, "it runs it");
    for (const test of tests) add(job, named(test), test);
  }
  for (const job of ["check-macos", "linux-jail"]) {
    for (const suite of TESTS[job].filter((path) => !path.startsWith("packages/device-"))) for (const name of builtOn(suite.split("/")[1])) add(job, under(`packages/${name}`), `${suite} imports it`);
  }
  for (const [job, name] of Object.entries(SWIFT).flatMap(([job, names]) => names.map((name) => [job, name]))) {
    const beside = [...read(`packages/${name}/Package.swift`).matchAll(/\.package\(path: "\.\.\/([\w-]+)"\)/g)].map((dep) => dep[1]);
    for (const part of [name, ...beside]) add(job, under(`packages/${part}`).filter((path) => !path.endsWith("/README.md")), "its Swift package");
    if (job !== "device-apps") for (const test of under(`packages/${name}/Tests`)) add(job, named(test), test);
  }
  return all;
})();

describe("the list of what each job reads", () => {
  it("leaves no job out of a file it reads", () => {
    const runs = new Map(tracked.map((path) => [path, jobsFor([path])]));
    const missed = inputs.filter(({ job, path }) => !runs.get(path).includes(job));
    expect(missed.map(({ job, path, why }) => `${job} reads ${path}: ${why}`)).toEqual([]);
  });

  it.each([
    ["device-ios", "packages/shared/fixtures/keynames.json"],
    ["device-ios", "packages/shared/fixtures/refids.json"],
    ["device-ios", "packages/ui/src/calendar/repeat.vectors.json"],
    ["device-apps", "packages/device-shared/Sources/DeviceCore/Voice.swift"],
    ["unit", "packages/device-shared/Sources/DeviceCore/Voice.swift"],
    ["unit", "packages/device-shared/Sources/DeviceKit/Theme.swift"],
    ["unit", "packages/device-macos/Sources/KOSDevice/Overlay/Palette.swift"],
    ["check-macos", "packages/device-macos/scripts/install.test.ts"],
    ["linux-jail", "packages/browser/src/page.ts"],
    ["linux-jail", "packages/shared/src/design.ts"],
  ])("finds that %s reads %s, so that finding none missed means something", (job, path) => {
    expect(inputs.some((input) => input.job === job && input.path === path)).toBe(true);
  });

  it("runs every job for a file it does not know, and for what they are all built with", () => {
    for (const path of ["new/thing.md", "package.json", "pnpm-lock.yaml", "tsconfig.base.json", "vitest.setup.ts", ".github/workflows/ci.yml", "scripts/vm/update.sh", "Dockerfile", "packages/new/src/a.ts", "packages/kit/package.json", "packages/device-macos/scripts/bundle.sh", "docs/data.json"]) expect(jobsFor([path]), path).toEqual(JOBS);
  });

  it("spares the Macs a change no Swift can see, and runs nothing for words alone", () => {
    expect(jobsFor(["packages/ui/src/App.tsx", "docs/words.md"])).toEqual(["static", "unit", "chrome", "docker"]);
    expect(jobsFor(["packages/device-ios/Sources/PhoneUI/A.swift"])).toEqual(["unit", "device-ios", "device-apps"]);
    expect(jobsFor(["docs/words.md", "README.md"])).toEqual([]);
  });
});
