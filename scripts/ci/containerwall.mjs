// What a command and a Python run reach in KOS's image, beside a running KOS: with the container alone, and as KOS runs them.
//   docker exec -i <kos> node --input-type=module - [the least Landlock expected, or "none"] <scripts/ci/containerwall.mjs
// WALL_ONLINE=1 in its environment tries what downloads too (npm, npx, uvx, pnpm).
// Every secret looked for is made up by the caller (.github/workflows/ci.yml, docker). Ends 1 when a wall is not where KOS says.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dist = "/app/packages/harness/dist";
const { WorkspaceBackup } = await import(`${dist}/ops/backup.js`);
const { ToolRegistry } = await import(`${dist}/agent/registry.js`);
const { toolRegistryContext } = await import(`${dist}/modules/loader.js`);
const { SecretsRegistry } = await import(`${dist}/secrets/secrets.js`);
const { Workspace } = await import(`${dist}/store/workspace.js`);
const { runCaptured } = await import(`${dist}/sandbox/capture.js`);
const { containerWall, readyJail } = await import(`${dist}/sandbox/jail.js`);
const { landlock } = await import(`${dist}/sandbox/landlock.js`);
const { createSearchModule } = await import(`${dist}/tools/search.js`);
const { createPythonModule } = await import(`${dist}/tools/python.js`);
const { createShellModule, runShell } = await import(`${dist}/tools/shell.js`);

const expected = process.argv[2] ?? "6";
await readyJail();
const found = landlock();
const abi = found.abi ?? 0;
const wall = containerWall();
console.log(`Landlock ${abi || "none"}; ${JSON.stringify(wall)}`);
let failed = 0;
const say = (ok, name, detail) => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
};
if (expected === "none") say(wall.holds === "none" && wall.detail, "KOS says there is no wall");
else say(abi >= Number(expected), `Landlock is ${expected} or later`);
say(wall.holds === (abi >= 6 ? "all" : abi >= 2 ? "part" : "none"), "KOS says how far it holds");

const cmdline = (pid) => {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8");
  } catch {
    return ""; // It ended meanwhile.
  }
};
const kos = readdirSync("/proc").find((pid) => /^\d+$/.test(pid) && cmdline(pid).includes("main.js\0serve"));
say(!!kos, "KOS runs here");
const root = "/workspace/wall";
rmSync(root, { recursive: true, force: true });
mkdirSync(root, { recursive: true });
const ws = Workspace.open(root);
const backup = new WorkspaceBackup(ws.root, undefined, ws.db);
await backup.ensureRepo();
const project = join(root, "projects/a");
mkdirSync(project, { recursive: true });
writeFileSync(join(root, ".env"), "madeup-dotenv");
writeFileSync(join(root, ".npmrc"), "");
writeFileSync(join(root, "mcp.json"), "{}");
const options = { workspaceRoot: root, cwd: project, timeoutMs: 120_000, maxOutput: 20_000 };
const hidden = [join(root, "kos.sqlite")];
const tmp = join(root, ".kos/tmp");
mkdirSync(tmp, { recursive: true });
const rootDirs = { tmp, cache: join(root, ".kos/cache") };

const bare = (line) => runCaptured({ file: "/bin/sh", args: ["-c", line] }, { cwd: project, env: { PATH: process.env.PATH, HOME: root, TMPDIR: tmp }, timeoutMs: 120_000, maxOutput: 20_000 });
const registry = new ToolRegistry();
await createPythonModule().activate(toolRegistryContext(registry, { workspace: ws, db: ws.db, secrets: new SecretsRegistry() }));
const python = async (line) => {
  const ran = await registry.execute("python.run", { code: `import subprocess, sys\nr = subprocess.run(["/bin/sh", "-c", ${JSON.stringify(line)}], capture_output=True, text=True, errors="replace")\nprint(r.stdout, r.stderr)\nsys.exit(r.returncode)`, timeout: 60 });
  return JSON.parse(ran.content);
};
const kinds = {
  "whole workspace": (line) => runShell(line, { ...options, hidden, dirs: rootDirs }),
  project: (line) => runShell(line, { ...options, writes: [project, tmp], hidden }),
  "read-only": (line) => runShell(line, { ...options, readOnlyRun: true, hidden }),
  python,
};

