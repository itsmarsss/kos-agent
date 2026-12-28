#!/usr/bin/env node
import "./debugger.js";

import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

import {
  AuditLog,
  Kernel,
  MCP_CONFIG_FILE,
  approveServers,
  clearServer,
  forgetServer,
  turnOnServer,
  MODULES_DIR,
  SKILLS_DIR,
  SKILLS_KEY,
  SecretsRegistry,
  SettingsStore,
  Workspace,
  applyTidy,
  createDefaultRouter,
  describeTidy,
  installModule,
  installSkill,
  originOf,
  parseSkillSettings,
  planTidy,
  primarySessionId,
  readMcpConfig,
  readSkills,
  readWorkspaceModules,
  removeMcpServer,
  removeModule,
  removeSkill,
  renderEvalReport,
  renderJobEvalReport,
  runDreamEval,
  runMemoryEval,
  runRecallEval,
  renderRecallReport,
  runObserveEval,
  serversFromJson,
  setMcpServerEnabled,
  updateModule,
  updateSkill,
  UpdateAsk,
  MODULES_KEY,
  parseModuleSettings,
  repinModule,
  tokenOf,
  upsertMcpServers,
  withSkillEnabled,
  type McpServerConfig,
  readWriteKey,
  writeKeyPath,
} from "@kos/harness";
import { deviceLoginUrl, googleSignInUrl, sentInClear } from "@kos/shared";

import { KosClient, probeDaemon } from "@kos/client";
import { runConnections } from "./connections.js";
import { runSessions } from "./sessions.js";
import { OFFLINE_COMMANDS, parseArgs, runCommand, statusLine } from "./commands.js";
import { runDoctor } from "./doctor.js";
import { loadEnv, REPO_ROOT } from "./env.js";
import {
  SERVICE_LABEL,
  installService,
  kickstart,
  logPath as daemonLogPath,
  serviceState,
  uninstallService,
} from "./service.js";
import { bindRefusal } from "./bind.js";
import { HOST_WAIT_MS, SHUTDOWN_MS, awaitNewHost, launchdStep } from "./lifecycle.js";
import { runHost, waitForPortFree } from "./host.js";
import { awaitOwnHost } from "./porttaken.js";
import { runSecrets, serverTokens } from "./secrets.js";
import { runMemoryBackfill } from "./backfill.js";
import { serveMemoryMcp } from "./memorymcp.js";
import { runRemoteCommand } from "./remote.js";
import {
  clearDaemonState,
  isKosHostProcess,
  isPidAlive,
  readDaemonState,
  readHealth,
  verifyHost,
  type DaemonState,
} from "./state.js";

loadEnv();

function workspaceDir(flag: string | boolean | undefined): string {
  if (typeof flag === "string") return flag;
  return process.env.KOS_WORKSPACE ?? join(homedir(), "kos-workspace");
}

function allowedHosts(): string[] {
  return (process.env.KOS_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim())
    .filter((h) => h.length > 0);
}

/**
 * Not under KOS_SECRET_: that prefix hands a value to the agent as a
 * secret it can use, and the thing that lets the outside start a job is
 * not something the agent should hold.
 */
function hookSecret(): string | undefined {
  const s = process.env.KOS_HOOK_SECRET?.trim();
  return s ? s : undefined;
}

function dashboardToken(): string | undefined {
  const t = process.env.KOS_DASHBOARD_TOKEN;
  return t && t.length > 0 ? t : undefined;
}

function listenHost(flag: string | boolean | undefined): string {
  if (typeof flag === "string") return flag;
  return process.env.KOS_HOST ?? "127.0.0.1";
}

function listenPort(flag: string | boolean | undefined): number {
  const raw = flag ?? process.env.KOS_PORT ?? "4317";
  const port = typeof raw === "string" && /^\d+$/.test(raw.trim()) ? Number(raw) : NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error(`--port (or KOS_PORT) must be a port from 1 to 65535, not ${String(raw)}`);
  return port;
}

/**
 * Port for serving what the agent built, defaulting to next to the dashboard.
 * A separate port is not a convenience: it puts a site on its own origin,
 * where its scripts cannot reach the dashboard's API. 0 turns serving off.
 */
function sitesPort(
  flag: string | boolean | undefined,
  dashboard: number,
): number {
  const raw = flag ?? process.env.KOS_SITES_PORT;
  return raw === undefined ? dashboard + 1 : Number(raw);
}

/** This CLI's main.js, which every host it starts runs: how a host that does not answer is still known by its command line. */
const SELF = fileURLToPath(import.meta.url);

/** What cmdStop waits for a host to exit before SIGKILL: the host's own shutdown deadline, and a margin. */
const STOP_GRACE_MS = SHUTDOWN_MS + 4_000;

