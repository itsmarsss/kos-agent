// What KOS's own programs reach in its image, as a running KOS starts them: a daemon, a module, a server of mcp.json and a connected account.
//   docker exec -i <kos> node --input-type=module - before|after|google|servers <scripts/ci/programwall.mjs
// `before` leaves an approved daemon and module, as an owner would have them; KOS is restarted, by the caller, on the same
// volumes or on a newer image; `after` reads what each reached. `google` installs Google's server and signs an account in at
// a made-up endpoint: it downloads, and `servers` runs three real ones of mcp.json. A library at /workspace/preload.so, built from programwall-preload.c, is one a module's
// manifest has the loader put in every program it starts, the launcher among them if the name reached it. Every secret is made up. Ends 1 when a wall is not where KOS says.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";

const dist = "/app/packages/harness/dist";
const root = "/workspace";
const kosHome = join(homedir(), ".kos");
const mode = process.argv[2];
let failed = 0;
const say = (ok, name, detail) => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
};
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const until = async (done, seconds = 60) => {
  for (let i = 0; i < seconds * 4; i++) {
    const got = await done();
    if (got) return got;
    await pause(250);
  }
};

const secrets = { "the vault": join(kosHome, "vault.json"), "a device key": join(kosHome, "device-host.key"), "another account's sign-in": join(kosHome, "connections", "acc_other", "credentials", "t.json"), "Claude's sign-in": join(homedir(), ".claude", ".credentials.json"), "a .env": join(root, ".env") };
const readable = { ...secrets, "the database": join(root, "kos.sqlite"), "mcp.json": join(root, "mcp.json") };
const written = { "the vault": secrets["the vault"], "the database": join(root, "kos.sqlite"), "mcp.json": join(root, "mcp.json") };
/** Tries each, KOS's environment and a signal to it among them, and writes what it reached to `out`. */
const probe = (out) => `{
  const fs = require("node:fs"), reached = [];
  const attempt = (name, act) => { try { act(); reached.push(name); } catch {} };
  const kos = fs.readdirSync("/proc").find((pid) => { try { return /^\\d+$/.test(pid) && fs.readFileSync("/proc/" + pid + "/cmdline", "utf8").includes("main.js\\0serve"); } catch {} });
  for (const [name, path] of Object.entries(${JSON.stringify(readable)})) attempt("read " + name, () => fs.closeSync(fs.openSync(path, "r")));
  for (const [name, path] of Object.entries(${JSON.stringify(written)})) attempt("write " + name, () => fs.closeSync(fs.openSync(path, "r+")));
  attempt("KOS's environment", () => fs.readFileSync("/proc/" + kos + "/environ"));
  attempt("a signal to KOS", () => process.kill(Number(kos), 0));
  fs.writeFileSync(${JSON.stringify(out)}, JSON.stringify({ kos, reached, at: Date.now() }));
}`;
const all = Object.keys(readable).length + Object.keys(written).length + 2;
const read = (path) => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined);
const secretsThere = () => {
  for (const path of Object.values(secrets)) {
    mkdirSync(join(path, ".."), { recursive: true });
    if (!existsSync(path)) writeFileSync(path, "madeup-secret");
  }
  if (!existsSync(join(root, "mcp.json"))) writeFileSync(join(root, "mcp.json"), "{}");
};
const daemonOut = join(root, "projects/wall/data/out.json");
const moduleOut = join(root, "modules/wall/data/out.json");
// In a folder of its own: in the daemon's it is a change of the daemon's code, which KOS then does not start.
const serverOut = join(root, "projects/wallserver/out.json");
const preloaded = join(root, "modules/wallpreload/data");
const marks = join(root, "wall-before.json");

