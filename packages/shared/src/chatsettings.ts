import type { ChatMode } from "./chatmode.js";
import type { ModelPick } from "./chatmodel.js";

/**
 * What the owner sets about one chat, as one thing with one count: its name,
 * its brief, the tools it may reach, its own model and its mode. Every write
 * to any of them, from any surface, moves `version`; a change sent over an
 * older one is refused as stale and nothing of it is written. A change is
 * all or nothing: checked whole first, then written whole.
 */
export interface ChatSettings {
  version: number;
  title: string;
  brief: string | null;
  /** null is the full toolkit; a list is an exact scope, empty included. */
  toolAllow: string[] | null;
  /** The chat's own pick on an engine with models of its own; null follows the default. */
  modelPick: ModelPick | null;
  mode: ChatMode;
  /** Whether the host lets this chat be renamed: only a chat that is the owner's own, never KOS's, a project's, a blob's or a schedule's thread. */
  renamable: boolean;
  /**
   * The blob whose file sets this chat's brief and tools, while it runs as
   * one and the blob exists: they are read from the file on every turn, so
   * a change to either here is refused, and made in the blob instead.
   */
  setByBlob: string | null;
}

/** The parts of a chat's settings, as a refusal names the one it is about. */
export type ChatSettingsPart = "title" | "brief" | "tools" | "model" | "mode";

/** Only the parts to change; one left out stays as it is. An empty `model` puts the chat back on the default. */
export interface ChatSettingsChange {
  title?: string;
  brief?: string | null;
  toolAllow?: string[] | null;
  model?: ModelPick;
  mode?: ChatMode;
}

/**
 * Why a change was not made, none of it: `stale` (written elsewhere since
 * `expected`, with the settings as they are now), `refused` (the host will
 * not do this to this chat: a fixed thread renamed, a model the engine
 * cannot run) or `invalid` (not a change at all).
 */
export interface ChatSettingsRefusal {
  error: string;
  reason: "stale" | "refused" | "invalid";
  part?: ChatSettingsPart;
  settings?: ChatSettings;
}