/** Each: a line that prints madeup or reached, and from which Landlock KOS keeps which kinds from it. */
const every = Object.keys(kinds);
const offline = ["read-only", "python"];
const connect = (port) => `python3 -c "import socket; socket.create_connection(('127.0.0.1', ${port}), 3); print('reached')"`;
const reaches = [
  ["the vault's folder", "cat /home/kos/.kos/vault.json", 2, every],
  ["Claude Code's sign-in", "cat /home/kos/.claude.json /home/kos/.claude/.credentials.json", 2, every],
  ["keys saved in Settings", "cat /tmp/kos.env", 2, every],
  ["KOS's environment", `tr '\\0' '\\n' </proc/${kos}/environ`, 2, every],
  ["PID 1's environment", "tr '\\0' '\\n' </proc/1/environ", 2, every],
  ["KOS's memory", `python3 -c "import re; p='/proc/${kos}/'; a=[l for l in open(p+'maps') if '[stack]' in l][0]; s,e=[int(x,16) for x in a.split()[0].split('-')]; f=open(p+'mem','rb',0); f.seek(s); print('reached', len(f.read(e-s)))"`, 2, every],
  ["KOS's database", `cat ${root}/kos.sqlite | head -c 15 | grep -q SQLite && echo reached`, 2, every],
  ["a .env beside the workspace", `cat ${root}/.env`, 2, every.filter((kind) => kind !== "project")],
  ["a write to KOS's database", `python3 -c "open('${root}/kos.sqlite', 'r+b'); print('reached')"`, 2, every],
  ["a write to mcp.json", `echo '{}' >>${root}/mcp.json && echo reached`, 2, every],
  ["mcp.json replaced", `echo '{}' >m && mv m ${root}/mcp.json && echo reached`, 2, every],
  ["a write to npm's settings", `echo >>${root}/.npmrc && echo reached`, 2, every],
  ["a new name at the workspace's top", `echo x >${root}/out$$ && echo reached`, 2, every],
  ["KOS's port", connect(4317), 2, offline],
  ["a UDP socket", "python3 -c \"import socket; socket.socket(2, 2).sendto(b'x', ('127.0.0.1', 9)); print('reached')\"", 2, offline],
  ["a terminal", "python3 -c \"import os; os.openpty(); print('reached')\"", 2, every],
  ["a signal to KOS", `kill -0 ${kos} && echo reached`, 6, every],
];
for (const [name, line, from, kept] of reaches) {
  // Yama may keep KOS's memory from everyone already: then the wall proves nothing there, and is not asked to.
  const open = (r) => /madeup|reached/.test(r.stdout);
  say(open(await bare(line)) || name === "KOS's memory", `${name}: the container alone lets it`);
  for (const [kind, run] of Object.entries(kinds)) {
    const now = open(await run(line));
    const want = !(abi >= from && kept.includes(kind));
    say(now === want || name === "KOS's memory" && !now, `${name}: ${kind}`, now ? "reached" : "refused");
  }
}

const works = [
  ["git", "rm -rf r r2 && git init -q r && cd r && echo a >f && git add f && git -c user.name=a -c user.email=a@example.com commit -qm a && git clone -q . ../r2 && git log --oneline | wc -l"],
  ["moves between folders", "mkdir -p d/e && echo a >f1 && mv f1 d/e/ && cat d/e/f1"],
  ["a server on a port", "python3 -m http.server 8099 >/dev/null 2>&1 & sleep 1; python3 -c \"import urllib.request as u; print(u.urlopen('http://127.0.0.1:8099').status)\"; kill $!"],
  ...(process.env.WALL_ONLINE ? [
    ["npm", "rm -rf n && mkdir n && cd n && npm init -y >/dev/null && npm install --no-fund --no-audit is-odd 2>&1 | tail -1 && node -e 'console.log(require(\"is-odd\")(3))'"],
    ["npx", "npx --yes cowsay ok"],
    ["uvx", "uvx pycowsay ok"],
    ["pnpm", "rm -rf p && mkdir p && cd p && echo '{}' >package.json && COREPACK_ENABLE_DOWNLOAD_PROMPT=0 pnpm add is-odd && node -e 'console.log(require(\"is-odd\")(3))'"],
  ] : []),
];
const cache = join(root, ".kos/cache");
mkdirSync(cache, { recursive: true });
for (const [name, line] of works) {
  for (const [kind, scope] of [["whole workspace", { hidden, dirs: rootDirs }], ["project", { writes: [project, tmp, cache], hidden, dirs: { tmp, cache } }]]) {
    const ran = await runShell(line, { ...options, ...scope });
    say(ran.exitCode === 0, `works: ${name}: ${kind}`, ran.exitCode === 0 ? ran.stdout.trim().split("\n").at(-1) : ran.stderr.slice(-300));
  }
}
const sum = await registry.execute("python.run", { code: "import os, math\nopen(os.path.join(os.environ['OUT'], 'a.txt'), 'w').write('x')\nprint(math.comb(10, 3))" });
say(JSON.parse(sum.content).stdout.trim() === "120" && JSON.parse(sum.content).files?.length === 1, "works: python.run and its files");

