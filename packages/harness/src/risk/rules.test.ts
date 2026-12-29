import { describe, expect, it } from "vitest";

import type { Place } from "./argv.js";
import {
  domainAllowlistEscalation,
  isAdditiveMigration,
  isSqlDestructive,
  isSqlWrite,
  migrationEscalation,
  pathOutsideScratchEscalation,
  programOf,
  rememberable,
  sqlWriteEscalation,
} from "./rules.js";

describe("isSqlDestructive", () => {
  it("is an update, delete or replace, not an insert or a read", () => {
    expect(isSqlDestructive("INSERT INTO t VALUES (1)")).toBe(false);
    expect(isSqlDestructive("SELECT * FROM t")).toBe(false);
    expect(isSqlDestructive("update t set x=1")).toBe(true);
    expect(isSqlDestructive("DELETE FROM t WHERE id = 1")).toBe(true);
    expect(isSqlDestructive("INSERT OR REPLACE INTO t VALUES (1)")).toBe(true);
  });
});

describe("isSqlWrite", () => {
  it("detects write and DDL statements", () => {
    expect(isSqlWrite("INSERT INTO t VALUES (1)")).toBe(true);
    expect(isSqlWrite("update t set x=1")).toBe(true);
    expect(isSqlWrite("DROP TABLE t")).toBe(true);
  });

  it("treats reads as non-writes", () => {
    expect(isSqlWrite("SELECT * FROM t")).toBe(false);
  });
});

describe("sqlWriteEscalation", () => {
  const escalate = sqlWriteEscalation(["accounts", "secrets"]);

  it("escalates a write touching a sensitive table", () => {
    expect(escalate({ sql: "UPDATE accounts SET balance=0" })).toBe(true);
  });

  it("does not escalate a read of a sensitive table", () => {
    expect(escalate({ sql: "SELECT * FROM accounts" })).toBe(false);
  });

  it("does not escalate a write to a non-sensitive table", () => {
    expect(escalate({ sql: "INSERT INTO notes VALUES (1)" })).toBe(false);
  });

  it("ignores missing sql input", () => {
    expect(escalate({})).toBe(false);
  });
});

describe("domainAllowlistEscalation", () => {
  const escalate = domainAllowlistEscalation(["api.example.com"]);

  it("allows an allowlisted host", () => {
    expect(escalate({ url: "https://api.example.com/v1" })).toBe(false);
  });

  it("escalates a non-allowlisted host", () => {
    expect(escalate({ url: "https://evil.test/x" })).toBe(true);
  });

  it("escalates an unparseable url", () => {
    expect(escalate({ url: "not a url" })).toBe(true);
    expect(escalate({})).toBe(true);
  });
});

describe("pathOutsideScratchEscalation", () => {
  const escalate = pathOutsideScratchEscalation("scratch");

  it("allows a path inside the scratch prefix", () => {
    expect(escalate({ path: "scratch/tmp.txt" })).toBe(false);
    expect(escalate({ path: "scratch" })).toBe(false);
  });

  it("escalates a path outside scratch", () => {
    expect(escalate({ path: "projects/data.txt" })).toBe(true);
  });

  it("escalates traversal and prefix-spoofing", () => {
    expect(escalate({ path: "scratch/../etc" })).toBe(true);
    expect(escalate({ path: "scratchpad/x" })).toBe(true);
  });

  it("escalates a missing path", () => {
    expect(escalate({})).toBe(true);
  });
});

describe("isAdditiveMigration", () => {
  // Every op in ChangeSpec, plus what each classification means for approval.
  const cases: Array<{ name: string; spec: unknown; additive: boolean }> = [
    {
      name: "create_table",
      spec: { op: "create_table", table: "tx", columns: [{ name: "id", type: "INTEGER" }] },
      additive: true,
    },
    {
      name: "add_column",
      spec: { op: "add_column", table: "tx", column: { name: "note", type: "TEXT" } },
      additive: true,
    },
    {
      name: "create_index",
      spec: { op: "create_index", table: "tx", columns: ["date"] },
      additive: true,
    },
    {
      name: "drop_column",
      spec: { op: "drop_column", table: "tx", column: "note" },
      additive: false,
    },
    {
      name: "rename_column",
      spec: { op: "rename_column", table: "tx", from: "note", to: "memo" },
      additive: false,
    },
    {
      name: "rename_table",
      spec: { op: "rename_table", from: "tx", to: "ledger" },
      additive: false,
    },
  ];

  for (const c of cases) {
    it(`classifies ${c.name} additive=${c.additive}`, () => {
      expect(isAdditiveMigration(c.spec)).toBe(c.additive);
    });
  }

  const malformed: Array<{ name: string; spec: unknown }> = [
    { name: "undefined", spec: undefined },
    { name: "null", spec: null },
    { name: "a string", spec: "create_table" },
    { name: "a number", spec: 1 },
    { name: "an array", spec: [{ op: "create_table" }] },
    { name: "an empty object", spec: {} },
    { name: "a non-string op", spec: { op: 3 } },
    { name: "an unknown op", spec: { op: "drop_table", table: "tx" } },
    { name: "a case-mismatched op", spec: { op: "CREATE_TABLE", table: "tx" } },
    { name: "a prototype-key op", spec: { op: "toString" } },
  ];

  for (const c of malformed) {
    it(`treats ${c.name} as not additive`, () => {
      expect(isAdditiveMigration(c.spec)).toBe(false);
    });
  }
});

