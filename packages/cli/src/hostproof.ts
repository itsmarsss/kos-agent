import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";

import { readWriteKey, saveWriteKey } from "@kos/harness";

/**
 * How a host shows this owner's terminal that it is their KOS, before the
 * terminal sends it anything.
 *
 * The dashboard token opens KOS, and a port says nothing of who holds it:
 * with KOS down, any program or any other account on the machine can listen
 * there. So each host makes a key as it takes its port and keeps it under
 * ~/.kos, the owner's alone and shut to every program KOS holds. The CLI
 * asks with a nonce, and sends the token only to what answers it under that
 * key. The key is random, so the answer, which anyone may ask for, tells
 * nothing.
 */

export const PROOF_PATH = "/api/proof";
const NONCE = /^[A-Za-z0-9_-]{43}$/;

export function hostKeyPath(port: number, home = homedir()): string {
  return join(home, ".kos", "run", `host-${port}.key`);
}

/** This boot's key, kept for its port. Only for the host that holds the port. */
export function saveHostKey(port: number, key: string, home = homedir()): void {
  saveWriteKey(hostKeyPath(port, home), key);
}

const proofOf = (key: string, port: number, nonce: string): string => createHmac("sha256", key).update(`kos-host/1|${port}|${nonce}`, "utf8").digest("base64url");

/** The host's answer to a nonce asked at `url`, or undefined when that is no such question. */
export function answerProof(key: string, port: number, url: string): string | undefined {
  const asked = new URL(url, "http://kos.invalid");
  const nonce = asked.searchParams.get("nonce") ?? "";
  return asked.pathname === PROOF_PATH && NONCE.test(nonce) ? proofOf(key, port, nonce) : undefined;
}

/**
 * Whether what listens at `baseUrl` is this owner's KOS. One from before
 * these keys kept none and cannot show it: where there is none, it is taken
 * at its word as it was then, until the first start that makes one.
 */
export async function provesItself(baseUrl: string, timeoutMs: number, home = homedir()): Promise<boolean> {
  const port = Number(new URL(baseUrl).port) || 80;
  const key = readWriteKey(hostKeyPath(port, home));
  if (!key) return true;
  const nonce = randomBytes(32).toString("base64url");
  const res = await fetch(`${baseUrl}${PROOF_PATH}?nonce=${nonce}`, { redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
  const said = Buffer.from(String(((await res.json()) as { proof?: unknown }).proof));
  const wanted = Buffer.from(proofOf(key, port, nonce));
  return said.length === wanted.length && timingSafeEqual(said, wanted);
}
