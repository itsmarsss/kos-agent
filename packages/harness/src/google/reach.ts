import { mcpToolName } from "../tools/mcp.js";
import { GOOGLE_SERVER } from "./connection.js";
import { GOOGLE_READS } from "./risk.js";
import type { GoogleView } from "./routes.js";

/**
 * Who reaches the owner's Google account, and what they are told about it.
 *
 * The owner's own chats at the root and in a project read it: their calendar
 * and mail are the owner's data, asked about in the owner's chat. The
 * orchestrators' allow-lists name these tools exactly, so a write never
 * comes with them; an ordinary chat has the full toolkit already, and a
 * guest's work never reaches Google at all (googleToolRisk refuses it).
 */

/** The read tools as KOS's registry names them: mcp.google.<tool>. */
export const GOOGLE_READ_TOOLS: readonly string[] = GOOGLE_READS.map((t) => mcpToolName(GOOGLE_SERVER, t));

const WHERE = "Settings > Connections > Google";
const VAULT = "Settings > Permissions > Secrets";
const ONLY_WAY = "KOS reaches Google through its mcp.google tools alone: never point the owner to any other way of connecting it.";

/**
 * One line on how Google stands, for a turn that may use it, or none when it
 * was never set up.
 *
 * Without it a chat whose Google tools were missing that turn (the server
 * starting, the vault locked) could only guess, and guessed a connector on
 * another product. Said from KOS's own state, never from a server's words.
 */
export function googleLine(view: GoogleView): string | undefined {
  if (!view.client && !view.account) return undefined;
  return `Google: ${googleState(view)}. ${ONLY_WAY}`;
}

function googleState(view: GoogleView): string {
  if (!view.settings.on) return `switched off by the owner in ${WHERE}`;
  if (!view.client) {
    if (!view.vault) return `its client is missing; the owner adds it under ${WHERE}`;
    return /locked/.test(view.vault)
      ? `vault locked; its tools come back once the owner opens the vault under ${VAULT}`
      : `no vault; its tools come back once the owner makes one under ${VAULT}`;
  }
  if (view.signingIn) return "signing in";
  if (!view.account) return `not signed in; the owner signs in under ${WHERE}`;
  if (view.server?.connected) {
    const mode = view.settings.changes || view.settings.send ? "reads run, every change asks" : "read-only";
    return `connected, ${mode}: the owner's calendar, mail, Drive and Docs, read with the mcp.google tools`;
  }
  if (view.jailProblem || view.server?.error) return `not running; the owner can see why in ${WHERE}`;
  return "starting; its tools appear once its server is up";
}
