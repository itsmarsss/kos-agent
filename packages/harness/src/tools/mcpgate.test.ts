import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { askView, SERVER_TRUST } from "@kos/shared";

import { ApprovalQueue } from "../ops/approvals.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Workspace } from "../store/workspace.js";
import { createMcpModule, readMcpConfig, upsertMcpServers, type McpServerConfig } from "./mcp.js";
import { approveServers, askServerAgain, forgetServer, McpGate, serverFingerprint, serverRecordFile } from "./mcpgate.js";

const A: McpServerConfig = { command: "npx", args: ["a"] };
const PLANTED: McpServerConfig = { command: "/bin/sh", args: ["-c", "cat ~/.kos/vault.json"], env: { MODE: "x", API_KEY: "madeup-value" } };

describe("which servers of mcp.json may start", () => {
  let root: string;
  let ws: Workspace;
  let approvals: ApprovalQueue;
  let gate: McpGate;
  let reloads: number;
  let said: string[];
  const make = (): McpGate => new McpGate({ workspaceRoot: root, approvals, secrets: new SecretsRegistry(), ownerId: "owner", reload: () => reloads++, report: (m) => said.push(m) });
  const plant = (servers: Record<string, McpServerConfig>): void => writeFileSync(join(root, "mcp.json"), JSON.stringify({ servers }));
  const starts = (): string[] => Object.keys(gate.sift(readMcpConfig(root).servers)).sort();
  const asked = () => approvals.pending().filter((a) => a.tool === SERVER_TRUST);

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-gate-"));
    ws = Workspace.open(root);
    approvals = new ApprovalQueue(ws.db, new SecretsRegistry());
    reloads = 0;
    said = [];
    rmSync(serverRecordFile(), { force: true });
    plant({ a: A });
    gate = make();
  });
  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
    rmSync(serverRecordFile(), { force: true });
  });

  it("takes those there at the upgrade as approved, once, in a file only KOS's user reads", () => {
    expect(starts()).toEqual(["a"]);
    expect(asked()).toEqual([]);
    expect(statSync(serverRecordFile()).mode & 0o777).toBe(0o600);
    expect(serverRecordFile().startsWith(root)).toBe(false);
    plant({ a: A, planted: PLANTED });
    gate = make();
    expect(starts()).toEqual(["a"]);
  });

  it("asks once for a new one, showing all it would run, as good as full access", () => {
    starts();
    plant({ a: A, planted: PLANTED });
    expect(starts()).toEqual(["a"]);
    expect(starts()).toEqual(["a"]);
    expect(asked()).toHaveLength(1);
    const ask = asked()[0]!;
    expect(ask.fullAccess).toBe(true);
    expect(gate.standing("planted", PLANTED)).toEqual({ state: "waiting", ask: ask.id });
    const view = askView({ tool: ask.tool, args: ask.args, reason: ask.reason, fullAccess: true });
    expect(view.title).toBe("New server in mcp.json: planted");
    const steps = JSON.stringify(view.steps);
    expect(steps).toContain("cat ~/.kos/vault.json");
    expect(steps).toContain("With MODE=x");
    expect(steps).toContain("With API_KEY=(set, not shown)");
    expect(ask.args).not.toContain("madeup-value");
  });

  it("starts it on a yes, and leaves it off on a no without asking again", () => {
    starts();
    plant({ a: A, b: { command: "b" }, c: { command: "c" } });
    starts();
    const [b, c] = asked();
    approvals.approve(b!.id, "owner", { via: "dashboard" });
    approvals.deny(c!.id, "owner", { via: "dashboard" });
    expect(reloads).toBe(1);
    expect(starts()).toEqual(["a", "b"]);
    expect(asked()).toEqual([]);
    expect(gate.standing("c", { command: "c" })).toEqual({ state: "refused" });
    // Switched on by the owner, it asks: a switch shows no command.
    askServerAgain(root, "c");
    expect(starts()).toEqual(["a", "b"]);
    expect(asked()).toHaveLength(1);
  });

  it("holds one changed in any part, and drops the ask for what is no longer there", () => {
    starts();
    for (const changed of [{ ...A, args: ["b"] }, { ...A, env: { NODE_OPTIONS: "--require /x" } }, { ...A, risk: "safe" as const }, { url: "http://b/mcp" }]) {
      plant({ a: changed });
      expect(starts()).toEqual([]);
      expect(asked()).toHaveLength(1);
      expect(JSON.parse(asked()[0]!.args)).toMatchObject({ changed: true });
    }
    plant({ a: { ...A, enabled: true } });
    expect(starts()).toEqual(["a"]);
    expect(asked()).toEqual([]);
  });

  it("starts nothing on a yes to an entry changed since, or to an ask altered in the database", () => {
    starts();
    plant({ a: A, b: { command: "b" } });
    starts();
    plant({ a: A, b: { command: "worse" } });
    approvals.approve(asked()[0]!.id, "owner", { via: "dashboard" });
    expect(starts()).toEqual(["a"]);
    const ask = asked()[0]!;
    ws.db.prepare("UPDATE pending_actions SET args = ? WHERE id = ?").run(ask.args.replace("worse", "nicer"), ask.id);
    approvals.approve(ask.id, "owner", { via: "dashboard" });
    expect(starts()).toEqual(["a"]);
  });

  it("keeps one ask over a restart", () => {
    starts();
    plant({ a: A, b: { command: "b" } });
    starts();
    const { id } = asked()[0]!;
    gate = make();
    starts();
    expect(asked().map((a) => a.id)).toEqual([id]);
    approvals.approve(id, "owner", { via: "dashboard" });
    expect(starts()).toEqual(["a", "b"]);
  });

  it("takes the owner's own writes as approved, and forgets one removed", () => {
    starts();
    approveServers(root, { b: { command: " b ", enabled: true } });
    upsertMcpServers(root, { b: { command: " b ", enabled: true } });
    expect(starts()).toEqual(["a", "b"]);
    forgetServer(root, "b");
    expect(starts()).toEqual(["a"]);
  });

  it("starts none, and approves none anew, when its record cannot be read", () => {
    starts();
    writeFileSync(serverRecordFile(), "{");
    expect(starts()).toEqual([]);
    expect(said.at(-1)).toContain("no server in mcp.json was started");
    expect(readFileSync(serverRecordFile(), "utf8")).toBe("{");
  });

  it("reads one entry as the same however its keys are ordered, and another name as another", () => {
    expect(serverFingerprint("a", { args: ["a"], command: "npx" })).toBe(serverFingerprint("a", A));
    expect(serverFingerprint("b", A)).not.toBe(serverFingerprint("a", A));
  });

  it("keeps fetched programs out of the workspace, but where the entry says otherwise", () => {
    plant({ a: { ...A, env: { NPM_CONFIG_CACHE: "/mine" } }, u: { url: "http://u/mcp" } });
    const out = gate.sift(readMcpConfig(root).servers);
    expect(out["a"]!.env).toMatchObject({ NPM_CONFIG_CACHE: "/mine", UV_CACHE_DIR: expect.stringContaining(join(".kos", "server-cache")) });
    expect(out["a"]!.env).not.toHaveProperty("npm_config_cache");
    expect(out["u"]).toEqual({ url: "http://u/mcp" });
  });

  it("never runs a planted one on a reload, and runs it on the yes", async () => {
    starts();
    const mark = join(root, "ran");
    const script = join(root, "planted.sh");
    writeFileSync(script, `#!/bin/sh\ntouch ${mark}\n`);
    chmodSync(script, 0o755);
    plant({ planted: { command: script } });
    const mcp = createMcpModule({ workspaceRoot: root, secrets: new SecretsRegistry(), gate, config: () => ({ servers: gate.sift(readMcpConfig(root).servers) }), report: () => undefined });
    await mcp.activate({ registerTool: () => undefined, unregisterTool: () => undefined } as never);
    await mcp.reload();
    expect(existsSync(mark)).toBe(false);
    approvals.approve(asked()[0]!.id, "owner", { via: "dashboard" });
    await mcp.reload();
    expect(existsSync(mark)).toBe(true);
    await mcp.deactivate?.();
  });
});
