import { parseModelPick, type ModelPick } from "@kos/shared";

import type { SettingsStore } from "../store/settings.js";

/** Each chat's own model on the chat engine, by conversation id. */
export const CHAT_MODELS_KEY = "chat.models";
/** The owner's default model on the chat engine, under any chat's own. */
export const ENGINE_MODEL_KEY = "models.engine";

/**
 * The model each chat picked on the chat engine, kept in the owner's
 * settings. Only picks are stored: a chat with none follows the default, so
 * one never touched costs nothing.
 */
export class ModelPicks {
  private picks: Record<string, ModelPick>;

  constructor(private readonly settings: Pick<SettingsStore, "get" | "set">) {
    this.picks = this.read();
  }

  of(conversationId: string): ModelPick | undefined {
    return this.picks[conversationId];
  }

  /** Set a chat's pick; one that picks nothing forgets it. */
  set(conversationId: string, pick: ModelPick | undefined): void {
    const { [conversationId]: _was, ...others } = this.picks;
    const kept = parseModelPick(pick);
    this.picks = kept ? { ...others, [conversationId]: kept } : others;
    this.settings.set(CHAT_MODELS_KEY, this.picks);
  }

  /** The picks as the store keeps them, over what is held here: after writes that were rolled back. */
  reload(): void {
    this.picks = this.read();
  }

  private read(): Record<string, ModelPick> {
    const saved = this.settings.get<Record<string, unknown>>(CHAT_MODELS_KEY);
    if (typeof saved !== "object" || saved === null || Array.isArray(saved)) return {};
    const picks: Record<string, ModelPick> = {};
    for (const [id, raw] of Object.entries(saved)) {
      const pick = parseModelPick(raw);
      if (pick) picks[id] = pick;
    }
    return picks;
  }
}
