// node bench.mjs <label> <runs> <test file...>: samples the tree's RSS, prints medians.
import { spawn, execSync } from "node:child_process";
import { loadavg, tmpdir } from "node:os";
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, appendFileSync } from "node:fs";
import { join } from "node:path";
const [label, n, ...files] = process.argv.slice(2);
const repo = process.cwd();
const out = "/tmp/bench"; mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rss = (root) => {
  const rows = execSync("ps -axo pid=,ppid=,rss=", { encoding: "utf8", maxBuffer: 1e8 }).trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
  const kids = new Map(); for (const [p, pp, r] of rows) (kids.get(pp) ?? kids.set(pp, []).get(pp)).push([p, r]);
  let sum = 0; const go = (p) => { for (const [c, r] of kids.get(p) ?? []) { sum += r; go(c); } }; go(root); return sum / 1024;
};
const pss = (root) => { // shared pages split among those that share them (Linux)
  try { const rows = execSync("ps -axo pid=,ppid=", { encoding: "utf8" }).trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number)); const kids = new Map(); for (const [p, pp] of rows) (kids.get(pp) ?? kids.set(pp, []).get(pp)).push(p);
    let sum = 0; const go = (p) => { for (const c of kids.get(p) ?? []) { try { sum += Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${c}/smaps_rollup`, "utf8"))[1]); } catch { /* gone */ } go(c); } }; go(root); return sum / 1024; } catch { return 0; } };
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const lock = join(out, "lock");
const acquire = async () => { for (;;) { try { mkdirSync(lock); return; } catch { await sleep(3000); } } };
const free = () => rmSync(lock, { recursive: true, force: true });
process.on("SIGTERM", () => { free(); process.exit(1); });
const runs = [];
for (let i = 1; i <= Number(n); i++) {
  await acquire();
  const load = loadavg()[0].toFixed(1), json = join(out, `${label}-${i}.json`), tmp = mkdtempSync(join(tmpdir(), "kos-bench-"));
  const start = Date.now();
  const child = spawn("./node_modules/.bin/vitest", ["run", "--maxWorkers=2", "--minWorkers=1", "--no-file-parallelism", "--reporter=json", `--outputFile=${json}`, ...files], { cwd: repo, env: { ...process.env, TMPDIR: tmp }, stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d));
  let peak = 0, own = 0; const t = setInterval(() => { peak = Math.max(peak, rss(child.pid)); own = Math.max(own, pss(child.pid)); }, 1000);
  const code = await new Promise((r) => child.on("exit", r)); clearInterval(t);
  const wall = (Date.now() - start) / 1000; writeFileSync(join(out, `${label}-${i}.log`), log);
  await sleep(1500);
  rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  free();
  const j = JSON.parse(readFileSync(json, "utf8"));
  const per = j.testResults.map((f) => ({ file: f.name.replace(repo + "/", ""), s: (f.endTime - f.startTime) / 1000, tests: f.assertionResults.length, sum: f.assertionResults.reduce((a, t) => a + (t.duration ?? 0), 0) / 1000 }));
  runs.push({ load, wall, peak, own, code, passed: j.numPassedTests, failed: j.numFailedTests, skipped: j.numPendingTests, per });
  console.log(`${label} run ${i}: load ${load}, wall ${wall.toFixed(1)}s, peak ${peak.toFixed(0)} MB (PSS ${own.toFixed(0)}), passed ${j.numPassedTests}, failed ${j.numFailedTests}, skipped ${j.numPendingTests}, exit ${code}; ${per.map((p) => `${p.file.split("/").pop()} ${p.s.toFixed(1)}s/${p.tests}`).join(", ")}`);
  for (const f of j.testResults) for (const t of f.assertionResults) if (t.status === "failed") console.log("  FAIL", t.fullName, "\n   ", (t.failureMessages[0] ?? "").slice(0, 600));
}
const tot = runs.map((r) => r.per.reduce((a, p) => a + p.s, 0));
console.log(`${label} MEDIAN ${med(tot).toFixed(1)}s [${Math.min(...tot).toFixed(1)}-${Math.max(...tot).toFixed(1)}] peak ${med(runs.map((r) => r.peak)).toFixed(0)} MB, load ${runs.map((r) => r.load).join("/")}, tests ${runs.map((r) => r.passed).join("/")}`);
appendFileSync(join(out, "all.jsonl"), JSON.stringify({ label, at: new Date().toISOString(), runs }) + "\n");
console.log("ROW " + JSON.stringify({ label, runs }));
if (runs.some((r) => r.code)) process.exitCode = 1;
