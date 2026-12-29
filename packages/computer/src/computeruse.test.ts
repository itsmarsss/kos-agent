import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openDatabase, SecretsRegistry, type ModuleContext, type ModuleServices } from "@kos/harness";
import { drawingOf, lookOf } from "@kos/shared";
import { describe, expect, it } from "vitest";
import { WebSocket } from "ws";

import { createComputerUse, tellWaits } from "./computeruse.js";
import { rawPublicKey, signText } from "./keys.js";
import { deviceProof, PROTOCOL_VERSION, SOCKET_PATH } from "./protocol.js";
import { PREFIX } from "./routes.js";
import { DeviceStore } from "./store.js";

describe("computer use with this computer's secret unreadable", () => {
  it("switches on as ever, says why once, and leaves the file as it was", async () => {
    const dir = mkdtempSync(join(tmpdir(), "computeruse-test-"));
    const localKeyPath = join(dir, "device-local.key");
    writeFileSync(localKeyPath, "not a key");
    const logged: string[] = [];
    const panel = { current: () => undefined, events: () => [] };
    const use = createComputerUse({
      hostKeyPath: join(dir, "device-host.key"),
      localKeyPath,
      caller: () => undefined,
      titleOf: (id) => id,
      halted: () => false,
      face: () => drawingOf(lookOf("kos")),
      theme: () => ({ mode: "system" }),
      panels: { chrome: panel, mac: panel, phone: panel },
      updates: { expected: () => undefined, log: (line) => logged.push(line) },
    });
    const ctx = { registerTool: () => undefined, unregisterTool: () => undefined, services: { db: openDatabase(":memory:"), secrets: new SecretsRegistry() } as unknown as ModuleServices } as unknown as ModuleContext;
    await use.module.activate(ctx);
    expect(await use.routes.handle({ method: "GET", path: PREFIX })).toMatchObject({ status: 200, body: { devices: [] } });
    expect(logged).toEqual([expect.stringMatching(new RegExp(`^devices: KOS can't tell this Mac is its own: remove ${localKeyPath} and KOS makes another \\(`))]);
    expect(readFileSync(localKeyPath, "utf8")).toBe("not a key");
    await use.module.deactivate?.();
    await use.close();
  });
});

