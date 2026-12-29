import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { JOBS } from "./jobs.mjs";
import { judge, judgeSwift, pick, unlisted } from "./some.mjs";

const TRACKED = ["packages/ui/src/a.test.ts", "packages/ui/src/b.test.tsx", "packages/ui/src/c.chrome.test.ts", "packages/ui/src/c.ts", "packages/uikit/src/d.test.ts", "scripts/ci/e.test.mjs", "docs/f.test.ts", "packages/harness/src/tools/g.test.ts"];
const picked = (tests, swift, times = {}) => pick({ tests, swift }, TRACKED, times);

describe("the tests named by hand", () => {
  it("are the files, and those in the folders, each once, by how ci.yml runs them", () => {
    expect(picked("packages/ui packages/ui/src/a.test.ts\n scripts/ci/ packages/harness/src/tools").parts).toEqual([
      { name: "chrome 1/1", kind: "chrome", files: ["packages/ui/src/c.chrome.test.ts"], named: [] },
      { name: "jail 1/1", kind: "jail", files: ["packages/harness/src/tools/g.test.ts"], named: [] },
      { name: "unit 1/1", kind: "unit", files: ["packages/ui/src/a.test.ts", "packages/ui/src/b.test.tsx", "scripts/ci/e.test.mjs"], named: ["packages/ui/src/a.test.ts"] },
    ]);
  });

  it("go over more runners when they are long, four at the most, each file to one", () => {
    const parts = (seconds) => picked("packages/ui/src/a.test.ts packages/ui/src/b.test.tsx", "", { "packages/ui/src/a.test.ts": seconds }).parts;
    expect(parts(150)).toHaveLength(1);
    expect(parts(300).map(({ files }) => files)).toEqual([["packages/ui/src/a.test.ts"], ["packages/ui/src/b.test.tsx"]]);
    const many = Array.from({ length: 9 }, (_, i) => `packages/ui/src/${i}.chrome.test.ts`);
    const over = pick({ tests: "packages/ui" }, many, Object.fromEntries(many.map((path) => [path, 100]))).parts;
    expect(over).toHaveLength(4);
    expect(over.flatMap(({ files }) => files).sort()).toEqual(many);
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

describe("the answer", () => {
  const result = (name, ...states) => ({ name, assertionResults: states.map((status) => ({ status })) });
  const files = ["packages/a.test.ts", "packages/b.test.ts"];

  it("is one when every file ran, and says what was skipped", () => {
    expect(judge({ files, named: files }, [result(files[0], "passed"), result(files[1], "passed", "passed", "todo")])).toEqual({ problems: [], skips: [`${files[1]}: 1 of 3 tests skipped`] });
  });

  it("is none when a file that was named ran no test, or skipped most, or is not in the report", () => {
    for (const results of [[result(files[0], "passed"), result(files[1], "skipped", "pending")], [result(files[0], "passed"), result(files[1], "passed", "skipped", "skipped")], [result(files[0], "passed")]]) {
      const { problems } = judge({ files, named: files }, results);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatch(/^packages\/b\.test\.ts ran [01] of its [023] tests here/);
    }
  });

  it("only says so of a file that came with its folder, unless nothing ran at all", () => {
    expect(judge({ files, named: [] }, [result(files[0], "passed"), result(files[1], "skipped")])).toEqual({ problems: [], skips: [`${files[1]}: 1 of 1 tests skipped`] });
    expect(judge({ files, named: [] }, [result(files[1], "skipped")]).problems).toEqual(["No test ran"]);
  });

  it("is none for a Swift name that no test has, or when all of them were skipped", () => {
    const list = "DeviceUITests.ComposerTests/aSecondPress()\nDeviceUITests.ComposerTests/aFormsField(secure:)\n";
    expect(unlisted(["ComposerTests", "aSecondPress", "aFormsField", "Composer", "Gone"], list)).toEqual(["Composer", "Gone"]);
    const end = "\u2714 Test run with 2 tests passed after 0.1 seconds.";
    expect(judgeSwift(`\u2714 Test a() passed after 0.1 seconds.\n\u2718 Test b() skipped.\n${end}`)).toEqual({ problems: [], skips: ["\u2718 Test b() skipped."] });
    expect(judgeSwift(`\u2718 Suite "End to end" skipped.\n${end}`).problems).toEqual(["No test ran"]);
  });
});

describe("the phone checks named by hand", () => {
  const phone = (typed) => pick({ phone: typed }, TRACKED, {}).phone;

  it("are written whatever is found, by name, or only shorter", () => {
    expect([phone(" alignment "), phone("alignment,lostText"), phone("shrink")]).toEqual(["reset:alignment", "reset:alignment,lostText", "shrink"]);
    expect(picked("packages/ui/src/a.test.ts").phone).toBe("");
  });

  it.each(["alignment lostText", "alignment,", "reset:alignment", "a;id", "$(id)", "alignment\nx=1"])("are refused as %j", (typed) => {
    expect(() => phone(typed)).toThrow();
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
    expect(names(text)).toEqual(["pick", "some", "some ${{ matrix.part.name }}", "some-phone", "some-types", "some-swift", "some Swift of ${{ matrix.of.package }}"]);
    for (const name of names(text)) expect(["plan", "check", ...JOBS]).not.toContain(name);
    expect(names(ci)).toContain("check");
    expect(/^name: (.*)$/m.exec(text)[1]).not.toBe(/^name: (.*)$/m.exec(ci)[1]);
    expect(text).not.toMatch(/name: Tree/);
    // A run on main would stand among the checks of a commit the updater takes. Every other job needs this one.
    expect(text).toContain("\n  pick:\n    if: github.ref != 'refs/heads/main'\n");
    expect(text.match(/\n {4}needs: pick\n/g)).toHaveLength(4);
    expect(/\non:\n((?: .*\n)+)/.exec(text)[1].match(/^ {2}\w+:/gm)).toEqual(["  workflow_dispatch:"]);
  });

  it("may only read, holds no secret and leaves no cache", () => {
    expect(text.match(/permissions:[^]*?\n\n/g)).toEqual(["permissions:\n  contents: read\n\n"]);
    expect(text).not.toMatch(/secrets\.|github\.token/);
    expect([...text.matchAll(/uses: actions\/cache(\S*)@/g)].map(([, part]) => part)).toEqual(["/restore", "/restore", "/restore"]);
    expect(text).not.toMatch(/^\s+cache:/m);
    for (const [, action] of text.matchAll(/uses: (.*)/g)) expect(action).toMatch(/^[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
  });

  it("checks the types by the command the full run does", () => {
    for (const yaml of [text, ci]) expect(yaml).toContain("\n      - run: pnpm typecheck\n");
  });

  it("gives what was typed to no script as its text", () => {
    const uses = text.split("\n").filter((line) => /inputs\.|matrix\.|outputs\./.test(line)).map((line) => line.trim());
    for (const line of uses) expect(line).toMatch(/^(TESTS|SWIFT|PHONE|PHONE_BASELINE|PART|NAMES|PACKAGE|FILTER|name|if|parts|swift|phone|part|of|path): /);
    // A script's own lines are those deeper than its `run:`.
    const lines = text.split("\n");
    const scripts = lines.flatMap((line, at) => {
      const key = /^( *(?:- )?)run: /.exec(line)?.[1].length;
      if (key === undefined) return [];
      const end = lines.findIndex((next, i) => i > at && next.trim() && next.search(/\S/) <= key);
      return [lines.slice(at, end === -1 ? undefined : end).join("\n")];
    });
    expect(scripts).toHaveLength(16);
    expect(scripts.at(-1)).toContain('--filter "$FILTER"');
    for (const script of scripts) expect(script).not.toContain("${{");
  });
});
