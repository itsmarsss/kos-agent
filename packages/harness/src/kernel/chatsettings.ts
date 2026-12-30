import { parseChatMode, parseModelPick, type ChatMode, type ChatSetBy, type ChatSettings, type ChatSettingsChange, type ChatSettingsPart, type ChatSettingsRefusal } from "@kos/shared";

import { givenScope } from "../agent/toolscope.js";
import type { Conversation } from "./conversations.js";
import { orchestratorId, type Kernel } from "./kernel.js";
import { cronSessionId } from "./session.js";

/**
 * A chat's settings read and changed as one (`ChatSettings` in @kos/shared).
 *
 * A change names only the parts it changes and the version it was made
 * over. All of it is checked before any of it is written: the version, then
 * each part against what the host allows for this chat. A change that fails
 * any check writes nothing and says which part and why; one that passes is
 * written in one transaction, so a chat is never left between the state the
 * owner saw and the one they asked for.
 */

/** Why a thread is not the owner's to rename, archive or delete, in words that name it; null for a chat that is. */
export function fixedThread(kernel: Kernel, conversation: Pick<Conversation, "id" | "channel">): string | null {
  // A project's, a blob's or a schedule's thread is fixed while that thing
  // exists; once it is gone the thread is an ordinary chat, the owner's to keep or drop.
  const kind = kernel.kindOf(conversation);
  if (kind === "chat") return null;
  if (kind === "orchestrator") return "KOS itself";
  if (kind === "surface") return `the ${conversation.channel} stream`;
  if (kind === "project") return "a project's own thread";
  return kind === "agent" ? "a blob's own thread" : "a schedule's own thread";
}

/**
 * Who writes a chat's brief or tools over the owner's, if anyone (`ChatSetBy`):
 * a blob's file (`withRole`, every turn), KOS's own brief
 * (`ensureOrchestratorConversation`, and at boot), a room's home (`ensureRoom`,
 * each time a guest speaks), a scoped job (its thread's tools, each run).
 * Null for a chat that keeps what it is given.
 */
export function setBy(kernel: Kernel, conversation: Pick<Conversation, "id" | "role">): ChatSetBy | null {
  if (conversation.role && kernel.roles.get(conversation.role)) return { by: "blob", parts: ["brief", "tools"], blob: conversation.role };
  if (conversation.id === orchestratorId(kernel.profile.ownerId)) return { by: "kos", parts: ["brief"] };
  if (kernel.roomOf(conversation.id)) {
    const home = kernel.roomHomeOf(conversation.id);
    return { by: "room", parts: ["brief", "tools"], ...(home ? { home } : {}) };
  }
  // A schedule's thread takes its tools from its job on each run, when the job was given a scope; one made unscoped leaves the thread's own.
  const job = conversation.id.startsWith(CRON_PREFIX) ? kernel.crons.get(Number(conversation.id.slice(CRON_PREFIX.length))) : undefined;
  if (job && job.toolAllow !== null && cronSessionId(job.id) === conversation.id && !(job.agent && kernel.roles.exists(job.agent))) return { by: "schedule", parts: ["tools"], schedule: job.name };
  return null;
}

const SET_BY_WORDS: Readonly<Record<ChatSetBy["by"], string>> = { blob: "its blob", kos: "KOS itself", room: "the chat its room stands beside", schedule: "its schedule" };

/** A schedule's thread, by its id's start (`cronSessionId`). */
const CRON_PREFIX = "cron:";

/** The settings as they stand now: the mode read first, so Auto that has run out, or was ended by a halt thrown elsewhere, is dropped and counted before the version is read. */
export function chatSettings(kernel: Kernel, id: string): ChatSettings | undefined {
  const mode = kernel.chatMode(id);
  const conversation = kernel.conversations.get(id);
  if (!conversation) return undefined;
  return {
    version: conversation.settingsVersion,
    title: conversation.title,
    brief: conversation.brief,
    toolAllow: conversation.toolAllow,
    modelPick: kernel.modelPicks.of(id) ?? null,
    mode,
    renamable: fixedThread(kernel, conversation) === null,
    setBy: setBy(kernel, conversation),
  };
}

/** Why Auto cannot be set now, when it cannot: the kill switch is thrown, and would end it as it was kept. */
export function haltRefusal(kernel: Kernel, mode: ChatMode): string | null {
  return mode.mode === "auto" && kernel.killSwitch.halted ? "KOS is halted. Resume it, then set Auto." : null;
}

type Refused = { status: number; body: ChatSettingsRefusal };

const refuse = (status: number, reason: ChatSettingsRefusal["reason"], error: string, part?: ChatSettingsPart): Refused => ({ status, body: { error, reason, ...(part ? { part } : {}) } });

