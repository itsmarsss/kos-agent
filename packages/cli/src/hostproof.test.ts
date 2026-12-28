import { mkdtempSync, rmSync, statSync } from "node:fs";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { CallerClient } from "@kos/client";
import { answerProof, hostKeyPath, saveHostKey } from "@kos/harness";

import { portClaim } from "./lifecycle.js";
import { proveLocal } from "./memorymcp.js";
import { portTakenMessage } from "./porttaken.js";
import { readHealth, verifyHost, type DaemonState } from "./state.js";

/** The dashboard token goes to a host that proved itself this owner's KOS, and to nothing else that answers its port. */

/** What each name resolves to, for the names a test makes up. */
const names = vi.hoisted(() => new Map<string, string>());
vi.mock("node:dns/promises", async (original) => {
  const real = await original<typeof import("node:dns/promises")>();
  return { ...real, lookup: async (name: string) => (names.has(name) ? [{ address: names.get(name)!, family: 4 }] : real.lookup(name, { all: true })) };
});

const TOKEN = "made-up-token";
const KEY = "k".repeat(43);
const HOST = "127.0.0.1";
const servers: Server[] = [];
let home: string;
let before: string | undefined;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "kos-proof-"));
  before = process.env.HOME;
  process.env.HOME = home;
});
afterEach(async () => {
  if (before === undefined) delete process.env.HOME;
  else process.env.HOME = before;
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
  rmSync(home, { recursive: true, force: true });
});

async function listen(server: Server): Promise<number> {
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, HOST, r));
  return (server.address() as AddressInfo).port;
}
const state = (port: number): DaemonState => ({ pid: 42, host: HOST, port, workspace: "/w", startedAt: "now", discord: false });

/** What answers health as KOS does, and every credential it was sent. */
function answering(proof: (url: string) => string | undefined): { server: Server; sent: string[] } {
  const sent: string[] = [];
  const answer: RequestListener = (req, res) => {
    if (req.headers.authorization) sent.push(req.headers.authorization);
    const said = proof(req.url ?? "/");
    res.end(JSON.stringify(said ? { proof: said } : { ok: true, pid: 42, workspace: "/w" }));
  };
  return { server: createServer(answer), sent };
}

it("sends the token to the host that proves itself", async () => {
  let port = 0;
  const kos = answering((url) => answerProof(KEY, HOST, port, url));
  port = await listen(kos.server);
  saveHostKey(port, KEY);
  expect(statSync(hostKeyPath(port)).mode & 0o777).toBe(0o600);
  expect(await verifyHost(state(port), TOKEN)).toEqual({ ok: true, baseUrl: `http://${HOST}:${port}` });
  expect(kos.sent).toEqual([`Bearer ${TOKEN}`]);
});

it("sends nothing to what cannot, whatever it says of itself", async () => {
  for (const proof of [() => undefined, () => "made-up", (url: string) => answerProof("another key", HOST, 1, url)]) {
    const other = answering(proof);
    const port = await listen(other.server);
    saveHostKey(port, KEY);
    expect(await verifyHost(state(port), TOKEN)).toMatchObject({ ok: false, why: expect.stringMatching(/could not prove itself/) });
    expect(await readHealth(`http://${HOST}:${port}`, TOKEN)).toBeUndefined();
    expect(await portTakenMessage(HOST, port, TOKEN)).toMatch(/a process that is not KOS/);
    expect(other.sent).toEqual([]);
  }
});

it("is not taken in by a program that has KOS prove itself at another address", async () => {
  // KOS on one address of the machine, and on another, at the same port, a program that passes each question on to it.
  const passed: string[] = [];
  const port = await listen(createServer((req, res) => {
    if (req.headers.authorization) passed.push(req.headers.authorization);
    void fetch(`http://[::1]:${port}${req.url}`).then(async (said) => res.end(await said.text()));
  }));
  const claim = portClaim({ token: TOKEN, proof: { key: KEY, port } });
  servers.push(claim.server);
  await new Promise<void>((r) => claim.server.listen(port, "::1", r));
  saveHostKey(port, KEY);
  expect(await verifyHost(state(port), TOKEN)).toMatchObject({ ok: false, why: expect.stringMatching(/could not prove itself/) });
  await expect(proveLocal(`http://${HOST}:${port}`)).rejects.toThrow(/could not prove itself/);
  expect(passed).toEqual([]);
  // Asked where it is, KOS proves itself, and is written to there whatever the name it was asked by.
  expect(await proveLocal(`http://[::1]:${port}`)).toBe(`http://[::1]:${port}`);
});

it("sends a caller's token and words to a host that proves itself, and asks again each time", async () => {
  let port = 0;
  let key = KEY;
  const kos = answering((url) => answerProof(key, HOST, port, url));
  port = await listen(kos.server);
  saveHostKey(port, KEY);
  const baseUrl = `http://${HOST}:${port}`;
  const caller = new CallerClient({ baseUrl, token: "kosc_made_up", prove: () => proveLocal(baseUrl) });
  await caller.recall();
  expect(kos.sent).toEqual(["Bearer kosc_made_up"]);
  // Something else has the port now.
  key = "another";
  await expect(caller.remember("made_up", "a value")).rejects.toThrow(`could not prove itself this account's KOS by the key in ${hostKeyPath(port)}`);
  expect(kos.sent).toHaveLength(1);
});

it("asks the proof of a name that is this machine too", async () => {
  saveHostKey(4317, KEY);
  names.set("mac.example", HOST);
  // Taken for another machine's, it would be handed back unasked.
  await expect(proveLocal("http://mac.example:4317")).rejects.toThrow();
  names.set("mac.example", "192.0.2.1");
  expect(await proveLocal("http://mac.example:4317")).toBe("http://mac.example:4317");
});

it("asks no proof of a KOS on another machine", async () => {
  saveHostKey(443, KEY);
  expect(await proveLocal("https://kos.example")).toBe("https://kos.example");
});

it("follows no redirect to somewhere else", async () => {
  const elsewhere = answering(() => undefined);
  const there = await listen(elsewhere.server);
  const port = await listen(createServer((_req, res) => res.writeHead(307, { location: `http://${HOST}:${there}/api/health` }).end()));
  expect((await verifyHost(state(port), TOKEN)).ok).toBe(false);
  expect(elsewhere.sent).toEqual([]);
});

it("still knows a KOS from before the keys, where none was ever made for the port", async () => {
  const old = answering(() => undefined);
  const port = await listen(old.server);
  expect((await verifyHost(state(port), TOKEN)).ok).toBe(true);
});

it("proves itself from the moment it holds the port, before KOS is up, and answers nothing else early", async () => {
  const claim = portClaim({ token: TOKEN, proof: { key: KEY, port: 4317 } });
  const port = await listen(claim.server);
  const nonce = "n".repeat(43);
  const ask = async (path: string): Promise<{ status: number; body: unknown }> => {
    const res = await fetch(`http://${HOST}:${port}${path}`);
    return { status: res.status, body: await res.json() };
  };
  expect(await ask(`/api/proof?nonce=${nonce}`)).toEqual({ status: 200, body: { proof: answerProof(KEY, HOST, 4317, `/api/proof?nonce=${nonce}`) } });
  expect((await ask("/api/proof?nonce=short")).status).toBe(503);
  expect((await ask("/api/health")).status).toBe(503);
});