describe("a phone that dials while KOS boots", () => {
  it("is let in as KOS is up, and told once all it is due: its update, KOS's face and theme, and its chat", async () => {
    const dir = mkdtempSync(join(tmpdir(), "computeruse-boot-"));
    const probe = createServer();
    await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
    const { port } = probe.address() as AddressInfo;
    await new Promise((r) => probe.close(r));
    let up = false;
    const panel = {
      current: () => {
        if (!up) throw new Error("KOS is still starting; try again in a moment");
        return { id: "phone:owner", title: "Phone" };
      },
      events: () => [],
    };
    const stray: unknown[] = [];
    const caught = (err: unknown): void => void stray.push(err);
    // As the host does: a throw in a socket's handler is logged, and KOS goes on.
    const others = process.listeners("uncaughtException");
    process.removeAllListeners("uncaughtException");
    process.on("uncaughtException", caught);
    const key = generateKeyPairSync("ed25519").privateKey;
    const db = openDatabase(":memory:");
    const device = new DeviceStore(db).add({ name: "iPhone", platform: "ios", publicKey: rawPublicKey(key) }).id;
    const use = createComputerUse({
      hostKeyPath: join(dir, "device-host.key"),
      caller: () => undefined,
      titleOf: (id) => id,
      halted: () => !up,
      face: () => drawingOf(lookOf(up ? "the owner's" : "kos")),
      theme: () => ({ mode: up ? "dark" : "system" }),
      panels: { chrome: panel, mac: panel, phone: panel },
      lan: { port, host: "127.0.0.1", certPath: join(dir, "lan.pem"), forced: true },
      updates: { expected: (kind) => (kind === "phone" ? { id: "ba9876543210", commit: "" } : undefined), log: () => undefined },
    });
    const told: Record<string, unknown>[] = [];
    let line: WebSocket | undefined;
    /** The phone dials until it is let in, as its app does. */
    const dial = (): void => {
      if (line?.readyState === WebSocket.OPEN || line?.readyState === WebSocket.CONNECTING) return;
      const ws = (line = new WebSocket(`wss://127.0.0.1:${port}${SOCKET_PATH}`, { rejectUnauthorized: false }));
      ws.on("error", () => undefined);
      ws.on("message", (data) => {
        const frame = JSON.parse(String(data)) as Record<string, unknown>;
        told.push(frame);
        if (frame.t === "challenge") {
          ws.send(JSON.stringify({ t: "hello", protocol: PROTOCOL_VERSION, device, nonce: "bm9uY2Vub25jZW5vbmNlbm9uY2Vub25jZW5vbmNlISE=", signature: signText(key, deviceProof(frame.nonce as string, device)), app: { version: "0.1.0", platform: "ios", os: "26.1" }, build: { id: "0123456789ab", commit: "" }, consent: "device", permissions: { screen: false, input: false }, displays: [] }));
        }
        if (frame.t === "welcome") ws.send(JSON.stringify({ t: "event", name: "chat.open", data: {} }));
        if (frame.t === "call") ws.send(JSON.stringify({ t: "reply", id: frame.id, ok: true, result: {} }));
      });
    };
    const dialling = setInterval(dial, 20);
    const of = (what: string): Record<string, unknown>[] => told.filter((f) => f.t === what || f.method === what);
    try {
      const ctx = { registerTool: () => undefined, unregisterTool: () => undefined, services: { db, secrets: new SecretsRegistry() } as unknown as ModuleServices } as unknown as ModuleContext;
      await use.module.activate(ctx);
      // The rest of a boot: a quarter of a second of dialling, over ten tries.
      await new Promise((r) => setTimeout(r, 250));
      up = true;
      expect(told).toEqual([]);
      await use.up();
      for (let i = 0; i < 100 && !of("chat.show").length; i++) await new Promise((r) => setTimeout(r, 20));
      await new Promise((r) => setTimeout(r, 100));
      expect(stray).toEqual([]);
      expect(of("update")).toHaveLength(1);
      expect(of("update")[0]).toMatchObject({ state: "behind" });
      expect(of("face").at(-1)).toMatchObject({ face: drawingOf(lookOf("the owner's")) });
      expect(of("theme").at(-1)).toMatchObject({ mode: "dark" });
      expect(of("chat.show")).toHaveLength(1);
    } finally {
      clearInterval(dialling);
      line?.terminate();
      await use.module.deactivate?.();
      await use.close();
      process.removeListener("uncaughtException", caught);
      for (const l of others) process.on("uncaughtException", l);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("computer use's own keys", () => {
  it("are handed to be scrubbed once loaded, as the files and the key itself hold them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "computeruse-keys-"));
    const watched = new Map<string, string>();
    const panel = { current: () => undefined, events: () => [] };
    const use = createComputerUse({
      hostKeyPath: join(dir, "device-host.key"),
      localKeyPath: join(dir, "device-local.key"),
      watchKey: (name, value) => void watched.set(name, value),
      caller: () => undefined,
      titleOf: (id) => id,
      halted: () => false,
      face: () => drawingOf(lookOf("kos")),
      theme: () => ({ mode: "system" }),
      panels: { chrome: panel, mac: panel, phone: panel },
    });
    const ctx = { registerTool: () => undefined, unregisterTool: () => undefined, services: { db: openDatabase(":memory:"), secrets: new SecretsRegistry() } as unknown as ModuleServices } as unknown as ModuleContext;
    await use.module.activate(ctx);
    expect(readFileSync(join(dir, "device-local.key"), "utf8").trim()).toBe(watched.get("device_local_key"));
    // The PEM's body is the PKCS#8 key in base64, one line for an Ed25519 key.
    expect(readFileSync(join(dir, "device-host.key"), "utf8")).toContain(watched.get("device_host_key"));
    await use.module.deactivate?.();
    await use.close();
  });
});

describe("a chat's session told of its waits", () => {
  it("waits from an approval asked in its chat until the last one there is decided", () => {
    const handlers = new Map<string, Set<(e: unknown) => void>>();
    const on = (kind: string, handler: (e: unknown) => void): (() => void) => {
      handlers.set(kind, (handlers.get(kind) ?? new Set()).add(handler));
      return () => void handlers.get(kind)?.delete(handler);
    };
    const events = { on, emit: (e: { kind: string; [field: string]: unknown }) => handlers.get(e.kind)?.forEach((h) => h(e)) };
    const told: [string, Record<string, unknown>][] = [];
    const { off, waiting } = tellWaits(events as unknown as NonNullable<ModuleContext["events"]>, { tellStatus: (chat, status) => void told.push([chat, status]) });
    events.emit({ kind: "approval:requested", id: 1, tool: "computer.act", conversationId: "c1" });
    events.emit({ kind: "approval:requested", id: 2, tool: "files.write", conversationId: "c1" });
    // An approval no chat asked for is no session's.
    events.emit({ kind: "approval:requested", id: 3, tool: "files.write", conversationId: null });
    expect(waiting("c1")).toBe(true);
    events.emit({ kind: "approval:decided", id: 1, approved: true, decidedBy: "owner" });
    // Lapsed unanswered: settled all the same.
    events.emit({ kind: "approval:decided", id: 2, approved: false, status: "expired", decidedBy: null });
    expect(waiting("c1")).toBe(false);
    events.emit({ kind: "approval:decided", id: 3, approved: true, decidedBy: "owner" });
    off();
    events.emit({ kind: "approval:requested", id: 4, tool: "computer.act", conversationId: "c1" });
    expect(told).toEqual([
      ["c1", { waiting: true }],
      ["c1", { waiting: true }],
      ["c1", { waiting: true }],
      ["c1", { waiting: false }],
    ]);
  });
});