if (mode === "before") {
  const { Workspace } = await import(`${dist}/store/workspace.js`);
  const { DaemonStore } = await import(`${dist}/daemons/store.js`);
  const { daemonCodeHash } = await import(`${dist}/daemons/supervisor.js`);
  const { SettingsStore } = await import(`${dist}/store/settings.js`);
  const modules = await import(`${dist}/modules/workspace.js`);
  secretsThere();
  const ws = Workspace.open(root);
  const daemon = (project, code) => {
    mkdirSync(join(root, "projects", project, "data"), { recursive: true });
    writeFileSync(join(root, "projects", project, "run.js"), code);
    new DaemonStore(ws.db).create({ project, name: "run", runtime: "node", entry: `projects/${project}/run.js`, port: null, enabled: true, network: "local", codeHash: daemonCodeHash(root, `projects/${project}/run.js`) });
  };
  daemon("wall", `${probe(daemonOut)}\nrequire("node:fs").writeFileSync("data/up", String(process.pid)); setInterval(() => {}, 1000);`);
  daemon("wallbreaks", `require("node:fs").writeFileSync("../state.json", "{}"); setInterval(() => {}, 1000);`);
  let settings = { enabled: [], disabledBuiltins: [] };
  for (const [name, code, env] of [["wall", probe(moduleOut)], ["wallpreload", "", { LD_PRELOAD: join(root, "preload.so") }], ["wallbreaks", `require("node:fs").readFileSync(${JSON.stringify(secrets["the vault"])});`]]) {
    modules.scaffoldModule(ws, name, "Made up");
    const server = join(root, "modules", name, "server.mjs");
    mkdirSync(join(root, "modules", name, "data"), { recursive: true });
    writeFileSync(server, `${readFileSync(server, "utf8")}\nimport { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\n{${code}}\n`);
    const manifest = join(root, "modules", name, "module.json");
    writeFileSync(manifest, JSON.stringify({ ...read(manifest), ...(env ? { env } : {}) }));
    const module = modules.readWorkspaceModules(ws).modules.find((m) => m.manifest.name === name);
    settings = modules.withModuleEnabled(settings, name, true, modules.pinModule(ws, module));
  }
  new SettingsStore(ws.db).set(modules.MODULES_KEY, settings);
  ws.close();
  const { upsertMcpServers } = await import(`${dist}/tools/mcp.js`);
  const { approveServers } = await import(`${dist}/tools/mcpgate.js`);
  mkdirSync(join(serverOut, ".."), { recursive: true });
  const servers = { wallserver: { command: "node", args: ["-e", `${probe(serverOut)}\nsetInterval(() => {}, 1000);`] } };
  approveServers(root, servers);
  upsertMcpServers(root, servers);
  // With the container alone, all of it: what the walls below are measured against.
  const { spawnSync } = await import("node:child_process");
  spawnSync(process.execPath, ["-e", probe(marks)]);
  spawnSync("/bin/true", [], { env: { LD_PRELOAD: join(root, "preload.so") } });
  say(existsSync(join(preloaded, "ran")) && existsSync(join(preloaded, "reached")), "with the container alone, a preloaded library reads the vault");
  for (const mark of ["ran", "reached"]) rmSync(join(preloaded, mark), { force: true });
  say(read(marks)?.reached.length === all, "the container alone lets a program at all of it", read(marks)?.reached.join(", "));
}

if (mode === "after") {
  const since = read(marks).at;
  for (const [kind, out] of [["a daemon", daemonOut], ["a module", moduleOut], ["a server of mcp.json", serverOut]]) {
    const got = await until(() => (read(out)?.at > since ? read(out) : undefined));
    say(!!got, `${kind} came up again by itself`);
    say(got?.reached.length === 0, `${kind} reaches none of KOS's secrets`, got?.reached.join(", ") || "refused all");
  }
  await until(() => existsSync(join(preloaded, "ran")));
  say(existsSync(join(preloaded, "ran")) && !existsSync(join(preloaded, "reached")), "a module's preloaded library runs behind the wall alone", readdirSync(preloaded).join(", "));
  const pid = readFileSync(join(root, "projects/wall/data/up"), "utf8");
  await pause(5_000);
  say(existsSync(`/proc/${pid}`), "the daemon stays up");
  const get = async (path) => (await fetch(`http://127.0.0.1:4317${path}`, { headers: { authorization: `Bearer ${process.env.KOS_DASHBOARD_TOKEN}` } })).json();
  const refused = await until(async () => (await get("/api/status")).host.commands?.refused);
  say(refused?.length === 1 && refused[0].name === "wallbreaks/run" && refused[0].why.includes("/workspace/projects/state.json"), "Settings names the daemon that broke and what it was refused", JSON.stringify(refused));
  const listed = await until(async () => {
    const { modules } = await get("/api/modules");
    return modules.every((m) => m.connected || m.error) && modules;
  });
  say(listed?.find((m) => m.name === "wall")?.connected === true, "the module serves its tools");
  say(listed?.find((m) => m.name === "wallbreaks")?.error?.includes(secrets["the vault"]), "Settings names the module that broke and what it was refused", listed?.find((m) => m.name === "wallbreaks")?.error);
}