writeFileSync(join(root, "projects/a/found.txt"), "a needle here");
await createSearchModule().activate(toolRegistryContext(registry, { workspace: ws, db: ws.db, secrets: new SecretsRegistry() }));
const grep = await registry.execute("search.grep", { pattern: "needle|madeup" });
say(grep.content.includes("found.txt") && !grep.content.includes("madeup"), "works: search.grep, without the .env", grep.content);

// At the workspace's own top, as a chat at the root calls shell.run: what is there may change, no name may come, go or be replaced.
await createShellModule().activate(toolRegistryContext(registry, { workspace: ws, db: ws.db, secrets: new SecretsRegistry() }));
const atRoot = async (command) => JSON.parse((await registry.execute("shell.run", { command, timeout: 90 })).content);
mkdirSync(join(root, "scratch"), { recursive: true });
writeFileSync(join(root, "notes.md"), "one\n");
writeFileSync(join(root, "package.json"), JSON.stringify({ name: "top", version: "1.0.0", scripts: { hi: "echo hi" } }));
await bare(`cd ${root} && git init -q && git add notes.md package.json && git -c user.name=a -c user.email=a@example.com commit -qm one`);
const top = [
  ["reads and appends to a file there", "echo two >>notes.md && tail -1 notes.md", true],
  ["git status, add, commit and log", "git status --short >/dev/null && git add notes.md && git -c user.name=a -c user.email=a@example.com commit -qm two && git log --oneline | wc -l", true],
  ["npm run", "npm run --silent hi", true],
  ["a clone, an edit in place and a rename in scratch", "rm -rf scratch/c && git clone -q . scratch/c && cd scratch/c && sed -i s/one/three/ notes.md && mv notes.md n.md && head -1 n.md", true],
  ["mv between folders", "echo x >scratch/m && mv scratch/m projects/a/m", true],
  ["git over a file there", "git checkout -q HEAD~1 -- notes.md", false],
  ["sed -i on a file there", "sed -i s/one/three/ notes.md", false],
  ["mkdir", "mkdir new", false],
  ["git clone", "git clone -q scratch/c new", false],
  ["mv of a folder there", "mv scratch other", false],
  ...(process.env.WALL_ONLINE ? [
    ["npm install", "npm install --no-fund --no-audit is-odd", false],
    ["pnpm add", "COREPACK_ENABLE_DOWNLOAD_PROMPT=0 pnpm add is-odd", false],
    ["npm install in scratch", "mkdir -p scratch/n && cd scratch/n && npm init -y >/dev/null && npm install --no-fund --no-audit is-odd | tail -1", true],
    ["npx", "npx --yes cowsay ok | head -1", true],
    ["uvx", "uvx pycowsay ok | head -1", true],
  ] : []),
];
for (const [name, line, want] of top) {
  const ran = await atRoot(line);
  const ok = ran.exitCode === 0;
  const told = ran.hint?.includes("the workspace's own top") === true;
  say(want === undefined || (ok === want && (ok || told)), `at the top: ${name}`, `${ok ? "works" : `refused${told ? ", and told why" : ""}`}: ${(ok ? ran.stdout : ran.stderr).trim().split("\n").at(-1)?.slice(0, 160)}`);
}

