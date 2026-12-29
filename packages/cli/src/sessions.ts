import { terminalLine, timeWords } from "@kos/shared";

/**
 * `kos sessions ...`: the browsers the owner asked KOS to remember, through
 * the running host, which keeps them (Settings, Network lists the same).
 */

export const SESSIONS_USAGE = "usage: kos sessions [list] | revoke <id> | revoke-all";

const ROUTE = "/api/browser-sessions";

/** What the command needs of the host: the KosClient's two calls. */
export interface SessionsHost {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
}

interface Listed {
  on: boolean;
  sessions: Array<{ id: string; label: string; createdAt: number; lastUsedAt: number; expiresAt: number }>;
}

export async function runSessions(host: SessionsHost, rest: string[], say: (line: string) => void, now = Date.now()): Promise<void> {
  const [sub = "list", id] = rest;
  if (sub === "list") {
    const listed = await host.get<Listed>(ROUTE);
    if (!listed.on) return say("no dashboard token is set, so KOS remembers no browsers");
    if (listed.sessions.length === 0) return say("no remembered browsers");
    for (const s of listed.sessions) say(terminalLine(`${s.id}  ${s.label}, signed in ${timeWords(s.createdAt, now)}, last used ${timeWords(s.lastUsedAt, now)}, expires ${timeWords(s.expiresAt, now)}`));
    return;
  }
  if (sub === "revoke" && id) {
    await host.post(`${ROUTE}/revoke`, { id });
    return say(`revoked ${id}`);
  }
  if (sub === "revoke-all" && !id) {
    const { revoked } = await host.post<{ revoked: number }>(`${ROUTE}/revoke-all`);
    return say(`revoked ${revoked} remembered browser${revoked === 1 ? "" : "s"}`);
  }
  throw new Error(SESSIONS_USAGE);
}