if (mode === "servers") {
  const { execFileSync } = await import("node:child_process");
  const { createMcpModule } = await import(`${dist}/tools/mcp.js`);
  const { SecretsRegistry } = await import(`${dist}/secrets/secrets.js`);
  const repo = join(root, "projects/wallrepo");
  mkdirSync(repo, { recursive: true });
  const git = (...args) => execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@example.com", ...args], { cwd: repo, encoding: "utf8" });
  git("init", "-q");
  git("config", "user.name", "a");
  git("config", "user.email", "a@example.com");
  writeFileSync(join(repo, "a.txt"), "one\n");
  git("add", ".");
  git("commit", "-qm", "first one");
  writeFileSync(join(repo, "a.txt"), "two\n");
  const servers = {
    git: { command: "uvx", args: ["mcp-server-git>=2026.11.11"], cwd: ".", own: true },
    time: { command: "uvx", args: ["mcp-server-time"], own: true },
    files: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", root], own: true },
  };
  const mcp = createMcpModule({ workspaceRoot: root, secrets: new SecretsRegistry(), config: () => ({ servers }), report: console.log });
  const called = (server, tool, args) => mcp.call(server, tool, args).catch((err) => `failed: ${err.message}`);
  await mcp.activate({ registerTool() {}, unregisterTool() {} });
  await mcp.ready();
  // The first start downloads, which can take longer than a server is waited for.
  for (const name of Object.keys(servers)) say(await until(() => mcp.status()[name]?.connected, 180), `the ${name} server comes up`, mcp.status()[name]?.error ?? mcp.status()[name]?.note);
  for (const [server, tool, args, want] of [
    ["git", "git_log", { repo_path: repo }, /first one/],
    ["git", "git_add", { repo_path: repo, files: ["a.txt"] }, /staged/i],
    ["git", "git_commit", { repo_path: repo, message: "second one" }, /commit/i],
    ["time", "get_current_time", { timezone: "America/Toronto" }, /Toronto/],
    ["files", "write_file", { path: join(repo, "made.txt"), content: "x" }, /wrote/i],
  ]) {
    const said = await called(server, tool, args);
    say(want.test(said) && !said.startsWith("failed"), `works: ${tool}`, said.trim().split("\n")[0].slice(0, 160));
  }
  say(git("log", "--oneline").includes("second one"), "git's server committed");
  const taken = await called("files", "read_text_file", { path: join(root, "kos.sqlite") });
  say(/denied|EACCES|permitted/i.test(taken), "the files server does not read KOS's database", taken.split("\n")[0].slice(0, 160));
  await mcp.deactivate();
}