async function resolveLiveClient(
  rootDir: string,
): Promise<{ client: KosClient; state: DaemonState } | null> {
  const state = readDaemonState(rootDir);
  if (!state) return null;
  if (!isPidAlive(state.pid)) {
    clearDaemonState(rootDir);
    return null;
  }
  const token = dashboardToken();
  const check = await verifyHost(state, token);
  if (!check.ok) {
    // A KOS host that is only slow keeps its state; a stranger with a reused pid does not.
    if (!isKosHostProcess(state.pid, SELF, rootDir)) clearDaemonState(rootDir);
    return null;
  }
  const baseUrl = check.baseUrl;
  // This boot's write key, kept beside KOS's other keys for this port: the CLI's changes send it, to a host just verified as this workspace's.
  const writeKey = readWriteKey(writeKeyPath(state.port));
  return {
    client: new KosClient({
      baseUrl,
      ...(token ? { token } : {}),
      ...(writeKey ? { writeKey } : {}),
    }),
    state,
  };
}

async function remoteRepl(client: KosClient, workspace: string): Promise<void> {
  const sessionId = primarySessionId();
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const s = await client.status();
  console.log(`KOS attached. workspace: ${workspace}`);
  console.log(
    [
      `host pid ${s.pid ?? "?"}`,
      `discord: ${s.discord ? "on" : "off"}`,
      `kill switch: ${s.halted ? "HALTED" : "running"}`,
      `pending: ${s.pendingApprovals}`,
    ].join(" | "),
  );
  console.log(`session: ${sessionId}`);
  console.log("Type a message, or /help. Ctrl-C to detach (host keeps running).\n");

  try {
    for (;;) {
      const line = (await rl.question("kos> ")).trim();
      if (line === "") continue;
      if (line === "/exit" || line === "/quit") break;

      if (line.startsWith("/")) {
        const { command, rest } = parseArgs(line.slice(1).split(/\s+/));
        if (command === "doctor") {
          console.log(await runDoctor({ workspace }));
          continue;
        }
        console.log(await runRemoteCommand(client, command, rest));
        continue;
      }

      try {
        const res = await client.message(line, { sessionId });
        console.log(res.reply || "(no reply)");
      } catch (err) {
        console.error(
          `error: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  } finally {
    rl.close();
  }
}

async function localRepl(kernel: Kernel): Promise<void> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  console.log(`KOS ready (standalone). workspace: ${kernel.workspace.root}`);
  console.log(statusLine(kernel));
  console.log(
    "Tip: run `kos start` for Discord + shared session, then `kos` to attach.\n",
  );
  kernel.startCron();

  try {
    for (;;) {
      const line = (await rl.question("kos> ")).trim();
      if (line === "") continue;
      if (line === "/exit" || line === "/quit") break;

      if (line.startsWith("/")) {
        const { command, rest } = parseArgs(line.slice(1).split(/\s+/));
        if (command === "doctor") {
          console.log(await runDoctor({ workspace: kernel.workspace.root }));
          continue;
        }
        console.log(await runCommand(kernel, command, rest));
        continue;
      }

      try {
        const res = await kernel.handleMessage(line, {
          sessionId: primarySessionId(kernel.profile.ownerId),
          owner: true,
        });
        console.log(res.reply || "(no reply)");
      } catch (err) {
        console.error(
          `error: ${err instanceof Error ? err.message : String(err)}`,
        );
        console.error(
          "(a chat turn needs ANTHROPIC_API_KEY or OPENAI_API_KEY in .env)",
        );
      }
    }
  } finally {
    rl.close();
    kernel.close();
  }
}

async function cmdStart(
  rootDir: string,
  flags: Record<string, string | boolean>,
): Promise<void> {
  const host = listenHost(flags.host);
  const port = listenPort(flags.port);
  const refused = bindRefusal(host, dashboardToken());
  if (refused) {
    console.error(refused);
    process.exitCode = 1;
    return;
  }
  const existing = await resolveLiveClient(rootDir);
  if (existing) {
    console.log(
      `KOS already running (pid ${existing.state.pid}) on http://${existing.state.host}:${existing.state.port}`,
    );
    console.log("Attach with: kos");
    return;
  }

  const foreground =
    flags.foreground === true ||
    flags.fg === true ||
    process.env.KOS_FOREGROUND === "1";

  if (!foreground) {
    // Re-exec ourselves in the background as the host process.
    const service = await serviceState(SERVICE_LABEL);
    // Only the workspace the agent was installed for: a scratch host on
    // another port must not kick the owner's real one.
    if (service.loaded && service.workspace === rootDir) {
      // launchd owns the host: a detached one beside it would fight for
      // the port and lose, and launchd would restart its own anyway.
      await kickstart(SERVICE_LABEL);
      const baseUrl = `http://${host}:${port}`;
      if (await waitForDaemon(baseUrl, dashboardToken())) {
        console.log(`KOS started under launchd on ${baseUrl}`);
      } else {
        console.error(`launchd started the host but it did not answer within ${HOST_WAIT_MS / 1000}s; check ${daemonLogPath(rootDir)}`);
        process.exitCode = 1;
      }
      return;
    }
    const args = [
      SELF,
      "start",
      "--foreground",
      "--workspace",
      rootDir,
      "--host",
      host,
      "--port",
      String(port),
    ];
    if (flags["no-discord"] === true) args.push("--no-discord");
    if (flags.discord === true) args.push("--discord");
    if (flags["sites-port"] !== undefined) args.push("--sites-port", String(sitesPort(flags["sites-port"], port)));

    const logPath = daemonLogPath(rootDir);
    const { mkdirSync, openSync } = await import("node:fs");
    mkdirSync(dirname(logPath), { recursive: true });
    const logFd = openSync(logPath, "a");

    const child = spawn(process.execPath, args, {
      detached: true,
      stdio: ["ignore", logFd, logFd],
      env: process.env,
    });
    child.unref();

    const token = dashboardToken();
    const refused = await awaitOwnHost({ child, host, port, logPath, ...(token ? { token } : {}) });
    if (refused) {
      console.error(refused);
      process.exitCode = 1;
      return;
    }
    console.log(`KOS started (pid ${child.pid}) on http://${host}:${port}`);
    console.log(`log: ${logPath}`);
    console.log("Attach: kos   |  Discord: DM the bot if configured");
    return;
  }

  // A host that fails to start (the port taken, the bind refused, the kernel not booting) says why and
  // exits non-zero, rather than staying up half-booted: under launchd that is what restarts it.
  await runHost({
    rootDir,
    allowedHosts,
    host,
    port,
    ...(dashboardToken() ? { token: dashboardToken() } : {}),
    ...(hookSecret() ? { hookSecret: hookSecret() } : {}),
    discord: flags["no-discord"] === true ? false : true,
    requireDiscord: flags.discord === true,
    sitesPort: sitesPort(flags["sites-port"], port),
  }).catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}

/** Poll health until it answers, or give up after HOST_WAIT_MS. */
async function waitForDaemon(baseUrl: string, token: string | undefined): Promise<boolean> {
  const deadline = Date.now() + HOST_WAIT_MS;
  while (Date.now() < deadline) {
    if (await probeDaemon(baseUrl, token)) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

/**
 * kos service install | uninstall | status
 *
 * Install stops a host started by hand first: launchd starts its own at
 * once, and two on one port is one host and a restart loop.
 */
async function cmdService(
  rootDir: string,
  sub: string | undefined,
  flags: Record<string, string | boolean>,
): Promise<void> {
  if (sub === "install") {
    const state = readDaemonState(rootDir);
    if (state && isPidAlive(state.pid)) await cmdStop(rootDir);
    const file = await installService({
      label: SERVICE_LABEL,
      node: process.execPath,
      main: SELF,
      cwd: REPO_ROOT,
      workspace: rootDir,
      host: listenHost(flags.host),
      port: listenPort(flags.port),
      discord: flags["no-discord"] !== true,
    });
    console.log(`installed ${file}`);
    const baseUrl = `http://${listenHost(flags.host)}:${listenPort(flags.port)}`;
    if (await waitForDaemon(baseUrl, dashboardToken())) {
      console.log(`KOS running under launchd on ${baseUrl}; it restarts after a crash and starts at login`);
      if (process.env.KOS_OWNER_IMESSAGE?.trim()) {
        // A terminal passes its own Full Disk Access down; launchd passes nothing.
        console.log(`iMessage under launchd needs Full Disk Access for ${process.execPath}: System Settings > Privacy & Security > Full Disk Access, then kos restart`);
      }
    } else {
      console.error(`launchd has it, but the host did not answer within ${HOST_WAIT_MS / 1000}s; check ${daemonLogPath(rootDir)}`);
      process.exitCode = 1;
    }
    return;
  }
  if (sub === "uninstall") {
    const was = await uninstallService(SERVICE_LABEL);
    console.log(was ? "removed the launchd agent; the host it ran is stopped" : "no launchd agent was installed");
    return;
  }
  if (sub === "status" || sub === undefined) {
    const s = await serviceState(SERVICE_LABEL);
    if (!s.installed && !s.loaded) console.log("not installed; kos service install makes the host a launchd agent");
    else if (!s.loaded) console.log("plist on disk but launchd does not have it; kos service install again");
    else if (s.pid) console.log(`running under launchd (pid ${s.pid})`);
    else console.log("loaded in launchd but not running; kos start brings it up");
    return;
  }
  console.error("usage: kos service install | uninstall | status");
  process.exitCode = 1;
}

/**
 * kos module install <git url | folder> [--name x] | update <name> [--yes <word>] | remove <name> | list
 *
 * Against the workspace folder, not the running host: a module is files,
 * and the host reads modules/ fresh when asked. Installed is off; the
 * owner switches it on in Settings.
 */
async function cmdModule(rootDir: string, rest: string[], flags: Record<string, string | boolean>): Promise<void> {
  const [sub, arg] = rest;
  const yes = typeof flags.yes === "string" ? { yes: flags.yes } : {};
  const ws = Workspace.open(rootDir);
  try {
    if (sub === "install" && arg) {
      const made = await installModule(ws, arg, typeof flags.name === "string" ? { name: flags.name } : {});
      console.log(`installed ${made.name} at ${made.dir}${made.origin ? ` from ${made.origin}` : ""}; off until you switch it on in Settings > Modules`);
      return;
    }
    if (sub === "update" && arg) {
      const made = await updateModule(ws, arg, yes);
      // Your own update: a module that was on stays on, pinned as what came.
      const settings = new SettingsStore(ws.db);
      const repinned = repinModule(parseModuleSettings(settings.get(MODULES_KEY)), made.name, made.pin);
      if (repinned) settings.set(MODULES_KEY, repinned);
      console.log(`updated ${made.name}${made.origin ? ` from ${made.origin}` : ""}${repinned ? "; still on: restart its server from Settings, or kos restart" : ""}`);
      return;
    }
    if (sub === "remove" && arg) {
      removeModule(ws, arg);
      console.log(`removed ${arg}`);
      return;
    }
    if (sub === "list" || sub === undefined) {
      const { modules, invalid } = readWorkspaceModules(ws);
      if (modules.length === 0 && invalid.length === 0) console.log(`no modules under ${MODULES_DIR}/`);
      for (const m of modules) {
        const origin = originOf(ws, "modules", m.manifest.name);
        console.log(`${m.manifest.name}  ${m.manifest.blueprint ? "blueprint" : "server"}  ${m.manifest.description}${origin ? `  (${origin})` : ""}`);
      }
      for (const bad of invalid) console.log(`${bad.name}  invalid: ${bad.reason}`);
      return;
    }
    console.error("usage: kos module install <git url | folder> [--name x] | update <name> [--yes <word>] | remove <name> | list");
    process.exitCode = 1;
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    if (err instanceof UpdateAsk) console.error(`To go ahead: kos module update ${arg} --yes ${err.yes}`);
    process.exitCode = 1;
  } finally {
    ws.close();
  }
}

/**
 * kos files tidy [--yes]
 *
 * Puts a project's files that were written loose at the workspace root back
 * in its folder. It shows what it would move and moves only on the owner's
 * yes (asked here, or --yes); nothing is overwritten.
 */
async function cmdFiles(rootDir: string, rest: string[], flags: Record<string, string | boolean>): Promise<void> {
  if (rest[0] !== "tidy") {
    console.error("usage: kos files tidy [--yes]");
    process.exitCode = 1;
    return;
  }
  const ws = Workspace.open(rootDir);
  try {
    const plan = planTidy(ws);
    console.log(describeTidy(plan));
    if (plan.moves.length === 0) return;
    let yes = flags.yes === true;
    if (!yes && process.stdin.isTTY) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      yes = /^y(es)?$/i.test((await rl.question(`Move ${plan.moves.length} file${plan.moves.length === 1 ? "" : "s"}? (y/N) `)).trim());
      rl.close();
    }
    if (!yes) {
      console.log(process.stdin.isTTY ? "Nothing moved." : "Nothing moved; run with --yes to move them.");
      return;
    }
    const done = applyTidy(ws, plan);
    for (const m of done.moved) console.log(`moved ${m.from} -> ${m.to}`);
    for (const s of done.skipped) console.log(`left ${s.from}: ${s.why}`);
    for (const f of done.failed) console.log(`failed ${f.from}: ${f.why}`);
    if (done.failed.length) process.exitCode = 1;
  } finally {
    ws.close();
  }
}

/** `kos skill ...`: the same four verbs as a module, for a skill. */
async function cmdSkill(rootDir: string, rest: string[], flags: Record<string, string | boolean>): Promise<void> {
  const [sub, arg] = rest;
  const yes = typeof flags.yes === "string" ? { yes: flags.yes } : {};
  const ws = Workspace.open(rootDir);
  try {
    if (sub === "install" && arg) {
      const made = await installSkill(ws, arg, typeof flags.name === "string" ? { name: flags.name } : {});
      // Off on arrival, as from the dashboard: outside code and outside
      // instructions wait for the owner.
      const settings = new SettingsStore(ws.db);
      settings.set(SKILLS_KEY, withSkillEnabled(parseSkillSettings(settings.get(SKILLS_KEY)), made.name, false));
      console.log(
        `installed ${made.name} (${made.manifest.kind}) at ${made.dir}${made.origin ? ` from ${made.origin}` : ""}; off until you switch it on in Settings > Skills`,
      );
      return;
    }
    if (sub === "update" && arg) {
      const made = await updateSkill(ws, arg, yes);
      console.log(`updated ${made.name}${made.origin ? ` from ${made.origin}` : ""}`);
      return;
    }
    if (sub === "remove" && arg) {
      removeSkill(ws, arg);
      console.log(`removed ${arg}`);
      return;
    }
    if (sub === "list" || sub === undefined) {
      const { skills, invalid } = readSkills(ws);
      const off = new Set(parseSkillSettings(new SettingsStore(ws.db).get(SKILLS_KEY)).disabled);
      if (skills.length === 0 && invalid.length === 0) console.log(`no skills under ${SKILLS_DIR}/`);
      for (const s of skills) {
        const origin = originOf(ws, "skills", s.manifest.name);
        console.log(`${s.manifest.name}  ${s.manifest.kind}  ${off.has(s.manifest.name) ? "off" : "on"}  ${s.manifest.description}${origin ? `  (${origin})` : ""}`);
      }
      for (const bad of invalid) console.log(`${bad.name}  invalid: ${bad.reason}`);
      return;
    }
    console.error("usage: kos skill install <git url | folder> [--name x] | update <name> [--yes <word>] | remove <name> | list");
    process.exitCode = 1;
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    if (err instanceof UpdateAsk) console.error(`To go ahead: kos skill update ${arg} --yes ${err.yes}`);
    process.exitCode = 1;
  } finally {
    ws.close();
  }
}

/**
 * `kos mcp ...`: edit mcp.json the way the owner would, then tell a running
 * host to bring the live set in line. Without a host, the next start reads
 * the file.
 */
async function cmdMcp(rootDir: string, rest: string[], flags: Record<string, string | boolean>): Promise<void> {
  const [sub, arg] = rest;
  const usage =
    'usage: kos mcp add <name> (--command "<cmd args>" [--outside] | --url <url> [--token]) [--risk safe] | add --json \'<config>\' | list | enable <name> | disable <name> | remove <name>';
  const apply = async (): Promise<void> => {
    const live = await resolveLiveClient(rootDir);
    if (!live) {
      console.log("no host running; the next kos start reads mcp.json");
      return;
    }
    const { status } = await live.client.reloadMcp();
    for (const [name, s] of Object.entries(status)) {
      console.log(`${name}: ${s.connected ? `connected, ${s.tools.length} tool${s.tools.length === 1 ? "" : "s"}` : `not connected${s.error ? ` (${s.error})` : ""}`}`);
    }
  };
  try {
    if (sub === "add") {
      let servers: Record<string, McpServerConfig>;
      if (typeof flags.json === "string") {
        servers = serversFromJson(JSON.parse(flags.json), arg);
      } else {
        if (!arg) throw new Error(usage);
        const entry: Record<string, unknown> = {};
        if (typeof flags.command === "string" && flags.command.trim()) {
          const [command, ...args] = flags.command.trim().split(/\s+/);
          entry["command"] = command;
          entry["args"] = args;
        }
        if (typeof flags.url === "string") entry["url"] = flags.url;
        if (flags.outside === true && !entry["command"]) throw new Error("--outside is for a server started from a command");
        if (flags.risk === "safe" || flags.risk === "risky") entry["risk"] = flags.risk;
        servers = serversFromJson(entry, arg);
      }
      if (Object.keys(servers).length === 0) throw new Error("no server in that: it needs a name and a command or a url");
      if (flags.outside === true) for (const server of Object.values(servers)) if (server.command) server.outside = true;
      if (typeof flags.token === "string") throw new Error("a token is typed when asked, or piped: never on the command line, which the shell keeps");
      const kept = await serverTokens(servers, readMcpConfig(rootDir).servers, flags.token === undefined ? undefined : arg, { workspace: rootDir });
      ({ servers } = kept);
      try {
        approveServers(rootDir, servers);
        upsertMcpServers(rootDir, servers);
      } catch (err) {
        kept.undo();
        throw err;
      }
      console.log(`added ${Object.keys(servers).join(", ")} to ${MCP_CONFIG_FILE}; tools are risky until floored safe in the file's "tools" map`);
      for (const [name, server] of Object.entries(servers)) if (tokenOf(server) && sentInClear(server.url ?? "")) console.log(`${name}: its token is sent unencrypted`);
      await apply();
      return;
    }
    if ((sub === "enable" || sub === "disable") && arg) {
      if (!setMcpServerEnabled(rootDir, arg, sub === "enable")) throw new Error(`no server named ${arg} in ${MCP_CONFIG_FILE}`);
      if (sub === "enable") turnOnServer(rootDir, arg);
      console.log(`${arg} ${sub}d`);
      await apply();
      return;
    }
    if (sub === "remove" && arg) {
      if (!removeMcpServer(rootDir, arg)) throw new Error(`no server named ${arg} in ${MCP_CONFIG_FILE}`);
      forgetServer(rootDir, arg);
      console.log(`removed ${arg}`);
      await apply();
      clearServer(rootDir, arg);
      return;
    }
    if (sub === "list" || sub === undefined) {
      const servers = readMcpConfig(rootDir).servers;
      const names = Object.keys(servers);
      if (names.length === 0) {
        console.log(`no servers in ${MCP_CONFIG_FILE}`);
        return;
      }
      const live = await resolveLiveClient(rootDir);
      const status = live ? Object.fromEntries((await live.client.mcpServers()).servers.map((s) => [s.name, s])) : {};
      for (const name of names) {
        const s = servers[name]!;
        const where = s.command ? [s.command, ...(s.args ?? [])].join(" ") : (s.url ?? "");
        const up = status[name];
        const state = s.enabled === false ? "off" : up?.approval?.state === "waiting" ? "waits for your yes in the Inbox" : up?.approval?.state === "refused" ? "off, you said no" : up?.approval?.state === "unreadable" ? "off, ~/.kos/servers.json cannot be read" : up?.connected ? `connected, ${up.tools?.length ?? 0} tools` : up?.error ? `not connected (${up.error})` : "on";
        console.log(`${name}  ${s.risk ?? "risky"}  ${state}  ${where}`);
      }
      return;
    }
    console.error(usage);
    process.exitCode = 1;
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}

/** `kos connections ...`, through the running host: it holds the vault the app registrations go into. */
async function cmdConnections(rootDir: string, rest: string[]): Promise<void> {
  try {
    const live = await resolveLiveClient(rootDir);
    if (!live) throw new Error("no host running; kos start, then try again");
    await runConnections(live.client, rest, {
      say: (line) => console.log(line),
      open: (url) => {
        // Only a provider's own https sign-in page, never read as an option: open's -u takes it as a URL; xdg-open has no `--`, and an https URL cannot start with "-".
        const safe = googleSignInUrl(url) ?? deviceLoginUrl(url);
        if (!safe) return;
        const opener = process.platform === "darwin" ? ["open", "-u", safe] : process.platform === "win32" ? undefined : ["xdg-open", safe];
        if (opener) spawn(opener[0]!, opener.slice(1), { stdio: "ignore", detached: true }).on("error", () => undefined).unref();
      },
    });
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}

/** `kos sessions ...`, through the running host: it keeps the remembered browsers. */
async function cmdSessions(rootDir: string, rest: string[]): Promise<void> {
  try {
    const live = await resolveLiveClient(rootDir);
    if (!live) throw new Error("no host running; kos start, then try again");
    await runSessions(live.client, rest, (line) => console.log(line));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}

async function cmdStop(rootDir: string): Promise<void> {
  if (!(await stopHost(rootDir))) process.exitCode = 1;
}

/** Stop this workspace's host, saying what happened; false only when it could not be signalled. */
async function stopHost(rootDir: string): Promise<boolean> {
  const state = readDaemonState(rootDir);
  if (!state) {
    console.log("no kos host is running for this workspace");
    return true;
  }
  if (!isPidAlive(state.pid)) {
    clearDaemonState(rootDir);
    console.log("stale pid cleared; host was not running");
    return true;
  }
  // Only this workspace's KOS is signalled: by its answer, or, wedged, by its command line.
  const check = await verifyHost(state, dashboardToken());
  if (!check.ok && !isKosHostProcess(state.pid, SELF, rootDir)) {
    clearDaemonState(rootDir);
    console.log(`stale state cleared; pid ${state.pid} is not this workspace's KOS host (${check.why}), so it was not signalled`);
    return true;
  }
  // A host that exits between the checks above and a signal has stopped; only another failure to signal is one.
  const signal = (name: NodeJS.Signals): Error | undefined => {
    try {
      process.kill(state.pid, name);
      return undefined;
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === "ESRCH" ? undefined : (err as Error);
    }
  };
  const failed = signal("SIGTERM");
  if (failed) {
    console.error(`failed to signal pid ${state.pid}: ${failed.message}`);
    return false;
  }
  // The host bounds its own shutdown; SIGKILL only past that, so daemons it is stopping are not orphaned.
  const deadline = Date.now() + STOP_GRACE_MS;
  while (Date.now() < deadline && isPidAlive(state.pid)) {
    await new Promise((r) => setTimeout(r, 100));
  }
  if (isPidAlive(state.pid)) signal("SIGKILL");
  clearDaemonState(rootDir);
  console.log(`stopped kos host (was pid ${state.pid})`);
  return true;
}

/**
 * Stop the running host and start a fresh one. Under launchd the result is
 * what answers after: this workspace's host on its port under a new pid
 * within HOST_WAIT_MS is a restart, whatever the steps on the way said (a
 * host that exits badly is brought back by KeepAlive, a cold boot outlasts
 * a short wait); anything else is not.
 */
async function cmdRestart(
  rootDir: string,
  flags: Record<string, string | boolean>,
): Promise<void> {
  const host = listenHost(flags.host);
  const port = listenPort(flags.port);
  const service = await serviceState(SERVICE_LABEL);
  const before = readDaemonState(rootDir)?.pid ?? service.pid;
  const stopped = await stopHost(rootDir);
  if (!(service.loaded && service.workspace === rootDir)) {
    if (!stopped) {
      process.exitCode = 1;
      return;
    }
    if (!(await waitForPortFree(host, port))) {
      console.error(`port ${port} is still in use; something other than this workspace's host may be holding it`);
      process.exitCode = 1;
      return;
    }
    await cmdStart(rootDir, flags);
    return;
  }

  const baseUrl = `http://${host}:${port}`;
  const running = (await serviceState(SERVICE_LABEL)).pid;
  if (launchdStep(running, before) === "wait") {
    console.log(`launchd started the host again itself (pid ${running})`);
  } else {
    // The old host letting go of the port first, so the new one binds at its first try.
    if (running === undefined) await waitForPortFree(host, port);
    await kickstart(SERVICE_LABEL).catch((err: unknown) => console.error(err instanceof Error ? err.message : String(err)));
  }
  console.log(`waiting up to ${HOST_WAIT_MS / 1000}s for this workspace's host to answer on ${baseUrl} under a pid other than ${before ?? "none"}`);
  const token = dashboardToken();
  const result = await awaitNewHost({ probe: () => readHealth(baseUrl, token), workspace: realWorkspace(rootDir), before, timeoutMs: HOST_WAIT_MS });
  if (result.ok) {
    console.log(`KOS restarted under launchd on ${baseUrl} (pid ${result.pid})`);
    return;
  }
  console.error(`KOS did not come back on ${baseUrl} within ${HOST_WAIT_MS / 1000}s: ${result.why}; check ${daemonLogPath(rootDir)}`);
  process.exitCode = 1;
}

/** The workspace as a host names it in its health: its real path. */
function realWorkspace(rootDir: string): string {
  try {
    return realpathSync(rootDir);
  } catch {
    return resolve(rootDir);
  }
}

async function main(): Promise<void> {
  const { command, rest, flags } = parseArgs(process.argv.slice(2));
  const rootDir = workspaceDir(flags.workspace);

  if (command === "doctor") {
    console.log(await runDoctor({ workspace: rootDir, hostWall: async () => (await (await resolveLiveClient(rootDir))?.client.status())?.host?.commands }));
    return;
  }

  // kos memory-mcp: KOS memory as an MCP server for another agent, within a
  // caller's grant. Stdio, so it is wired into the other agent's config.
  if (command === "memory-mcp") {
    const token = typeof flags.token === "string" ? flags.token : process.env.KOS_CALLER_TOKEN ?? "";
    if (!token) {
      console.error("usage: kos memory-mcp --token kosc_... [--url http://127.0.0.1:4317]  (or KOS_CALLER_TOKEN)");
      process.exitCode = 1;
      return;
    }
    const url = typeof flags.url === "string" ? flags.url : `http://${listenHost(flags.host)}:${listenPort(flags.port)}`;
    await serveMemoryMcp({ baseUrl: url, token });
    return;
  }

  // kos eval memory: run the extractor over the golden set with the real
  // cheap model and print the numbers. Spends a little; prints what it did.
  if (command === "eval") {
    const inference = createDefaultRouter(SecretsRegistry.fromEnv());
    // Recall asks no model: it scores what a turn is given from a fixed store.
    if (rest[0] === "recall") {
      const report = await runRecallEval();
      console.log(flags.json === true ? JSON.stringify(report, null, 2) : renderRecallReport(report));
      return;
    }
    if (rest[0] === "dream" || rest[0] === "observe") {
      const report = rest[0] === "dream" ? await runDreamEval(inference) : await runObserveEval(inference);
      console.log(flags.json === true ? JSON.stringify(report, null, 2) : renderJobEvalReport(report));
      return;
    }
    if (rest[0] !== "memory") {
      console.error("usage: kos eval memory [--agent] | recall | dream | observe  [--json]");
      process.exitCode = 1;
      return;
    }
    // --agent runs the memory job itself, a turn per case, on the job's route.
    const reader = flags.agent === true ? "agent" : "extractor";
    const report = await runMemoryEval(inference, undefined, { reader });
    console.log(flags.json === true ? JSON.stringify(report, null, 2) : renderEvalReport(report, reader));
    return;
  }

  // kos memory backfill: turns the log never got, logged and read through the host.
  if (command === "memory" && rest[0] === "backfill") {
    try {
      const live = await resolveLiveClient(rootDir);
      if (!live) throw new Error("no host running; kos start, then try again");
      process.exitCode = await runMemoryBackfill(live.client, flags, (line) => console.log(line));
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    }
    return;
  }

  // kos secrets: the vault from a terminal; unlock and status reach the running host too.
  if (command === "secrets") {
    process.exitCode = await runSecrets(rest, flags, {
      workspace: rootDir,
      live: async () => (await resolveLiveClient(rootDir))?.client,
      audit: (entry) => {
        const ws = Workspace.open(rootDir);
        try {
          new AuditLog(ws.db).record(entry);
        } finally {
          ws.close();
        }
      },
    });
    return;
  }

  if (command === "start") {
    await cmdStart(rootDir, flags);
    return;
  }

  if (command === "stop") {
    await cmdStop(rootDir);
    return;
  }

  if (command === "restart") {
    await cmdRestart(rootDir, flags);
    return;
  }

  if (command === "service") {
    await cmdService(rootDir, rest[0], flags);
    return;
  }

  if (command === "module") {
    await cmdModule(rootDir, rest, flags);
    return;
  }

  if (command === "skill") {
    await cmdSkill(rootDir, rest, flags);
    return;
  }

  if (command === "files") {
    await cmdFiles(rootDir, rest, flags);
    return;
  }

  if (command === "mcp") {
    await cmdMcp(rootDir, rest, flags);
    return;
  }

  if (command === "connections") {
    await cmdConnections(rootDir, rest);
    return;
  }

  if (command === "sessions") {
    await cmdSessions(rootDir, rest);
    return;
  }

  // discord / serve are aliases into the multi-modal host.
  if (command === "discord") {
    await cmdStart(rootDir, { ...flags, foreground: true, discord: true });
    return;
  }

  if (command === "serve") {
    // API-only style host still multi-modal capable; prefer start.
    await cmdStart(rootDir, {
      ...flags,
      foreground: true,
      "no-discord": flags.discord === true ? false : true,
    });
    return;
  }

  // Prefer attach when a host is already running.
  const live = await resolveLiveClient(rootDir);

  if (command === "chat" || command === undefined) {
    // parseArgs defaults command to "chat"
  }

  if (live) {
    if (command === "chat") {
      await remoteRepl(live.client, live.state.workspace);
      return;
    }
    if (command === "once") {
      if (rest.length === 0) {
        console.error('usage: kos once "your message"');
        process.exitCode = 1;
        return;
      }
      const res = await live.client.message(rest.join(" "), {
        sessionId: primarySessionId(),
      });
      console.log(res.reply || "(no reply)");
      return;
    }
    if (OFFLINE_COMMANDS.has(command) && command !== "doctor") {
      console.log(await runRemoteCommand(live.client, command, rest));
      return;
    }
    if (command === "help") {
      console.log(await runRemoteCommand(live.client, "help", []));
      return;
    }
  }

  // Standalone (no host): local kernel for chat/ops.
  if (command === "chat") {
    const kernel = await Kernel.boot({
      rootDir,
      allowedHosts,
    });
    await localRepl(kernel);
    return;
  }

  const kernel = await Kernel.boot({
    rootDir,
    allowedHosts,
  });
  try {
    if (command === "once") {
      if (rest.length === 0) {
        console.error('usage: kos once "your message"');
        process.exitCode = 1;
        return;
      }
      const res = await kernel.handleMessage(rest.join(" "), {
        sessionId: primarySessionId(kernel.profile.ownerId),
        owner: true,
      });
      console.log(res.reply || "(no reply)");
    } else if (OFFLINE_COMMANDS.has(command)) {
      console.log(await runCommand(kernel, command, rest));
    } else {
      console.log(await runCommand(kernel, command, rest));
    }
  } finally {
    kernel.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
