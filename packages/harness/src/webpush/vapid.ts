import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * KOS's VAPID key (RFC 8292): the P-256 key every push KOS sends is signed
 * with, and that each browser's subscription is bound to, so a push
 * service takes a message for that browser from KOS alone.
 *
 * Kept as the device keys are (docs/secrets.md): from the environment when
 * the host is given one (a container, whose home does not survive a
 * rebuild), otherwise a file made on first use that only the owner reads,
 * outside the workspace and denied to every jailed program. Not in the
 * vault, so asks still reach the phone while the vault is locked. Losing it
 * means each browser turns its notifications on again.
 */
export interface VapidKey {
  privateKey: KeyObject;
  /** The public key as a browser's pushManager.subscribe takes it: the uncompressed point, base64url. */
  publicKey: string;
}

function publicOf(privateKey: KeyObject): string {
  const jwk = createPublicKey(privateKey).export({ format: "jwk" });
  if (jwk.crv !== "P-256" || typeof jwk.x !== "string" || typeof jwk.y !== "string") throw new Error("the web push key is not a P-256 key");
  return Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]).toString("base64url");
}

/** The key from `env` (PKCS#8 DER, base64) when given, else the file at `path`, made there on first use at 0600. */
export function loadVapidKey(options: { env?: string; path: string }): VapidKey {
  if (options.env?.trim()) {
    const privateKey = createPrivateKey({ key: Buffer.from(options.env.trim(), "base64"), format: "der", type: "pkcs8" });
    return { privateKey, publicKey: publicOf(privateKey) };
  }
  if (existsSync(options.path)) {
    chmodSync(options.path, 0o600);
    const privateKey = createPrivateKey(readFileSync(options.path, "utf8"));
    return { privateKey, publicKey: publicOf(privateKey) };
  }
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  mkdirSync(dirname(options.path), { recursive: true, mode: 0o700 });
  try {
    // Made only where none is: a second KOS starting at the same moment keeps the first one's.
    writeFileSync(options.path, privateKey.export({ format: "pem", type: "pkcs8" }), { mode: 0o600, flag: "wx" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") return loadVapidKey(options);
    throw err;
  }
  return { privateKey, publicKey: publicOf(privateKey) };
}

/** How long a signed claim lasts: RFC 8292 allows a day; a short one limits a leaked header's use. */
const CLAIM_SECONDS = 12 * 60 * 60;

/**
 * The Authorization header for one push service: an ES256 JWT for its
 * origin, with a contact (`sub`, a mailto: or https: URL), and KOS's key.
 */
export function vapidAuthorization(key: VapidKey, endpoint: string, subject: string, now = Date.now()): string {
  const enc = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${enc({ typ: "JWT", alg: "ES256" })}.${enc({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + CLAIM_SECONDS, sub: subject })}`;
  const signature = sign("sha256", Buffer.from(unsigned), { key: key.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return `vapid t=${unsigned}.${signature}, k=${key.publicKey}`;
}