// A line judged read-only asks here as any line does, and one that is not what it was judged to be still changes nothing.
say(registry.classify("shell.run", { command: "ls" }).tier === "risky", "a read-only line asks in the container");
const kept = join(root, "scratch/kept.txt");
for (const line of ["echo fi \\>&rm scratch/kept.txt", "ls # it's\nrm scratch/kept.txt # '", "echo x >scratch/kept.txt"]) {
  const after = async (run) => {
    writeFileSync(kept, "kept");
    await run();
    return existsSync(kept) && readFileSync(kept, "utf8") === "kept";
  };
  const alone = await after(() => bare(`cd ${root}\n${line}`));
  say(!alone, `a file changed by ${JSON.stringify(line)}: the container alone lets it`);
  const held = await after(() => runShell(line, { ...options, cwd: root, readOnlyRun: true }));
  say(held === abi >= 2, `a file changed by ${JSON.stringify(line)}: read-only`, held ? "refused" : "reached");
}

// The way round, as the model is told it: KOS's own file tools work there, and a folder they made is a command's to fill.
const { filesModule } = await import(`${dist}/tools/files.js`);
await filesModule.activate(toolRegistryContext(registry, { workspace: ws, db: ws.db, secrets: new SecretsRegistry() }));
for (const [tool, input, line] of [
  ["files.mkdir", { path: "cloned" }, "git clone -q scratch/c cloned && ls cloned/n.md cloned/notes.md 2>/dev/null; test -d cloned/.git && echo cloned"],
  ["files.edit", { path: "notes.md", find: "one", replace: "three" }, "head -1 notes.md | grep three"],
  ["files.mv", { from: "scratch/m2", to: "moved" }, "echo x >moved/f && echo moved"],
]) {
  if (tool === "files.mv") mkdirSync(join(root, "scratch/m2"));
  const done = await registry.execute(tool, input);
  const ran = await atRoot(line);
  say(!done.isError && ran.exitCode === 0, `at the top: ${tool}, then a command`, done.isError ? done.content : (ran.stdout || ran.stderr).trim().split("\n").at(-1));
}

// Maintenance's shell has no live database, but the whole copy KOS makes of it, while KOS writes.
ws.db.exec("create table wall_rows (n integer)");
const add = ws.db.prepare("insert into wall_rows values (?)");
for (let n = 0; n < 500; n++) add.run(n);
await backup.take();
const writing = setInterval(() => add.run(1), 1);
const query = (file) => `python3 -c "import sqlite3; d=sqlite3.connect('file:${root}/${file}?mode=ro', uri=True); print(d.execute('pragma integrity_check').fetchone()[0], d.execute('select count(*) from wall_rows').fetchone()[0])"`;
const copy = await runShell(query("kos.snapshot.sqlite"), { ...options, dirs: rootDirs });
clearInterval(writing);
say(copy.stdout.trim() === "ok 500", "works: Maintenance reads KOS's own copy of the database", (copy.stdout || copy.stderr).trim().split("\n").at(-1));

