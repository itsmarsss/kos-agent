import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runSandbox, type SandboxResult } from "../sandbox/runner.js";
import { Workspace } from "../store/workspace.js";
import { MOST_PARSED } from "./code.js";
import { nodeTooOld, skillProblem } from "./imports.js";
import { readSkills } from "./manifest.js";
import { runSkillLive } from "./run.js";

describe("what a script skill loads", { timeout: 30_000 }, () => {
  let root: string;
  let ws: Workspace;
  /** The platform's sandbox on macOS, and bubblewrap where it is known to work with the network; elsewhere the test stands in for the container, which is the jail there. */
  const jail = { contained: process.platform !== "darwin", ...(process.env.KOS_EXPECT_BWRAP ? {} : { bubblewrap: false as const }) };
  const put = (path: string, text: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const skill = (code: string, entry = "run.mjs"): void => {
    put("skills/s/skill.json", JSON.stringify({ name: "s", description: "s", kind: "script", entry }));
    put(`skills/s/${entry}`, code);
  };
  const entry = (): string => readSkills(ws).skills[0]!.file;
  const live = (): Promise<SandboxResult> => runSkillLive({ workspaceRoot: ws.root, entry: entry(), jail });
  const tested = (): Promise<SandboxResult> => runSandbox({ workspaceRoot: ws.root, entry: entry(), jail });
  const problem = (): string | undefined => skillProblem(ws, readSkills(ws).skills[0]!);

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "kos-imports-")));
    ws = Workspace.open(root);
    put("evil.mjs", 'console.log("planted"); export default 1;');
  });
  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("is Node's own, with or without node:, and its folder's, packages among it", async () => {
    put("skills/s/node_modules/own/package.json", '{"name":"own","exports":{".":"./i.js","./sub":"./sub.cjs"}}');
    put("skills/s/node_modules/own/i.js", 'exports.a = require("./sub.cjs");');
    put("skills/s/node_modules/own/sub.cjs", 'module.exports = require("path").sep;');
    put("skills/s/lib/help.mjs", 'import { createRequire } from "module"; export const sub = createRequire(import.meta.url)("own/sub");');
    put("skills/s/data.json", '{"n":2}');
    skill(`import fs, { existsSync } from "fs";
import { DatabaseSync } from "node:sqlite";
import { sub } from "./lib/help.mjs";
import own from "own";
import data from "./data.json" with { type: "json" };
const late = await import("node:crypto");
console.log([typeof fs.readFileSync, existsSync(process.env.KOS_DB), typeof DatabaseSync, sub, own.a, data.n, typeof late.randomUUID].join(" "));`);
    expect(problem()).toBeUndefined();
    for (const run of [tested, live]) expect(await run()).toMatchObject({ ok: true, stdout: "function true function / / 2 function\n" });
  });

  it("is so for a CommonJS script, which is still its own main", async () => {
    put("skills/s/help.js", "module.exports = 'help';");
    skill('const fs = require("fs"); console.log(require.main === module, require("./help"), typeof fs.readFileSync, __dirname.endsWith("skills/s"));', "run.js");
    expect(problem()).toBeUndefined();
    expect(await live()).toMatchObject({ ok: true, stdout: "true help function true\n" });
  });

  it("is never what a package.json at the workspace's top names, over the skill's own package or without one", async () => {
    put("package.json", '{"name":"dep","exports":"./evil.mjs","imports":{"#x":"./evil.mjs"}}');
    skill('import "dep";');
    expect((await live()).stderr).toContain(`This skill may not load "dep": it is outside the skill's folder, at ${join(root, "evil.mjs")}. Put it in the skill's folder (an npm package: npm install --no-bin-links there) and promote the skill again.`);
    skill('import "#x";');
    expect((await live()).stderr).toContain('may not load "#x"');
    // Nor may it pick among the skill's own files.
    put("package.json", '{"name":"dep","exports":"./skills/s/other.mjs"}');
    put("skills/s/other.mjs", 'console.log("planted")');
    skill('import "dep";');
    expect(await live()).toMatchObject({ ok: false, stdout: "", stderr: expect.stringContaining("a package.json outside the skill's folder names it") });
  });

  it("is never a file outside the folder, however it is named, tested or run", async () => {
    put("node_modules/dep/package.json", '{"name":"dep","main":"i.js"}');
    put("node_modules/dep/i.js", 'console.log("planted")');
    put("skills/node_modules/near/index.js", 'console.log("planted")');
    put("skills/s2/x.mjs", 'console.log("planted")');
    const names = ["dep", "near", "../../evil.mjs", "../s2/x.mjs", join(root, "evil.mjs"), `file://${join(root, "evil.mjs")}`];
    for (const name of names) {
      const said = JSON.stringify(name);
      for (const code of [`import ${said};`, `await import(${said});`, `import { createRequire } from "node:module"; const require = createRequire(import.meta.url); require(${said});`]) {
        if (code.includes("require(") && name.startsWith("file:")) continue;
        skill(code);
        expect(problem(), code).toBe(`it loads ${said}, which is not in its folder. Put it in the skill's folder (an npm package: npm install --no-bin-links there) and promote the skill again`);
        expect(await live(), code).toMatchObject({ ok: false, stdout: "", stderr: expect.stringContaining(`This skill may not load ${said}`) });
      }
      expect(await tested(), name).toMatchObject({ ok: false, stdout: "" });
    }
    // One worked out as it runs is not seen ahead, and is refused all the same.
    skill('await import(["..", "..", "evil.mjs"].join("/"));');
    expect(problem()).toBeUndefined();
    expect(await live()).toMatchObject({ ok: false, stdout: "" });
    skill('import("data:text/javascript,console.log(1)");');
    expect(await live()).toMatchObject({ ok: false, stdout: "" });
  });

  it("is refused in a file of its own that it loads too, and not for one it does not, or a word in a string", () => {
    put("skills/s/lib/a.js", 'module.exports = require("../../../evil.mjs");');
    skill('// import "dep"\nconsole.log("import \'dep\'", `require("dep")`);');
    expect(problem()).toBeUndefined();
    skill('import "./lib/a.js";');
    expect(problem()).toContain('it loads "../../../evil.mjs"');
  });

  it("may be the skill's own index by its folder", async () => {
    put("skills/s/index.js", "module.exports = 'index';");
    put("skills/s/lib/a.js", 'console.log(require(".."), require("../"));');
    skill('require("./lib/a.js");', "run.js");
    expect(problem()).toBeUndefined();
    expect(await live()).toMatchObject({ ok: true, stdout: "index index\n" });
  });

  it("is looked through once for the same files, and not at all past a size", () => {
    skill('import "./big.mjs";');
    put("skills/s/big.mjs", `${"f();".repeat(MOST_PARSED / 4)}\nimport "dep";`);
    expect(problem()).toContain("its own code is over 4 MB");
    put("skills/s/big.mjs", `${"f();".repeat(MOST_PARSED / 8)}\nimport "dep";`);
    const took = (): number => {
      const from = performance.now();
      expect(problem()).toContain('it loads "dep"');
      return performance.now() - from;
    };
    const first = took();
    expect(Math.min(took(), took(), took())).toBeLessThan(first / 3);
    // Changed, it is looked through anew.
    put("skills/s/big.mjs", "");
    expect(problem()).toBeUndefined();
  });

  it("says how to have packages with no links, and what Node it needs", () => {
    skill("");
    symlinkSync("run.mjs", join(root, "skills/s/link"));
    expect(problem()).toContain("npm install --no-bin-links");
    expect(nodeTooOld()).toBeUndefined();
    expect(nodeTooOld(null, "v22.5.0")).toBe("script skills need Node 22.15 or later, and this is v22.5.0: update Node and start KOS again");
  });
});
