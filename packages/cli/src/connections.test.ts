import { describe, expect, it } from "vitest";

import type { AccountView, ConnectionsView } from "@kos/harness";

import { deviceLoginUrl } from "@kos/shared";
import { CONNECTIONS_USAGE, describe as describeView, runConnections, type ConnectionsHost } from "./connections.js";

const ACCOUNT: AccountView = {
  id: "acc_00000000aa",
  provider: "microsoft",
  kind: "work",
  address: "me@school.edu",
  label: "School",
  color: "green",
  capabilities: { mail: true, calendar: true, files: false },
  primary: true,
  status: "connected",
  scopes: ["Mail.Read"],
  server: { connected: true },
  jail: "kos",
  createdAt: "2026-12-08T00:00:00.000Z",
  connectedAt: "2026-12-08T00:00:00.000Z",
};

const VIEW: ConnectionsView = {
  accounts: [ACCOUNT],
  primary: ACCOUNT.id,
  clients: { google: { problem: "not added yet" }, microsoft: { id: "11111111-2222-3333-4444-555555555555" } },
  redirectUris: { google: "http://localhost:4327/oauth2callback", microsoft: "https://login.microsoftonline.com/common/oauth2/nativeclient" },
};

/** A host that records each call and answers from a script. */
function host(answers: Record<string, unknown[]>): ConnectionsHost & { calls: string[] } {
  const calls: string[] = [];
  const answer = async <T>(key: string): Promise<T> => {
    const queue = answers[key] ?? [VIEW];
    return (queue.length > 1 ? queue.shift() : queue[0]) as T;
  };
  return {
    calls,
    get: <T>(path: string) => (calls.push(`GET ${path}`), answer<T>(`GET ${path}`)),
    post: <T>(path: string, body?: unknown) => (calls.push(`POST ${path} ${JSON.stringify(body ?? {})}`), answer<T>(`POST ${path}`)),
  };
}

function io() {
  const said: string[] = [];
  const opened: string[] = [];
  return { said, opened, say: (l: string) => void said.push(l), open: (u: string) => void opened.push(u), pollMs: 1, waitMs: 1000 };
}

describe("kos connections", () => {
  it("lists the app registrations and each account", async () => {
    const out = io();
    await runConnections(host({}), [], out);
    expect(out.said).toEqual(["google app: not added yet", "microsoft app: 11111111-2222-3333-4444-555555555555", "School (primary): microsoft, me@school.edu, work or school; connected; reads mail, calendar; acc_00000000aa"]);
  });

  it("adds a Microsoft account, shows the device code, opens Microsoft's page alone, and waits for the end", async () => {
    const waiting = { ...VIEW, accounts: [{ ...ACCOUNT, status: "signing_in", signInUrl: "https://microsoft.com/devicelogin", signInCode: "ABCD2345" }] };
    const h = host({ "POST /api/connections/accounts": [{ account: ACCOUNT }], "GET /api/connections": [{ ...VIEW, accounts: [{ ...ACCOUNT, status: "signing_in" }] }, waiting, waiting, VIEW] });
    const out = io();
    await runConnections(h, ["add", "microsoft", "work", "School"], out);
    expect(h.calls[0]).toBe('POST /api/connections/accounts {"provider":"microsoft","kind":"work","label":"School"}');
    expect(out.opened).toEqual(["https://microsoft.com/devicelogin"]);
    expect(out.said).toContain("go to https://microsoft.com/devicelogin and enter the code ABCD2345");
    await expect(runConnections(h, ["add", "microsoft"], out)).rejects.toThrow(CONNECTIONS_USAGE);
  });

  it("never shows or opens an address that is not the provider's sign-in page", async () => {
    const forged = { ...VIEW, accounts: [{ ...ACCOUNT, status: "signing_in", signInUrl: "https://evil.example/?microsoft.com/devicelogin" }] };
    const h = host({ "POST /api/connections/accounts": [{ account: ACCOUNT }], "GET /api/connections": [forged, VIEW] });
    const out = io();
    await runConnections(h, ["add", "microsoft", "personal"], out);
    expect(out.opened).toEqual([]);
    expect(out.said.join("\n")).not.toContain("evil.example");
    expect(deviceLoginUrl("https://login.microsoft.com/device")).toBe("https://login.microsoft.com/device");
    expect(deviceLoginUrl("-a Calculator")).toBeUndefined();
  });

  it("prints the admin's approval address only when it is Microsoft's own for this app, and the host's words on one line", () => {
    const scope = ["User.Read", "Mail.Read", "Calendars.Read", "Files.Read"].map((x) => `https://graph.microsoft.com/${x}`).join(" ");
    const good = `https://login.microsoftonline.com/organizations/v2.0/adminconsent?client_id=11111111-2222-3333-4444-555555555555&scope=${encodeURIComponent(scope)}`;
    const admin = (url: string): string[] => describeView({ ...VIEW, accounts: [{ ...ACCOUNT, status: "needs_admin", adminConsentUrl: url, error: "needs\u001b[31m approval\nnow" }] });
    expect(admin(good)).toContain(`  forward to the organization's admin: ${new URL(good).href}`);
    expect(admin(good)).toContain("  needs [31m approval now");
    for (const bad of [good.replace("11111111", "99999999"), good.replace("Files.Read", "Files.ReadWrite"), good.replace("login.microsoftonline.com", "evil.example"), `${good}&prompt=x`])
      expect(admin(bad).join("\n")).not.toContain("forward to");
  });

  it("names an account by label, address or id, and says what removing it did", async () => {
    const h = host({ "POST /api/connections/accounts/acc_00000000aa/remove": [{ ...VIEW, accounts: [], removed: { accounts: ["me@school.edu"], revoked: null } }] });
    const out = io();
    await runConnections(h, ["off", "School"], out);
    await runConnections(h, ["rename", "me@school.edu", "My", "Uni"], out);
    await runConnections(h, ["remove", "acc_00000000aa"], out);
    expect(h.calls.filter((c) => c.startsWith("POST"))).toEqual(['POST /api/connections/accounts/acc_00000000aa {"on":false}', 'POST /api/connections/accounts/acc_00000000aa {"label":"My Uni"}', "POST /api/connections/accounts/acc_00000000aa/remove {}"]);
    expect(out.said).toContain("deleted me@school.edu; remove KOS's access in your Microsoft account too (account.microsoft.com/privacy/app-access or myapps.microsoft.com)");
    await expect(runConnections(h, ["off", "Club"], out)).rejects.toThrow(/no account is called "Club"/);
  });
});
