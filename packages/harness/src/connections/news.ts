import { type KosNotice, notice, places } from "../ops/notice.js";
import type { AccountStatus, AccountView } from "./types.js";

/** What an account that stopped waits on the owner for; nothing for one that works, is off or is being signed in. */
const NEEDS: Partial<Record<AccountStatus, string>> = { needs_reconnect: "Sign in again", needs_admin: "Your admin's approval" };

/** An account known to have stopped: told to the owner, or stopped in a sign-in they were at, which they saw. */
type Stopped = Record<string, "told" | "seen">;

export interface ConnectionNewsDeps {
  /** Every account as the owner is shown it now. */
  accounts: () => Pick<AccountView, "id" | "label" | "status" | "connectedAt">[];
  /** How a provider is called, by an account's id. */
  provider: (id: string) => string;
  tell: (said: KosNotice, how: { silent?: true }) => void;
  /** Kept across restarts, so a restart does not tell of the same stop again. */
  kept: { read: () => unknown; write: (stopped: Stopped) => void };
}

/**
 * Tells the owner when an account they connected stops working, whichever
 * provider it is of: once each time, and silently when it works again. It
 * asks nothing of an account; it is called when how one stands may have
 * changed (Connections.watch).
 */
export class ConnectionNews {
  /** Accounts last seen in a sign-in of the owner's. */
  private readonly signingIn = new Set<string>();

  constructor(private readonly deps: ConnectionNewsDeps) {}

  /** The accounts known to have stopped, as last kept. */
  stopped(): Stopped {
    const raw = this.deps.kept.read();
    if (!raw || typeof raw !== "object") return {};
    return Object.fromEntries(Object.entries(raw).filter((e): e is [string, "told" | "seen"] => e[1] === "told" || e[1] === "seen"));
  }

  /** An account is being signed in: a stop that follows is one its owner saw. */
  noteSigningIn(): void {
    for (const account of this.deps.accounts()) if (account.status === "signing_in") this.signingIn.add(account.id);
  }

  look(): void {
    this.noteSigningIn();
    const before = this.stopped();
    const now: Stopped = {};
    const news: { said: KosNotice; how: { silent?: true } }[] = [];
    for (const account of this.deps.accounts()) {
      const known = before[account.id];
      const needs = NEEDS[account.status];
      if (account.status === "connected") {
        this.signingIn.delete(account.id);
        if (known === "told") news.push({ said: this.said(account, "works again"), how: { silent: true } });
        continue;
      }
      if (known) now[account.id] = known;
      // One never connected has not stopped.
      if (!needs || known || account.connectedAt === null) continue;
      now[account.id] = this.signingIn.delete(account.id) ? "seen" : "told";
      if (now[account.id] === "told") news.push({ said: this.said(account, "stopped working", needs), how: {} });
    }
    // Kept before it is told: a notice sent twice is worse than one lost with the process.
    if (JSON.stringify(now) !== JSON.stringify(before)) this.deps.kept.write(now);
    for (const { said, how } of news) this.deps.tell(said, how);
  }

  private said(account: { id: string; label: string }, what: string, needs?: string): KosNotice {
    return notice({
      title: `${this.deps.provider(account.id)} account ${what}`,
      ...(needs ? { tone: "needs-you" as const } : {}),
      facts: [{ name: "Account", value: account.label }, ...(needs ? [{ name: "Needs", value: needs }] : [])],
      open: places.accounts(),
    });
  }
}
