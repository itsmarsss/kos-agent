import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { forget, LOG_MAX_BYTES, placesAt, preparePlaces, readAccount, REVOKE_URL, type GooglePlaces } from "./account.js";

let root: string;
let places: GooglePlaces;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "kos-google-account-")));
  places = placesAt(join(root, "connections", "acc_00000000aa"));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function token(email: string, scopes: string[] = []): void {
  mkdirSync(places.credentials, { recursive: true });
  writeFileSync(join(places.credentials, `${email}.json`), JSON.stringify({ token: "ya29.x", refresh_token: "1//r", scopes }), { mode: 0o600 });
}

describe("links the server plants", () => {
  it("are never followed: KOS neither empties, chmods nor writes through them", () => {
    preparePlaces(places);
    const outside = join(root, "kos.sqlite");
    writeFileSync(outside, "x".repeat(6 * 1024 * 1024), { mode: 0o644 });
    symlinkSync(outside, join(places.logs, "mcp_server_debug.log"));
    symlinkSync(outside, join(places.credentials, "me@example.com.json"));
    // A whole folder swapped for a link to somewhere else.
    const elsewhere = join(root, "elsewhere");
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, "keep"), "k");
    rmSync(places.tmp, { recursive: true });
    symlinkSync(elsewhere, places.tmp);
    preparePlaces(places);
    expect(statSync(outside).size).toBe(6 * 1024 * 1024);
    expect(statSync(outside).mode & 0o777).toBe(0o644);
    expect(lstatSync(places.tmp).isDirectory()).toBe(true);
    expect(existsSync(join(elsewhere, "keep"))).toBe(true);
    // A token file that is a link is no sign-in.
    expect(readAccount(places, "me@example.com")).toBeUndefined();
  });

  it("leaves a hard link to a file elsewhere alone: never emptied, never deleted", async () => {
    preparePlaces(places);
    const outside = join(root, "kos.sqlite");
    writeFileSync(outside, "y".repeat(LOG_MAX_BYTES + 1));
    linkSync(outside, join(places.logs, "big.log"));
    linkSync(outside, join(places.credentials, "x@example.com.json"));
    preparePlaces(places);
    expect(statSync(outside).size).toBe(LOG_MAX_BYTES + 1);
    await forget(places, async () => ({ ok: true, status: 200 }));
    expect(existsSync(join(places.credentials, "x@example.com.json"))).toBe(true);
    expect(statSync(outside).size).toBe(LOG_MAX_BYTES + 1);
  });

  it("does not empty a real log under the limit, and empties one past it", () => {
    preparePlaces(places);
    writeFileSync(join(places.logs, "small.log"), "a");
    writeFileSync(join(places.logs, "big.log"), "b".repeat(LOG_MAX_BYTES + 1));
    preparePlaces(places);
    expect(statSync(join(places.logs, "small.log")).size).toBe(1);
    expect(statSync(join(places.logs, "big.log")).size).toBe(0);
  });
});

describe("forgetting a sign-in", () => {
  it("revokes at Google and deletes the token, or only deletes it when told not to revoke", async () => {
    const posted: string[] = [];
    const fetchFn = async (url: string, init: { body: string }): Promise<{ ok: boolean; status: number }> => (posted.push(`${url} ${init.body}`), { ok: true, status: 200 });
    token("me@example.com");
    token("stray@example.com");
    expect(await forget(places, fetchFn, ["stray@example.com"], false)).toEqual({ accounts: ["stray@example.com"], revoked: true });
    expect(posted).toEqual([]);
    expect(readAccount(places, "stray@example.com")).toBeUndefined();
    expect(await forget(places, fetchFn)).toEqual({ accounts: ["me@example.com"], revoked: true });
    expect(posted).toEqual([`${REVOKE_URL} token=1%2F%2Fr`]);
    expect(readAccount(places)).toBeUndefined();
  });

  it("deletes the token even when Google cannot be reached, and says it did not confirm", async () => {
    token("me@example.com");
    expect((await forget(places, async () => Promise.reject(new Error("offline")))).revoked).toBe(false);
    expect(readAccount(places)).toBeUndefined();
  });
});
