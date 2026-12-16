import { createCipheriv, createECDH, createHmac, randomBytes } from "node:crypto";

/**
 * A push message's body, encrypted for one browser as RFC 8291 says
 * (Message Encryption for Web Push, aes128gcm of RFC 8188): only the
 * browser that subscribed can read it, never the push service carrying it.
 * Node's own ECDH, HMAC and AES-GCM; nothing else.
 */

/** The record size KOS declares: one record holds any message KOS sends. */
const RECORD_SIZE = 4096;
/** The most a message may be: one record less the delimiter and the tag. */
export const PLAINTEXT_MAX = RECORD_SIZE - 17;

const hmac = (key: Buffer, data: Buffer): Buffer => createHmac("sha256", key).update(data).digest();

/** What one encryption takes beyond the message: the browser's keys, and in a test the server's key and salt to hold it still. */
export interface EceInput {
  /** The browser's P-256 public key, uncompressed (65 bytes): the subscription's `p256dh`. */
  uaPublic: Buffer;
  /** The browser's 16-byte secret: the subscription's `auth`. */
  authSecret: Buffer;
  /** The server's one-time private key; a fresh one each message unless a test gives it. */
  asPrivate?: Buffer;
  salt?: Buffer;
}

/** The message as the push service is sent it: the aes128gcm header (salt, record size, the server's key), then the one record. */
export function encrypt(plaintext: Buffer, input: EceInput): Buffer {
  if (plaintext.length > PLAINTEXT_MAX) throw new Error(`a push message is at most ${PLAINTEXT_MAX} bytes`);
  if (input.uaPublic.length !== 65 || input.uaPublic[0] !== 0x04) throw new Error("the browser's key is not an uncompressed P-256 point");
  if (input.authSecret.length !== 16) throw new Error("the browser's auth secret is not 16 bytes");
  const ecdh = createECDH("prime256v1");
  if (input.asPrivate) ecdh.setPrivateKey(input.asPrivate);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(input.uaPublic);
  const salt = input.salt ?? randomBytes(16);

  // RFC 8291 section 3.4: the auth secret and both keys into the input keying material.
  const prkKey = hmac(input.authSecret, shared);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0", "ascii"), input.uaPublic, asPublic, Buffer.from([1])]);
  const ikm = hmac(prkKey, keyInfo);
  // RFC 8188 section 2.2 and 2.3: the content key and the nonce, under the salt.
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01", "ascii")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01", "ascii")).subarray(0, 12);

  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  // The last (and only) record ends with the delimiter 0x02 and no padding.
  const sealed = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);

  const header = Buffer.alloc(16 + 4 + 1);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, sealed]);
}
