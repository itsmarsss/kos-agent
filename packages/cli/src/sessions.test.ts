import { describe, expect, it } from "vitest";

import { runSessions, SESSIONS_USAGE, type SessionsHost } from "./sessions.js";

const NOW = Date.UTC(2026, 0, 10);
const HOUR = 60 * 60 * 1000;

function host(on = true): SessionsHost & { posted: Array<[string, unknown]> } {
  const posted: Array<[string, unknown]> = [];
  return {
    posted,
    get: <T>() => Promise.resolve({ on, sessions: on ? [{ id: "a1b2c3d4e5f6", label: "Chrome on macOS", createdAt: NOW - 48 * HOUR, lastUsedAt: NOW - 2 * HOUR, expiresAt: NOW + 90 * 24 * HOUR }] : [] } as T),
    post: <T>(path: string, body?: unknown) => {
      posted.push([path, body]);
      return Promise.resolve({ revoked: 3 } as T);
    },
  };
}

describe("kos sessions", () => {
  it("lists the remembered browsers", async () => {
    const said: string[] = [];
    await runSessions(host(), [], (l) => said.push(l), NOW);
    expect(said).toEqual(["a1b2c3d4e5f6  Chrome on macOS, signed in 2d ago, last used 2h ago, expires in 90d"]);
    const off: string[] = [];
    await runSessions(host(false), ["list"], (l) => off.push(l), NOW);
    expect(off[0]).toMatch(/no dashboard token/);
  });

  it("revokes one, or all", async () => {
    const h = host();
    const said: string[] = [];
    await runSessions(h, ["revoke", "a1b2c3d4e5f6"], (l) => said.push(l));
    await runSessions(h, ["revoke-all"], (l) => said.push(l));
    expect(h.posted).toEqual([["/api/browser-sessions/revoke", { id: "a1b2c3d4e5f6" }], ["/api/browser-sessions/revoke-all", undefined]]);
    expect(said).toEqual(["revoked a1b2c3d4e5f6", "revoked 3 remembered browsers"]);
    await expect(runSessions(h, ["revoke"], () => undefined)).rejects.toThrow(SESSIONS_USAGE);
  });
});
