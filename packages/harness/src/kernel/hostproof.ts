import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { get } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";

import { readWriteKey, saveWriteKey } from "./writekey.js";

/**
 * How a host shows a program of this owner's (the kos CLI, its memory
 * server, a VM's updater) that it is their KOS, before it is sent anything.
 *
 * The dashboard token opens KOS, and a port says nothing of who holds it:
 * with KOS down, any program or any other account on the machine can listen
 * there. So each host makes a key as it takes its port and keeps it under
 * ~/.kos, the owner's alone and shut to every program KOS holds. Who asks
 * does so with a nonce, and sends a token only to what answers it under that
 * key. The key is random, so the answer, which anyone may ask for, tells
 * nothing.
 *
 * The answer is for the address the question came in on, and is good only
 * for that one: a KOS on every address of the machine can have another
 * program on one of them, which could pass the question on to KOS at another.
 */

export const PROOF_PATH = "/api/proof";
const NONCE = /^[A-Za-z0-9_-]{43}$/;

export function hostKeyPath(port: number, home = homedir()): string {
  return join(home, ".kos", "run", `proof-${port}.key`);
}

/** This boot's key, kept for its port. Only for the host that holds the port. */
export function saveHostKey(port: number, key: string, home = homedir()): void {
  saveWriteKey(hostKeyPath(port, home), key);
}

/** An IPv4 address a socket on every address calls by its IPv6 form, as itself. */
const plain = (address: string): string => address.toLowerCase().replace(/^::ffff:(?=[\d.]+$)/, "");

const proofOf = (key: string, address: string, port: number, nonce: string): string =>
  createHmac("sha256", key).update(`kos-host/2|${plain(address)}|${port}|${nonce}`, "utf8").digest("base64url");

/** The host's answer to a nonce asked at `url` on a connection to its own `address`, or undefined when that is no such question. */
export function answerProof(key: string, address: string, port: number, url: string): string | undefined {
  // Every request is looked at here first, so its address is not parsed as a URL, which one like // is not.
  const [path, ...query] = url.split("?");
  if (path !== PROOF_PATH) return undefined;
  const nonce = new URLSearchParams(query.join("?")).get("nonce") ?? "";
  return NONCE.test(nonce) ? proofOf(key, address, port, nonce) : undefined;
}

const portOf = (baseUrl: string): number => Number(new URL(baseUrl).port) || 80;

/** The most of an answer that is read. */
const ANSWER_MAX = 1024;

/** What answers a question asked at `url`, and the address it was reached at. */
function ask(url: string, timeoutMs: number): Promise<{ address: string; said: string }> {
  return new Promise((resolve, reject) => {
    const req = get(url, { agent: false, signal: AbortSignal.timeout(timeoutMs) }, (res) => {
      const address = res.socket.remoteAddress ?? "";
      let said = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => {
        said += chunk;
        if (said.length > ANSWER_MAX) req.destroy(new Error("an answer too long for a proof"));
      });
      res.on("end", () => resolve({ address, said }));
      res.on("error", reject);
    });
    req.on("error", reject);
  });
}

/**
 * Where this owner's KOS is, when it is what listens at `baseUrl`: the same
 * place, by the very address that proved it, so what is sent next goes
 * there however a name resolves. Undefined when it is not. A KOS from before
 * these keys kept none and cannot show it: where there is none, it is taken
 * at its word as it was then, until the first start that makes one.
 *
 * scripts/vm/update.sh runs this from the image, by its path.
 */
export async function provenAt(baseUrl: string, timeoutMs: number, home = homedir()): Promise<string | undefined> {
  const port = portOf(baseUrl);
  const key = readWriteKey(hostKeyPath(port, home));
  if (!key) return baseUrl;
  const nonce = randomBytes(32).toString("base64url");
  const { address, said } = await ask(`${baseUrl}${PROOF_PATH}?nonce=${nonce}`, timeoutMs);
  const wanted = Buffer.from(proofOf(key, address, port, nonce));
  const given = Buffer.from(proofIn(said));
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return undefined;
  return `http://${address.includes(":") ? `[${address}]` : address}:${port}`;
}

/** Why what is at `baseUrl` was sent nothing, with the key it was asked for: a stale one is the owner's to look at. */
export function unprovenAt(baseUrl: string, home = homedir()): string {
  return `it could not prove itself this account's KOS by the key in ${hostKeyPath(portOf(baseUrl), home)}, so it was sent nothing`;
}

function proofIn(said: string): string {
  try {
    return String((JSON.parse(said) as { proof?: unknown } | null)?.proof);
  } catch {
    return "";
  }
}
