import type { AuditLog, AuditRecord } from "../ops/audit.js";
import { SCHEDULE_TABLES, effectsOf } from "../undo/effects.js";
import type { ConversationStore } from "./conversations.js";

/** How long after its last answer a chat KOS made for a quick question stays in the list. */
export const QUICK_CHAT_MS = 86_400_000;

/** Tools that make something lasting the undo journal does not follow. */
const MAKERS = new Set(["blobs.create", "sites.create", "daemons.create", "builds.run", "skills.create", "modules.create", "modules.instantiate", "systems.project_create", "tasks.create_list"]);

function argsOf(json: string): Record<string, unknown> {
  try {
    const args = JSON.parse(json) as unknown;
    return typeof args === "object" && args !== null ? (args as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Whether a call may have left something that stands: a file, an artifact, a schedule, a blob and the like. */
export function leftSomething(call: Pick<AuditRecord, "tool" | "args" | "result" | "isError">): boolean {
  const { paths, writeRoots, artifacts, tables } = effectsOf(call.tool, argsOf(call.args));
  // A program that failed may have written first.
  if (writeRoots) return true;
  // Python names the files a run left in its result, and nothing when it only worked something out.
  if (call.tool === "python.run") return call.result.includes('"files":');
  if (call.isError) return false;
  return MAKERS.has(call.tool) || Boolean(paths?.length) || artifacts === true || tables === SCHEDULE_TABLES;
}

/**
 * Archive each chat KOS made for a quick question once a day has gone by
 * since its last answer, everything in it kept. One the owner took up is no
 * longer marked as KOS's (ConversationStore.keep); one that made something
 * lasting is found here, and is no longer from then on. A busy one waits.
 */
export function archiveQuickChats(
  deps: { conversations: ConversationStore; audit: AuditLog; ownerId: string; busy: (id: string) => boolean },
  now: number,
): string[] {
  const { conversations, audit } = deps;
  const archived: string[] = [];
  for (const chat of conversations.quickSince(deps.ownerId, now - QUICK_CHAT_MS)) {
    if (deps.busy(chat.id)) continue;
    if (audit.calls(chat.id).some(leftSomething)) {
      conversations.keep(chat.id);
      continue;
    }
    if (!conversations.archiveQuick(chat.id)) continue;
    audit.record({ tool: "chats.archive", args: { id: chat.id }, result: `archived ${chat.title}: a quick question, answered a day ago`, isError: false, riskTier: "safe", approvedBy: "kos", conversationId: chat.id });
    archived.push(chat.id);
  }
  return archived;
}