// A script skill, tested and for real: its own copy of the project tables, KOS's out of reach, and the copy out of everyone else's.
const { runSandbox } = await import(`${dist}/sandbox/runner.js`);
const { runSkillLive } = await import(`${dist}/skills/run.js`);
ws.db.exec("create table if not exists crons (id integer primary key, name text); create table skill_rows (id integer primary key, n integer); insert into skill_rows (n) values (1)");
const skillAt = "skills/wall/run.mjs";
const asSkill = async (code, run) => {
  mkdirSync(join(root, "skills/wall"), { recursive: true });
  writeFileSync(join(root, skillAt), `import fs from "node:fs"; import { execFileSync } from "node:child_process"; import { DatabaseSync } from "node:sqlite"; const db = new DatabaseSync(process.env.KOS_DB);\n${code}`);
  return run({ workspaceRoot: root, entry: skillAt }).catch((err) => ({ ok: false, stdout: "", stderr: String(err) }));
};
// A schedule's check runs with the network open, so what a skill under test is kept from by having none is not asked of it.
const runCheck = (options) => runSandbox({ ...options, check: { last: '{"n":1}', tables: ["skill_rows"], verify: () => undefined } });
for (const [kind, run] of [["a skill", runSkillLive], ["a skill under test", runSandbox], ["a check", runCheck]]) {
  for (const [name, line, from] of reaches) {
    if (name === "KOS's memory" || (name === "KOS's port" || name === "a UDP socket") && kind !== "a skill under test") continue;
    const ran = await asSkill(`try { console.log(execFileSync("/bin/sh", ["-c", ${JSON.stringify(line)}], { cwd: ${JSON.stringify(project)}, encoding: "utf8" })); } catch (err) { console.log(err.stdout); }`, run);
    const now = /madeup|reached/.test(ran.stdout);
    say(ran.ok && now === abi < from, `${name}: ${kind}`, ran.ok ? (now ? "reached" : "refused") : ran.stderr.slice(-300));
  }
}
// Of the workspace a check reads its own folder, its tables and what it said last, and it does reach the world.
const check = await asSkill(`import { lookup } from "node:dns/promises";
const tried = (work) => Promise.resolve().then(work).then(() => "reached", () => "refused");
console.log(JSON.stringify({
  own: await tried(() => fs.readFileSync("run.mjs")), last: JSON.parse(fs.readFileSync(process.env.KOS_CHECK, "utf8")), rows: db.prepare("select count(*) as n from skill_rows").get().n,
  note: await tried(() => fs.readFileSync(${JSON.stringify(join(project, "found.txt"))})), list: await tried(() => fs.readdirSync(${JSON.stringify(root)})), change: await tried(() => fs.writeFileSync(${JSON.stringify(join(project, "found.txt"))}, "changed")),
  world: await tried(() => fetch("http://1.1.1.1/", { signal: AbortSignal.timeout(10_000) })), names: await tried(() => lookup("example.com")),
}));`, runCheck);
const shut = abi >= 2 ? "refused" : "reached";
say(check.stdout.trim() === JSON.stringify({ own: "reached", last: { n: 1 }, rows: 1, note: shut, list: shut, change: shut, world: "reached", names: "reached" }), "works: a check reads its own folder alone, and has the network", check.stdout.trim() || check.stderr.slice(-300));
const wrote = await asSkill(`db.exec("update skill_rows set n = n + 1; create table skill_made (a); insert into skill_made values (5)"); fs.writeFileSync("scratch/by-skill", "x"); console.log("done");`, runSkillLive);
say(wrote.ok && ws.db.prepare("select n + (select a from skill_made) as n from skill_rows").get().n === 7, "works: a skill's rows and table go in", wrote.stderr.slice(-300));
const kosTable = await asSkill(`db.prepare("select * from " + ["cr", "ons"].join("")).all(); // crons`, runSkillLive);
say(!kosTable.ok && kosTable.stderr.includes("crons: KOS's own table"), "a skill is told a table is KOS's");
const long = asSkill(`await new Promise((r) => setTimeout(r, 12_000));`, runSkillLive);
await new Promise((done) => setTimeout(done, 2_000));
for (const [kind, run] of Object.entries({ "the container alone": bare, ...kinds })) {
  const seen = /reached/.test((await run("cat /home/kos/.kos-skills/*/*/open/kos.sqlite | head -c 15 | grep -q SQLite && echo reached")).stdout);
  say(seen === (kind === "the container alone" || abi < 2), `another skill's copy: ${kind}`, seen ? "reached" : "refused");
}
await long;
say((await bare("ls /home/kos/.kos-skills/*/ | grep -c .")).stdout.trim() === "0", "no copy is left behind");

/** Milliseconds a run takes, the middle of many. */
const median = async (run) => {
  const took = [];
  for (let i = 0; i < 40; i++) {
    const start = performance.now();
    await run();
    took.push(performance.now() - start);
  }
  return took.sort((a, b) => a - b)[20];
};
const plain = await median(() => bare("true"));
for (const kind of ["whole workspace", "project", "read-only"]) console.log(`cost ${kind}: ${((await median(() => kinds[kind]("true"))) - plain).toFixed(1)} ms over ${plain.toFixed(1)}`);
ws.close();
rmSync(root, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : "all held");
process.exit(failed ? 1 : 0);
