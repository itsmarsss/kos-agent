import { mkdtempSync, rmSync, statSync } from "node:fs";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { answerProof, hostKeyPath, saveHostKey } from "./hostproof.js";
import { portClaim } from "./lifecycle.js";
import { portTakenMessage } from "./porttaken.js";
import { readHealth, verifyHost, type DaemonState } from "./state.js";

/** The dashboard token goes to a host that proved itself this owner's KOS, and to nothing else that answers its port. */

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
  const kos = answering((url) => answerProof(KEY, port, url));
  port = await listen(kos.server);
  saveHostKey(port, KEY);
  expect(statSync(hostKeyPath(port)).mode & 0o777).toBe(0o600);
  expect(await verifyHost(state(port), TOKEN)).toEqual({ ok: true, baseUrl: `http://${HOST}:${port}` });
  expect(kos.sent).toEqual([`Bearer ${TOKEN}`]);
});

it("sends nothing to what cannot, whatever it says of itself", async () => {
  for (const proof of [() => undefined, () => "made-up", (url: string) => answerProof("another key", 1, url)]) {
    const other = answering(proof);
    const port = await listen(other.server);
    saveHostKey(port, KEY);
    expect(await verifyHost(state(port), TOKEN)).toMatchObject({ ok: false, why: expect.stringMatching(/could not prove itself/) });
    expect(await readHealth(`http://${HOST}:${port}`, TOKEN)).toBeUndefined();
    expect(await portTakenMessage(HOST, port, TOKEN)).toMatch(/a process that is not KOS/);
    expect(other.sent).toEqual([]);
  }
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
  expect(await ask(`/api/proof?nonce=${nonce}`)).toEqual({ status: 200, body: { proof: answerProof(KEY, 4317, `/api/proof?nonce=${nonce}`) } });
  expect((await ask("/api/proof?nonce=short")).status).toBe(503);
  expect((await ask("/api/health")).status).toBe(503);
});
