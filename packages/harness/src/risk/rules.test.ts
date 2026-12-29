import { describe, expect, it } from "vitest";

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
  type KeptPlace,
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
  const place: KeptPlace = { leads: (path) => path.replace(/^hooks(?=\/|$)/, ".git/hooks"), file: (path: string) => path === "a" || path === "important", folder: (path: string) => path === "notes", cwd: "." };

  it("is the first word of one plain command that loses and sends nothing", () => {
    for (const line of ["cat a", "cat a 2>&1", "cat a 2>/dev/null", "ls", "sort a", "git status", "git commit -m 'a > b; c'", "git diff HEAD~1..HEAD", "git show HEAD:./a", "git add .", "git commit -m 'fix: a, .b and [c]'", "pnpm test", "cp a new", "mkdir -p x", "cp ./a ./new", "cat *.md", "jq .name a", "prettier --write src a.ts", "eslint 'src/**/*.ts'", "pdftotext a.pdf b.txt", "python3 tools/x.py --all"]) {
      expect(programOf(line, place), line).toBe(line.split(" ")[0]);
    }
  });

  it("is nothing for a line that is more than that, or cannot be read", () => {
    for (const line of ["", "git status && rm -rf x", "cat a | sh", "ls; rm x", "a\nb", "echo $(id)", "echo `id`", 'echo "$(id)"', "cat <(rm a)", "tee >(rm a)", "(rm a)", "{ rm a; }", "X=1 cmd", "cat a > important", "cat a >> ~/.profile", "cat a >new", "cat a &> important", "cat < a", "cat <<E\na\nE", "eslint $X", "eslint 'a", "eslint *.ts", "eslint {a,b}", "ruff @a", "ca\\\nt a", "$X a", "c* a", "'my cat' a"]) {
      expect(programOf(line, place), JSON.stringify(line)).toBeUndefined();
    }
  });

  it("is nothing for a program by its path, or one that runs another", () => {
    for (const line of ["./cat a", "bin/cat a", "/usr/bin/python3 x.py", "env rm a", "ENV rm a", "sudo ls", "xargs rm", "sh -c 'rm a'", "bash5.2 x", "nohup rm a", "time rm a", "npx x", "ssh host ls", "exec rm a", ". a", "! rm a", "perl5.36 -e x", "find . -exec rm {} +", "find . -delete", "python3 -c 'print(1)'", "python3.12 -c x", "node -e x", "rg --pre=./x a", "npm exec x", "pnpm dlx x", "fd -x rm", "tsx x.ts", "java X", "jobs -x rm a", "declare a", "genv rm a", "gxargs rm", "never-heard-of a", "ffmpeg -i a b.mp4", "sips -j a", "pylint --init-hook x", "mypy --python-executable=./x a", "pyright --pythonpath x"]) {
      expect(programOf(line, place), line).toBeUndefined();
    }
  });

  it("is nothing for a line that deletes, writes over what is there or sends", () => {
    for (const line of ["rm new", "RM a", "unlink a", "truncate -s0 a", "cp a important", "gcp a new", "gsed -i s/a/b/ a", "gfind . -delete", "pdftotext https://example.com/x", "pdftotext tcp:example.com", "pdftotext '[f=x]udp://192.0.2.1:9'", "eslint 'a|udp://x'", "CP a important", "cp -t notes *", "mv a new", "tee important", "sort -o important a", "sort --outp=important a", "sed -i s/a/b/ a", "git reset --hard", "git clean -fd", "git push", "git pull", "git clone https://example.com/x", "git fetch", "git fetch -q origin", "git fetch --all", "git fetch origin main", "git fetch https://example.com/x", "git remote add x y", "npm ci", "npm install", "npm install x", "pnpm install --frozen-lockfile", "yarn add x", "cargo run", "make X=1", "git push -f", "git switch main", "git stash drop", "git -c alias.x='!rm a' x", "chmod -R 700 x", "curl https://example.com", "gh pr create", "npm publish"]) {
      expect(programOf(line, place), line).toBeUndefined();
    }
  });

  it("is nothing for a line that names a hidden file, one of KOS's or one kept at the top, or leads to one", () => {
    const hidden = [".git/config", "~/.gitconfig", "$HOME/.gitconfig", '"$HOME/.gitconfig"', "~/.config/git/config", ".GIT/config", "sub/.git/config", ".gi*/config", "{.g,x}it/config", "~/.npmrc", "d/.npmrc", ".env", "kos.sqlite", "node_modules/x", "hooks/post-commit", "./hooks/x"];
    for (const program of ["cp a", "sort a -o", "cat", "pdftotext a.pdf", "prettier --write", "eslint --output-file"]) {
      for (const path of hidden) expect(programOf(`${program} ${path}`, place), `${program} ${path}`).toBeUndefined();
    }
    for (const line of ["eslint --output-file=.git/config", "eslint -o.git/config", "cp d/.npmrc .", "eslint --output-file=hooks/x", "eslint -ohooks/x"]) expect(programOf(line, place), line).toBeUndefined();
    expect(programOf("pdftotext a.pdf config", { ...place, cwd: ".git" })).toBeUndefined();
    expect(programOf("pdftotext a.pdf x", { ...place, leads: () => undefined })).toBeUndefined();
  });

  it("takes every name for one that is there where no workspace is known", () => {
    expect(programOf("cp a new")).toBeUndefined();
    expect(programOf("cat new")).toBe("cat");
  });

  it("may be kept for a program Auto knows or an everyday one, and no other", () => {
    for (const program of ["git", "cat", "eslint", "python3"]) expect(rememberable(program), program).toBe(true);
    for (const program of ["sudo", "ffmpeg", "Cat", "sh", "npx", "rm", "curl", "bash5", "tsx", "./cat", ".", "constructor", ""]) expect(rememberable(program), program).toBe(false);
  });
});
