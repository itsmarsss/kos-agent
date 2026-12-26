import type * as Crypto from "node:crypto";

/**
 * For a suite that opens passphrase vaults over and over: scrypt answered
 * from the same words at a small cost, and only where it is asked for at the
 * vault format's own cost, written out here, so a vault that asks for less
 * fails every test. The small cost is the test's alone: vault.ts has no way
 * to be given it. `real` turns the real one on, for the tests that hold it to
 * known answers and open a vault at its full cost. Test-only: nothing KOS
 * runs imports it.
 *
 *   vi.mock("node:crypto", async (real) => (await import("./scrypttest.js")).cheapScrypt(real));
 */
export const kdf = { real: false };

const FORMAT = { N: 131_072, r: 8, p: 1, bytes: 32 } as const;
const CHEAP_N = 1_024;

export async function cheapScrypt(importReal: () => Promise<unknown>): Promise<typeof Crypto> {
  const crypto = (await importReal()) as typeof Crypto;
  const scrypt = (password: Crypto.BinaryLike, salt: Crypto.BinaryLike, bytes: number, cost: Crypto.ScryptOptions, done: (err: Error | null, key: Buffer) => void): void => {
    if (kdf.real) return crypto.scrypt(password, salt, bytes, cost, done);
    if (bytes !== FORMAT.bytes || cost.N !== FORMAT.N || cost.r !== FORMAT.r || cost.p !== FORMAT.p) throw new Error(`scrypt was asked for at ${JSON.stringify(cost)}, not the vault format's cost`);
    crypto.scrypt(password, salt, bytes, { ...cost, N: CHEAP_N }, done);
  };
  return { ...crypto, scrypt: scrypt as typeof Crypto.scrypt };
}