describe("migrationEscalation", () => {
  it("does not escalate additive ops", () => {
    expect(migrationEscalation({ project: "budget", spec: { op: "create_table" } })).toBe(false);
    expect(migrationEscalation({ project: "budget", spec: { op: "add_column" } })).toBe(false);
    expect(migrationEscalation({ project: "budget", spec: { op: "create_index" } })).toBe(false);
  });

  it("escalates destructive and identity-changing ops", () => {
    expect(migrationEscalation({ project: "budget", spec: { op: "drop_column" } })).toBe(true);
    expect(migrationEscalation({ project: "budget", spec: { op: "rename_column" } })).toBe(true);
    expect(migrationEscalation({ project: "budget", spec: { op: "rename_table" } })).toBe(true);
  });

  it("escalates a missing or unparseable spec", () => {
    expect(migrationEscalation({})).toBe(true);
    expect(migrationEscalation({ project: "budget", spec: "create_table" })).toBe(true);
    expect(migrationEscalation({ project: "budget", spec: { op: "wat" } })).toBe(true);
  });
});

describe("the program a remembered yes names", () => {
  const there = ["a", "important", ".npmrc"];
  const place: Place = { cwd: ".", file: (path) => there.includes(path), folder: (path) => path === "." || path === "notes", leads: (path) => (path === "lost" ? undefined : path.replace(/^hooks(?=\/|$)/, ".git/hooks").replace(/^up(?=\/|$)/, ".")) };

  it("is the first word of one command Auto's judge finds harmless, whatever its text names", () => {
    for (const line of ["cat a", "cat a 2>&1", "cat a > new", "ls ..", "sort a", "git status", "git commit -m 'a > b; c'", "git commit -m '.gitignore: add dist, see ./a/.b'", "git add .gitignore .github/workflows/ci.yml", "git diff HEAD~1..HEAD", "git checkout -b x", "go test ./...", "echo ...", "pnpm test", "cp a new", "cp .npmrc new", "cat .gitignore", "grep -rn '.foo' src", "jq '.a|.b' a", "mkdir -p x", "mkdir -p out/{x,y}", "python3 tools/x.py --all"]) {
      expect(programOf(line, place), line).toBe(line.split(" ")[0]);
    }
  });

  it.each([
    ["more than one command, or not surely read", ["", "git status && rm -rf x", "cat a | sh", "ls; rm x", "a\nb", "echo $(id)", "echo `id`", 'echo "$(id)"', "cat <(rm a)", "tee >(rm a)", "(rm a)", "{ rm a; }", "X=1 cmd", "cat <<E\na\nE", "cat 'a", "$X a", "c* a", "'my cat' a", `echo ${"a".repeat(30_000)}`]],
    ["a program by its path, one that runs another, or one the table does not hold", ["./cat a", "bin/cat a", "/usr/bin/python3 x.py", "env rm a", "ENV rm a", "sudo ls", "xargs rm", "sh -c 'rm a'", "nohup rm a", "npx x", "ssh host ls", "exec rm a", ". a", "! rm a", "find . -exec rm {} +", "find . -delete", "python3 -c 'print(1)'", "node -e x", "rg --pre=./x a", "npm exec x", "pnpm dlx x", "tsx x.ts", "eslint .", "prettier --write a", "ruff check -qo.gitconfig .", "pdftotext a hooks/../config", "ffmpeg -i a b.mp4", "pylint --init-hook x", "never-heard-of a"]],
    ["a line that deletes, writes over what is there or uses the network", ["rm new", "cat a > important", "cat a >> important", "cp a important", "cp -t notes *", "mv a new", "tee important", "sort -o important a", "sort --outp=important a", "sed -i s/a/b/ a", "git reset --hard", "git clean -fd", "git push", "git push -f", "git pull", "git fetch", "git fetch origin main", "git clone https://example.com/x", "git remote add x y", "git stash drop", "git switch main", "git checkout -b x main", "npm ci", "npm install x", "yarn add x", "cargo run", "make X=1", "curl https://example.com"]],
    ["a line that writes git's control or a name kept at the top", ["cp a ~/.gitconfig", "cp a $HOME/.config/git/config", "cp a .GIT/config", "cp a notes/.git/config", "sort -o ~/.gitconfig a", "sort -mo.gitconfig a", "sort -uo.npmrc a", "cp -vt.config/git config", "cat a > .bashrc", "tee .profile", "cp d/.npmrc .", "cp a node_modules/x", "cp a hooks/post-commit", "sort -mohooks/x a", "cp a up/.zshrc", "cp a lost", "touch .profile", "mkdir -p .config/x", "touch {.,}npmrc", "touch {,x}.npmrc", "mkdir -p {,x}.git/hooks", "touch x{/,y}.npmrc", "touch node_modules/{a,b}", "touch hooks/{pre-commit,x}", "mkdir /tmp/{a,b}", "touch .n*", "touch $PWD/.npmrc", "mkdir -p a/../.x", "tsc --outDir node_modules/x"]],
  ])("is nothing for %s", (_what, lines) => {
    for (const line of lines) expect(programOf(line, place), JSON.stringify(line.slice(0, 80))).toBeUndefined();
  });

  it("takes every name for one that is there where no workspace is known", () => {
    expect(programOf("cp a new")).toBeUndefined();
    expect(programOf("cat new")).toBe("cat");
  });

  it("may be kept for a program Auto knows, and no other", () => {
    for (const program of ["git", "cat", "python3"]) expect(rememberable(program), program).toBe(true);
    for (const program of ["sudo", "eslint", "Cat", "sh", "npx", "rm", "curl", "./cat", ".", "constructor", ""]) expect(rememberable(program), program).toBe(false);
  });
});