/** The parts a change holds, each as the host will write it, or the first that is not one. */
function parseChange(kernel: Kernel, conversation: Conversation, raw: unknown): { change: ChatSettingsChange } | Refused {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return refuse(400, "invalid", "a change names the parts it changes");
  const given = raw as Record<string, unknown>;
  const change: ChatSettingsChange = {};
  if ("title" in given) {
    const title = typeof given["title"] === "string" ? given["title"].replace(/\s+/g, " ").trim() : "";
    if (title === "") return refuse(400, "invalid", "a chat needs a name", "title");
    const fixed = fixedThread(kernel, conversation);
    if (fixed) return refuse(400, "refused", `${fixed} cannot be renamed.`, "title");
    change.title = title;
  }
  // Written over on the chat's next turn by whoever sets it: a change here would be shown as made and then be gone.
  const set = setBy(kernel, conversation);
  if (set?.parts.includes("brief") && "brief" in given) return refuse(400, "refused", `this chat's brief is set by ${SET_BY_WORDS[set.by]}`, "brief");
  if (set?.parts.includes("tools") && "toolAllow" in given) return refuse(400, "refused", `this chat's tools are set by ${SET_BY_WORDS[set.by]}`, "tools");
  if ("brief" in given) {
    if (given["brief"] !== null && typeof given["brief"] !== "string") return refuse(400, "invalid", "a brief is words, or null for none", "brief");
    change.brief = given["brief"];
  }
  if ("toolAllow" in given) {
    const allow = given["toolAllow"];
    try {
      change.toolAllow = allow === null ? null : givenScope(allow)!;
    } catch {
      return refuse(400, "invalid", "a tool scope is a list of families, or null for all of them", "tools");
    }
  }
  if ("model" in given) {
    const pick = parseModelPick(given["model"]);
    const wanted = given["model"];
    if (typeof wanted !== "object" || wanted === null) return refuse(400, "invalid", "a model pick is a model, a thinking level, both, or neither", "model");
    // Putting a chat back on the default is allowed on any engine: a pick left from another one can always be cleared.
    if (pick) {
      if (kernel.behaviour().engine !== "sdk") return refuse(400, "refused", "a chat picks its own model only on an engine with models of its own; on the API loop, pick the model for thinking", "model");
      const refused = kernel.modelPickRefusal(wanted);
      if (refused) return refuse(400, "refused", refused, "model");
    }
    change.model = pick ?? {};
  }
  if ("mode" in given) {
    const mode: ChatMode | undefined = parseChatMode(given["mode"]);
    if (!mode) return refuse(400, "invalid", "a mode is ask or auto", "mode");
    const halted = haltRefusal(kernel, mode);
    if (halted) return refuse(409, "refused", halted, "mode");
    change.mode = mode;
  }
  return { change };
}

/**
 * Makes `raw` (a `ChatSettingsChange`) to chat `id`, over version `expected`:
 * the settings as they are afterwards, or why nothing was changed.
 *
 * The settings are read afresh first, the mode with them, so `expected` is
 * held against what is in force now and not against a count a lapsed Auto
 * has yet to move. The writes are one transaction. What is held in memory
 * beside the store (each chat's mode and pick) is read back from it if the
 * transaction throws, and nothing is told of a change until it is kept.
 */
export function applyChatSettings(kernel: Kernel, id: string, expected: unknown, raw: unknown): { status: 200; body: { settings: ChatSettings } } | Refused {
  const now = chatSettings(kernel, id);
  const conversation = kernel.conversations.get(id);
  if (!now || !conversation) return refuse(404, "invalid", "conversation not found");
  if (typeof expected !== "number" || !Number.isInteger(expected)) return refuse(400, "invalid", "expected names the version the change was made over");
  if (expected !== now.version) return { status: 409, body: { error: "This chat's settings changed since they were read.", reason: "stale", settings: now } };
  const parsed = parseChange(kernel, conversation, raw);
  if (!("change" in parsed)) return parsed;
  const { change } = parsed;
  try {
    kernel.conversations.atomically(() => {
      if (change.title !== undefined) kernel.conversations.rename(id, change.title);
      if (change.brief !== undefined || change.toolAllow !== undefined) {
        kernel.conversations.configure(id, { ...(change.brief !== undefined ? { brief: change.brief } : {}), ...(change.toolAllow !== undefined ? { toolAllow: change.toolAllow } : {}) });
      }
      if (change.model !== undefined) {
        kernel.modelPicks.set(id, change.model);
        kernel.conversations.bumpSettings(id);
      }
      if (change.mode !== undefined) kernel.modes.set(id, change.mode);
    });
  } catch (err) {
    kernel.modes.reload();
    kernel.modelPicks.reload();
    throw err;
  }
  if (change.model !== undefined) kernel.bus.emit({ kind: "chat:model", conversationId: id });
  if (change.mode !== undefined) kernel.bus.emit({ kind: "chat:mode", conversationId: id, mode: kernel.chatMode(id) });
  return { status: 200, body: { settings: chatSettings(kernel, id)! } };
}
