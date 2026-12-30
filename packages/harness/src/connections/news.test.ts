import { describe, expect, it } from "vitest";

import { linesOf } from "../ops/notice.fixture.js";
import { ConnectionNews } from "./news.js";
import type { AccountStatus } from "./types.js";

function news(provider = "Google") {
  let kept: unknown;
  const told: { said: string[]; how: object }[] = [];
  const account = { id: "acc_1", label: "Work", status: "connected" as AccountStatus, connectedAt: "2026-01-01T00:00:00.000Z" as string | null };
  const accounts = [account];
  const start = (): ConnectionNews => new ConnectionNews({ accounts: () => accounts, provider: () => provider, tell: (said, how) => void told.push({ said: linesOf(said), how }), kept: { read: () => kept, write: (s) => (kept = s) } });
  let now = start();
  return {
    told,
    account,
    accounts,
    stands: (...statuses: AccountStatus[]) => {
      for (const status of statuses) {
        account.status = status;
        now.look();
      }
    },
    restart: () => (now = start()),
    stopped: () => now.stopped(),
  };
}

describe("an account that stops working", () => {
  it("is told once each time, whichever provider's it is, and silently when it works again", () => {
    for (const provider of ["Google", "Microsoft", "Another"]) {
      const n = news(provider);
      n.stands("connected", "needs_reconnect", "needs_reconnect");
      expect(n.told).toEqual([{ said: [`${provider} account stopped working`, "Account: Work", "Needs: Sign in again", "Open accounts #/settings/connections/accounts"], how: {} }]);
      n.restart();
      n.stands("needs_reconnect", "signing_in", "connected", "connected");
      expect(n.told.slice(1)).toEqual([{ said: [`${provider} account works again`, "Account: Work", "Open accounts #/settings/connections/accounts"], how: { silent: true } }]);
      n.stands("needs_admin");
      expect(n.told[2]!.said).toContain("Needs: Your admin's approval");
    }
  });

  it("says nothing of one never connected, switched off, removed, or whose sign-in the owner was at", () => {
    const n = news();
    n.stands("signing_in", "needs_reconnect", "connected");
    n.stands("off", "connected");
    n.account.connectedAt = null;
    n.stands("needs_reconnect");
    n.accounts.length = 0;
    n.stands("needs_reconnect");
    expect(n.told).toEqual([]);
    expect(n.stopped()).toEqual({});
  });

  it("does not tell again of one switched off and on while it is broken, or whose new sign-in fails", () => {
    const n = news();
    n.stands("needs_reconnect", "off", "needs_reconnect", "signing_in", "needs_reconnect");
    expect(n.told).toHaveLength(1);
  });
});
