import { createDecipheriv, createECDH, createHmac, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";

import { encrypt, PLAINTEXT_MAX } from "./ece.js";

const b64 = (s: string): Buffer => Buffer.from(s, "base64url");

describe("web push encryption", () => {
  it("matches RFC 8291's worked example byte for byte", () => {
    const body = encrypt(b64("V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24"), {
      uaPublic: b64("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"),
      authSecret: b64("BTBZMqHH6r4Tts7J_aSIgg"),
      asPrivate: b64("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"),
      salt: b64("DGv6ra1nlYgDCS1FRnbzlw"),
    });
    const header = "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
    const ciphertext = "8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ";
    expect(body.equals(Buffer.concat([b64(header), b64(ciphertext)]))).toBe(true);
  });

  it("is read back by the browser's private key alone, a fresh key and salt each time", () => {
    const ua = createECDH("prime256v1");
    ua.generateKeys();
    const auth = randomBytes(16);
    const message = Buffer.from(JSON.stringify({ title: "KOS", body: "Done" }));
    const one = encrypt(message, { uaPublic: ua.getPublicKey(), authSecret: auth });
    const two = encrypt(message, { uaPublic: ua.getPublicKey(), authSecret: auth });
    expect(one.equals(two)).toBe(false);
    expect(decrypt(one, ua.getPrivateKey(), ua.getPublicKey(), auth).equals(message)).toBe(true);
  });

  it("refuses a message past one record and keys that are not a browser's", () => {
    const ua = createECDH("prime256v1");
    ua.generateKeys();
    expect(() => encrypt(Buffer.alloc(PLAINTEXT_MAX + 1), { uaPublic: ua.getPublicKey(), authSecret: randomBytes(16) })).toThrow(/at most/);
    expect(() => encrypt(Buffer.from("x"), { uaPublic: Buffer.alloc(65), authSecret: randomBytes(16) })).toThrow(/P-256/);
    expect(() => encrypt(Buffer.from("x"), { uaPublic: ua.getPublicKey(), authSecret: randomBytes(8) })).toThrow(/16 bytes/);
  });
});

/** The browser's side of RFC 8291, written apart from encrypt so a shared mistake does not pass. */
function decrypt(body: Buffer, uaPrivate: Buffer, uaPublic: Buffer, auth: Buffer): Buffer {
  const salt = body.subarray(0, 16);
  const idlen = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idlen);
  const sealed = body.subarray(21 + idlen);
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(uaPrivate);
  const shared = ecdh.computeSecret(asPublic);
  const h = (k: Buffer, d: Buffer): Buffer => createHmac("sha256", k).update(d).digest();
  const ikm = h(h(auth, shared), Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic, Buffer.from([1])]));
  const prk = h(salt, ikm);
  const cek = h(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = h(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
  const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(sealed.subarray(sealed.length - 16));
  const padded = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]);
  expect(padded[padded.length - 1]).toBe(2);
  return padded.subarray(0, padded.length - 1);
}