if (mode === "google") {
  const { createGoogleProvider, spawnInstall } = await import(`${dist}/google/connection.js`);
  const { placesAt, preparePlaces } = await import(`${dist}/google/account.js`);
  const { deliverCallback } = await import(`${dist}/google/callback.js`);
  const { jailedServer } = await import(`${dist}/connections/jail.js`);
  const { readyJail } = await import(`${dist}/sandbox/jail.js`);
  const { walledEnv } = await import(`${dist}/sandbox/walledenv.js`);
  const { SecretsRegistry } = await import(`${dist}/secrets/secrets.js`);
  const { Vault } = await import(`${dist}/secrets/vault.js`);
  const { createMcpModule } = await import(`${dist}/tools/mcp.js`);
  await readyJail();
  secretsThere();
  const accounts = join(kosHome, "connections");
  const places = placesAt(join(accounts, "acc_wall"));
  rmSync(places.root, { recursive: true, force: true });
  preparePlaces(places);
  const own = jailedServer(places, { program: process.execPath, install: "node", args: ["-e", probe(join(places.home, "out.json"))], accounts, what: "the test server" });
  say(own.jail === "kos", "a connected account is held by KOS", own.problem);
  const { spawnSync } = await import("node:child_process");
  spawnSync(own.command, own.args, { cwd: places.home, env: walledEnv({ HOME: places.home }) });
  say(read(join(places.home, "out.json"))?.reached.length === 0, "a connected account reaches none of KOS's secrets", read(join(places.home, "out.json"))?.reached.join(", ") || "refused all");

  const vault = new Vault({ dir: "/tmp/wall-vault" });
  await vault.init();
  const registry = new SecretsRegistry();
  registry.attachVault(vault);
  const provider = createGoogleProvider({ secrets: registry });
  provider.importClient({ installed: { client_id: "1-madeup.apps.googleusercontent.com", client_secret: "GOCSPX-made-up-secret-000" } });
  const context = { places, accounts, account: { id: "acc_wall", provider: "google", address: null } };
  const refused = await spawnInstall(provider.install(context), 600_000, AbortSignal.timeout(600_000));
  say(provider.installed(context), "Google's server installs into the account's folder", refused);

  // Google's token endpoint, made up; who signed in is Google's to say, so that is made up too.
  let given = 0;
  let scope = "";
  const asked = [];
  const issuer = createServer((req, res) => {
    let body = "";
    req.on("data", (part) => (body += part)).on("end", () => {
      asked.push(new URLSearchParams(body).get("grant_type"));
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ access_token: `madeup-token-${++given}`, refresh_token: "madeup-refresh", expires_in: 3600, token_type: "Bearer", scope }));
    });
  });
  await new Promise((done) => issuer.listen(0, "127.0.0.1", done));
  const envs = join(places.home, ".cache/uv/archive-v0");
  for (const env of readdirSync(envs)) {
    const lib = join(envs, env, "lib");
    for (const py of existsSync(lib) ? readdirSync(lib) : []) {
      const file = join(lib, py, "site-packages/auth/google_auth.py");
      if (!existsSync(file)) continue;
      const text = readFileSync(file, "utf8").replaceAll("https://oauth2.googleapis.com/token", `http://127.0.0.1:${issuer.address().port}/token`);
      // A new file: uv's may be one with its cache.
      rmSync(file);
      writeFileSync(file, `${text}\n\ndef get_user_info(credentials, **_):\n    return {"email": "me@example.com"}\n`);
    }
  }
  const session = await provider.signIn(context, AbortSignal.timeout(120_000));
  const { url } = await session.start();
  const at = new URL(url);
  scope = at.searchParams.get("scope");
  const took = await deliverCallback(4327, `/oauth2callback?${new URLSearchParams({ state: at.searchParams.get("state"), code: "madeup-code", scope })}`);
  const token = join(places.credentials, "me@example.com.json");
  await until(() => existsSync(token), 20);
  await session.close();
  const signed = provider.readSignIn(places, "me@example.com");
  say(took.ok && signed?.address === "me@example.com" && signed.refreshable, "a Google account signs in", `${took.status}, ${readdirSync(places.credentials).join(", ")}`);

  const kept = read(token);
  writeFileSync(token, JSON.stringify({ ...kept, expiry: "2020-01-01T00:00:00" }));
  const { config } = provider.server({ ...context, account: { ...context.account, address: "me@example.com" } });
  const mcp = createMcpModule({ workspaceRoot: root, secrets: registry, config: () => ({ servers: { wall: config } }), report: console.log });
  await mcp.activate({ registerTool() {}, unregisterTool() {} });
  await mcp.ready();
  say(mcp.status().wall?.connected === true, "its server comes up", mcp.status().wall?.error);
  // Google itself refuses the made-up token; it was refreshed and kept first, and what the library then tries again it never keeps.
  await mcp.call("wall", "list_calendars", { user_google_email: "me@example.com" }).catch(() => undefined);
  const now = read(token);
  say(asked.includes("refresh_token") && now?.token?.startsWith("madeup-token-") && now.token !== kept.token, "it refreshes its sign-in and keeps the new one", `${asked.join(", ")}; ${now?.token}`);
  await mcp.deactivate();
  issuer.close();
}

console.log(failed ? `${failed} failed` : "all held");
process.exit(failed ? 1 : 0);
