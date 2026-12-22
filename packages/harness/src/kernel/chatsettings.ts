import { parseChatMode, parseModelPick, type ChatMode, type ChatSettings, type ChatSettingsChange, type ChatSettingsPart, type ChatSettingsRefusal, type ModelPick } from "@kos/shared";

import type { Conversation } from "./conversations.js";
import type { Kernel } from "./kernel.js";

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
 * The blob whose file is the source of a chat's brief and tools (`withRole`
 * copies them over the chat's own on every turn), or null for a chat that
 * keeps its own.
 */
export function settingBlob(kernel: Kernel, conversation: Pick<Conversation, "role">): string | null {
  return conversation.role && kernel.roles.get(conversation.role) ? conversation.role : null;
}

export function chatSettings(kernel: Kernel, conversation: Conversation): ChatSettings {
  return {
    version: conversation.settingsVersion,
    title: conversation.title,
    brief: conversation.brief,
    toolAllow: conversation.toolAllow,
    modelPick: kernel.modelPicks.of(conversation.id) ?? null,
    mode: kernel.chatMode(conversation.id),
    renamable: fixedThread(kernel, conversation) === null,
    setByBlob: settingBlob(kernel, conversation),
  };
}

type Refused = { status: number; body: ChatSettingsRefusal };

const refuse = (status: number, reason: ChatSettingsRefusal["reason"], error: string, part?: ChatSettingsPart): Refused => ({ status, body: { error, reason, ...(part ? { part } : {}) } });

/** The parts a change holds, each as the host will write it, or the first that is not one. */
function parseChange(kernel: Kernel, conversation: Conversation, raw: unknown): { change: ChatSettingsChange & { pick?: ModelPick | undefined } } | Refused {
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
  // A blob's file is read over both on its next turn: a change here would be shown as made and then be gone.
  const blob = settingBlob(kernel, conversation);
  if (blob && "brief" in given) return refuse(400, "refused", `this chat's brief is set by its blob, ${blob}; change it there`, "brief");
  if (blob && "toolAllow" in given) return refuse(400, "refused", `this chat's tools are set by its blob, ${blob}; change them there`, "tools");
  if ("brief" in given) {
    if (given["brief"] !== null && typeof given["brief"] !== "string") return refuse(400, "invalid", "a brief is words, or null for none", "brief");
    change.brief = given["brief"];
  }
  if ("toolAllow" in given) {
    const allow = given["toolAllow"];
    if (allow !== null && !(Array.isArray(allow) && allow.every((f) => typeof f === "string"))) return refuse(400, "invalid", "a tool scope is a list of families, or null for all of them", "tools");
    change.toolAllow = allow as string[] | null;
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
    change.mode = mode;
  }
  return { change };
}

/**
 * Makes `raw` (a `ChatSettingsChange`) to chat `id`, over version `expected`:
 * the settings as they are afterwards, or why nothing was changed.
 */
export function applyChatSettings(kernel: Kernel, id: string, expected: unknown, raw: unknown): { status: 200; body: { settings: ChatSettings } } | Refused {
  const conversation = kernel.conversations.get(id);
  if (!conversation) return refuse(404, "invalid", "conversation not found");
  if (typeof expected !== "number" || !Number.isInteger(expected)) return refuse(400, "invalid", "expected names the version the change was made over");
  if (expected !== conversation.settingsVersion) {
    return { status: 409, body: { error: "This chat's settings changed since they were read.", reason: "stale", settings: chatSettings(kernel, conversation) } };
  }
  const parsed = parseChange(kernel, conversation, raw);
  if (!("change" in parsed)) return parsed;
  const { change } = parsed;
  kernel.conversations.atomically(() => {
    if (change.title !== undefined) kernel.conversations.rename(id, change.title);
    if (change.brief !== undefined || change.toolAllow !== undefined) {
      kernel.conversations.configure(id, { ...(change.brief !== undefined ? { brief: change.brief } : {}), ...(change.toolAllow !== undefined ? { toolAllow: change.toolAllow } : {}) });
    }
    if (change.model !== undefined) kernel.setChatModel(id, change.model);
    if (change.mode !== undefined) kernel.setChatMode(id, change.mode);
  });
  return { status: 200, body: { settings: chatSettings(kernel, kernel.conversations.get(id)!) } };
}
