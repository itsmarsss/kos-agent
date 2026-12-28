import { heardWith } from "../models/heard.js";
import type { ModelMessage } from "../models/types.js";
import { turnsOf } from "../memory/transcript.js";
import type { AuditLog, AuditRecord } from "../ops/audit.js";
import { effectsOf } from "../undo/effects.js";
import type { ConversationStore } from "./conversations.js";

/** How long after its last answer a chat KOS made for a quick question stays in the list. */
export const QUICK_CHAT_MS = 86_400_000;

/** KOS's own tools that change something, and nothing that stays with the chat. Any not named here keeps it. */
const LEAVES_NOTHING = new Set(["skills.use", "chats.archive", "chat.stop", "browser.grant", "browser.handoff", "browser.watch", "browser.grant_add", "browser.grant_end", "chrome.start", "chrome.page", "chrome.end", "computer.start", "computer.end"]);

function argsOf(json: string): Record<string, unknown> {
  try {
    const args = JSON.parse(json) as unknown;
    return typeof args === "object" && args !== null ? (args as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Whether a call may have left something that stands: a file, an artifact, a
 * schedule, a reminder, a change on a server. What is not known to leave
 * nothing counts as leaving it, so a tool added later keeps its chat.
 */
export function leftSomething(call: Pick<AuditRecord, "tool" | "args" | "result" | "isError" | "riskTier">, saysReadOnly: (tool: string) => boolean): boolean {
  const { tool } = call;
  // Safe is the owner's word that a server's tool may run unasked, not that it changes nothing; read only is the server's, not to be taken alone. Only the two together do.
  if (tool.startsWith("mcp.")) return call.riskTier !== "safe" || !saysReadOnly(tool);
  // A message to the owner is said and done; one sent anywhere else stands there.
  if (tool === "notify") return call.riskTier !== "safe";
  // Python names the files a run left in its result, and nothing when it only worked something out.
  if (tool === "python.run") return call.result.includes('"files":');
  // It reads the tables and writes what it read to a file.
  if (tool === "export.query") return !call.isError;
  if (LEAVES_NOTHING.has(tool)) return false;
  // A look at a page and moving about on it; a click or words typed there is no safe call.
  if (tool.startsWith("browser.") && call.riskTier === "safe") return false;
  const effects = effectsOf(tool, argsOf(call.args));
  if (Object.keys(effects).length === 0) return false;
  // A program, or a tool nothing is known of, may have changed something before it failed.
  return !call.isError || effects.writeRoots === true || effects.outside === true;
}

/** Whether the owner wrote in a chat: a turn of theirs, or words of theirs heard while one ran. */
export function ownerWrote(messages: readonly ModelMessage[]): boolean {
  return turnsOf(messages).some((t) => t.speaker === "owner") || messages.some((m) => m.content.some((b) => b.type === "tool_result" && heardWith(b).said.length > 0));
}

/**
 * Archive each chat KOS made for a quick question once a day has gone by
 * since its last answer, everything in it kept. One the owner took up is no
 * longer marked as KOS's (ConversationStore.keep); one they wrote in or
 * named without its mark being taken, or that made something lasting, is
 * found here, and is no longer from then on. A busy one waits. One that
 * cannot be judged is said and left for the next round, the others done.
 */
export function archiveQuickChats(
  deps: {
    conversations: ConversationStore;
    audit: AuditLog;
    ownerId: string;
    busy: (id: string) => boolean;
    /** Everything said in a chat, what was cleared or compacted away included. */
    said: (id: string) => readonly ModelMessage[];
    /** Whether a server says that its tool changes nothing; false where it says nothing, or is gone. */
    saysReadOnly: (tool: string) => boolean;
  },
  now: number,
): string[] {
  const { conversations, audit } = deps;
  const archived: string[] = [];
  for (const chat of conversations.quickSince(deps.ownerId, now - QUICK_CHAT_MS)) {
    try {
      if (deps.busy(chat.id)) continue;
      if (chat.titledBy === "owner" || ownerWrote(deps.said(chat.id)) || audit.callsSince(chat.id, chat.createdAt).some((call) => leftSomething(call, deps.saysReadOnly))) {
        conversations.keep(chat.id);
        continue;
      }
      // Both or neither: no chat goes without its line in the record.
      const gone = conversations.atomically(() => {
        if (!conversations.archiveQuick(chat.id)) return false;
        audit.record({ tool: "chats.archive", args: { id: chat.id }, result: `archived ${chat.title}: a quick question, answered a day ago`, isError: false, riskTier: "safe", approvedBy: "kos", conversationId: chat.id });
        return true;
      });
      if (gone) archived.push(chat.id);
    } catch (err) {
      console.warn(`[kernel] could not archive the quick chat ${chat.id}:`, err instanceof Error ? err.message : String(err));
    }
  }
  return archived;
}
