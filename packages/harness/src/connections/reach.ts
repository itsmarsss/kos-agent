import { accountName } from "./module.js";
import type { AccountView } from "./types.js";

/**
 * What a turn that may read the owner's accounts is told about them: one
 * line each, from KOS's own state (the record, the token folder, the MCP
 * module), never from a server's words. Without it a chat whose account
 * tools failed that turn (a server starting, the vault locked) could only
 * guess, and guessed a connector on another product.
 */

const WHERE = "Settings > Connections";
const VAULT = "Settings > Permissions > Secrets";
const ONLY_WAY = "KOS reads them through its connections tools alone, read-only: never point the owner to any other way of connecting one.";

function state(view: AccountView, vault: string | undefined): string {
  switch (view.status) {
    case "off":
      return `switched off by the owner in ${WHERE}`;
    case "signing_in":
      return "signing in";
    case "needs_admin":
      return `waiting for its organization's admin to approve KOS; the owner forwards the approval address from ${WHERE}`;
    case "needs_reconnect":
      return `not signed in; the owner reconnects it under ${WHERE}`;
    case "connected":
      break;
  }
  const reads = Object.entries(view.capabilities).filter(([, on]) => on).map(([c]) => c);
  if (!reads.length) return "connected, read for nothing (every capability switched off)";
  if (view.server?.connected) return `connected, reads ${reads.join(", ")}`;
  if (vault) return /locked/.test(vault) ? `vault locked; its tools come back once the owner opens the vault under ${VAULT}` : `no vault; its tools come back once the owner makes one under ${VAULT}`;
  if (view.jailProblem || view.server?.error) return `not running; the owner can see why under ${WHERE}`;
  return "starting; its tools work once its server is up";
}

/** The Connections note, or none when no account was ever added. */
export function connectionsNote(views: readonly AccountView[], vault?: string): string | undefined {
  if (!views.length) return undefined;
  const lines = views.map((v) => `- ${accountName(v)}${v.primary ? " (primary)" : ""}${v.address ? `, ${v.address}` : ""}${v.kind ? `, ${v.kind === "work" ? "work or school" : "personal"}` : ""}: ${state(v, vault)}.`);
  return `## Connections\nThe owner's accounts. ${ONLY_WAY}\n${lines.join("\n")}`;
}
