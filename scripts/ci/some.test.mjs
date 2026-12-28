import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { JOBS } from "./jobs.mjs";
import { pick } from "./some.mjs";

const TRACKED = ["packages/ui/src/a.test.ts", "packages/ui/src/b.test.tsx", "packages/ui/src/c.chrome.test.ts", "packages/ui/src/c.ts", "packages/uikit/src/d.test.ts", "scripts/ci/e.test.mjs", "docs/f.test.ts"];
const picked = (tests, swift, times = {}) => pick({ tests, swift }, TRACKED, times);

describe("the tests named by hand", () => {
  it("are the files, and those in the folders, each once", () => {
    expect(picked("packages/ui packages/ui/src/a.test.ts\n scripts/ci/").parts).toEqual([
      { kind: "unit", files: ["packages/ui/src/a.test.ts", "packages/ui/src/b.test.tsx", "scripts/ci/e.test.mjs"], shard: "1/1" },
      { kind: "chrome", files: ["packages/ui/src/c.chrome.test.ts"], shard: "1/1" },
    ]);
  });

  it("go over more runners when they are long, four at the most", () => {
    const shards = (seconds) => picked("packages/ui/src/a.test.ts packages/ui/src/b.test.tsx", "", { "packages/ui/src/a.test.ts": seconds }).parts.map(({ shard }) => shard);
    expect(shards(150)).toEqual(["1/1"]);
    expect(shards(300)).toEqual(["1/2", "2/2"]);
    const many = Array.from({ length: 9 }, (_, i) => `packages/ui/src/${i}.chrome.test.ts`);
    expect(pick({ tests: "packages/ui" }, many, Object.fromEntries(many.map((path) => [path, 100]))).parts).toHaveLength(4);
  });

  it.each([
    ["nothing", ""],
    ["a file there is not", "packages/ui/src/gone.test.ts"],
    ["one that is there beside one that is not", "packages/ui/src/a.test.ts packages/ui/src/gone.test.ts"],
    ["a file that is no test", "packages/ui/src/c.ts"],
    ["a test elsewhere", "docs/f.test.ts"],
    ["an option", "--config=packages/ui/src/a.test.ts"],
    ["a way out", "packages/../docs/f.test.ts"],
    ["a whole path", "/etc/passwd"],
    ["a pattern", "packages/ui/src/*.test.ts"],
    ["a command", "$(id) `id` ;id"],
  ])("are refused as %s", (_, tests) => {
    expect(() => picked(tests)).toThrow();
  });

  it("are Swift's by the package and the name", () => {
    const { swift } = picked("", "device-macos:ComposerTests device-macos:theBar device-shared:VoiceModelTests");
    expect(swift.map((one) => one.package)).toEqual(["device-macos", "device-shared"]);
    const names = (id) => new RegExp(swift[0].filter).test(id);
    expect(["DeviceUITests.ComposerTests/a()", "DeviceUITests.RenderTests/theBar()", "DeviceUITests.ComposerTests"].map(names)).toEqual([true, true, true]);
    expect(["DeviceUITests.OldComposerTests/a()", "DeviceUITests.RenderTests/theBarInOtherLanguages()"].map(names)).toEqual([false, false]);
    for (const bad of ["ComposerTests", "device-macos:", "device-macos:.*", "ui:A", "--skip", "device-macos:A/../b"]) expect(() => picked("", bad), bad).toThrow();
  });
});

describe("the workflow that runs them", () => {
  const folder = new URL("../../.github/workflows/", import.meta.url);
  const text = readFileSync(new URL("some.yml", folder), "utf8");
  const ci = readFileSync(new URL("ci.yml", folder), "utf8");
  const names = (yaml) => [...yaml.slice(yaml.indexOf("\njobs:\n")).matchAll(/^ {2}([\w-]+):$|^ {4}name: (.+)$/gm)].map(([, id, name]) => id ?? name);

  it("can be taken for no full run: by name, by job, by a tree it passed, or on main", () => {
    // By `check`, GitHub's rules for main and the VM's updater; by the workflow's file, the plan and the updater.
    expect(readdirSync(folder).sort()).toEqual(["ci.yml", "some.yml"]);
    expect(names(text)).toEqual(["pick", "some", "some ${{ matrix.part.kind }} ${{ matrix.part.shard }}", "some-swift", "some Swift of ${{ matrix.of.package }}"]);
    for (const name of names(text)) expect(["plan", "check", ...JOBS]).not.toContain(name);
    expect(names(ci)).toContain("check");
    expect(/^name: (.*)$/m.exec(text)[1]).not.toBe(/^name: (.*)$/m.exec(ci)[1]);
    expect(text).not.toMatch(/name: Tree/);
    // A run on main would stand among the checks of a commit the updater takes. Every other job needs this one.
    expect(text).toContain("\n  pick:\n    if: github.ref != 'refs/heads/main'\n");
    expect(text.match(/\n {4}needs: pick\n/g)).toHaveLength(2);
    expect(/\non:\n((?: .*\n)+)/.exec(text)[1].match(/^ {2}\w+:/gm)).toEqual(["  workflow_dispatch:"]);
  });

  it("may only read, holds no secret and leaves no cache", () => {
    expect(text.match(/permissions:[^]*?\n\n/g)).toEqual(["permissions:\n  contents: read\n\n"]);
    expect(text).not.toMatch(/secrets\.|github\.token/);
    expect([...text.matchAll(/uses: actions\/cache(\S*)@/g)].map(([, part]) => part)).toEqual(["/restore"]);
    expect(text).not.toMatch(/^\s+cache:/m);
    for (const [, action] of text.matchAll(/uses: (.*)/g)) expect(action).toMatch(/^[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
  });

  it("gives what was typed to no script as its text", () => {
    const uses = text.split("\n").filter((line) => /inputs\.|matrix\.|outputs\./.test(line)).map((line) => line.trim());
    for (const line of uses) expect(line).toMatch(/^(TESTS|SWIFT|PART|PACKAGE|FILTER|name|if|parts|swift|part|of|path): /);
    // A script's own lines are those deeper than its `run:`.
    const lines = text.split("\n");
    const scripts = lines.flatMap((line, at) => {
      const key = /^( *(?:- )?)run: /.exec(line)?.[1].length;
      if (key === undefined) return [];
      const end = lines.findIndex((next, i) => i > at && next.trim() && next.search(/\S/) <= key);
      return [lines.slice(at, end === -1 ? undefined : end).join("\n")];
    });
    expect(scripts).toHaveLength(7);
    expect(scripts.at(-1)).toContain('--filter "$FILTER"');
    for (const script of scripts) expect(script).not.toContain("${{");
  });
});
