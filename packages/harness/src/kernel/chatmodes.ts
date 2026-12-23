import { ASK, liveMode, parseChatMode, type ChatMode } from "@kos/shared";

import type { SettingsStore } from "../store/settings.js";

/** Each chat's mode, by conversation id; a chat with none is in Ask. */
export const CHAT_MODES_KEY = "chat.modes";
/** The chats that acted in the owner's Chrome without asking, before modes: read once, then gone. */
export const ACTS_ALONE_KEY = "browser.actsAlone";
/** The kill switch's count of flips the modes were last cleared for: one since then, seen or not while it lasted, ends every Auto. */
export const MODES_FLIP_KEY = "chat.modes.flip";

/**
 * The mode each chat is in, kept in the owner's settings and held here, since
 * every risky call reads it and only this writes it.
 *
 * Only Auto is stored: Ask is the absence of one, so a chat deleted or never
 * touched costs nothing. Auto that has run out reads as Ask and is dropped
 * the next time it is read.
 */
/** What ChatModes is told and asks of the kernel round it; each has a default that does nothing, for a store used on its own. */
export interface ChatModesHooks {
  /**
   * Told of every chat whose mode is written here, by whatever road: set
   * from a surface, run out, ended with its task, cleared by a halt. The
   * kernel moves the chat's settings version with it, so no change to a
   * mode goes unseen by a draft made over the one before. A throw from it
   * fails a `set` (whose caller rolls back), never a clear: a halt ends
   * every Auto whatever else goes wrong.
   */
  written?: (conversationId: string) => void;
  /**
   * How many times the kill switch has been flipped, as the store has it.
   * A halt thrown and released by another process, or while this one was
   * down, is never read as `halted`; it is known by this having moved, and
   * ends every Auto all the same.
   */
  flips?: () => number;
  /** Told what went wrong where a halt goes on regardless. */
  report?: (message: string) => void;
}

export class ChatModes {
  private modes: Record<string, ChatMode>;
  /** The chats that acted alone in the owner's Chrome before modes, set back to Ask at this boot: the owner is told once. */
  readonly migrated: string[];
  private readonly written: (conversationId: string) => void;
  private readonly flips: () => number;
  private readonly report: (message: string) => void;

  constructor(
    private readonly settings: Pick<SettingsStore, "get" | "set" | "delete">,
    private readonly now: () => number = Date.now,
    /** The kill switch as the store has it: thrown, every chat is back in Ask, at boot or whoever threw it. */
    private readonly halted: () => boolean = () => false,
    hooks: ChatModesHooks = {},
  ) {
    this.written = hooks.written ?? (() => undefined);
    this.flips = hooks.flips ?? (() => 0);
    this.report = hooks.report ?? (() => undefined);
    this.modes = this.read();
    this.migrated = this.migrate();
    this.heedHalt();
  }

  /**
   * Every chat back to Ask if the kill switch is thrown, or was flipped
   * since this last looked; whether it is thrown now. The flip is marked
   * seen only once the clear it called for is kept, so one whose write
   * failed is made again at the next look. The first look in a workspace
   * from before flips were counted takes the count there is as seen:
   * nothing is known to have happened since.
   */
  private heedHalt(): boolean {
    const halted = this.halted();
    const now = this.flips();
    const seen = this.settings.get<number>(MODES_FLIP_KEY);
    const flipped = seen !== undefined && now !== seen;
    const kept = halted || flipped ? this.wipe().kept : true;
    if (kept && (seen === undefined || flipped)) {
      try {
        this.settings.set(MODES_FLIP_KEY, now);
      } catch (err) {
        this.report(`chat modes: the kill switch's flip was not marked seen: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return halted;
  }

  /** A chat's mode as it stands now. */
  of(conversationId: string): ChatMode {
    if (this.heedHalt()) return ASK;
    const kept = this.modes[conversationId];
    const live = liveMode(kept, this.now());
    if (kept && live === ASK) this.set(conversationId, ASK);
    return live;
  }

  /**
   * Set a chat's mode; Ask forgets it. A halt not yet seen is heeded first,
   * so it clears what was there before and not the mode being set; while
   * the switch is thrown, Auto is not kept at all.
   */
  set(conversationId: string, mode: ChatMode): void {
    if (this.heedHalt() && mode.mode === "auto") return;
    const { [conversationId]: _was, ...others } = this.modes;
    this.modes = mode.mode === "auto" ? { ...others, [conversationId]: mode } : others;
    this.settings.set(CHAT_MODES_KEY, this.modes);
    this.written(conversationId);
  }

  /** The modes as the store keeps them, over what is held here: after writes that were rolled back. */
  reload(): void {
    this.modes = this.read();
  }

  /** A turn in the chat finished: Auto set for "this task" ends with it. */
  taskEnded(conversationId: string): boolean {
    if (this.modes[conversationId]?.until !== "task") return false;
    this.set(conversationId, ASK);
    return true;
  }

  /** Every chat back to Ask, as the kill switch does: the chats that were in Auto. Never throws: a halt is not undone by a write that failed. */
  clear(): string[] {
    return this.wipe().were;
  }

  /**
   * Ask for every chat, here and in the store, whichever of the two still
   * holds an Auto: the store is read, not trusted to match, so a write that
   * failed once is made again. What is held here is emptied first, whatever
   * the store then does: a store that cannot be read is said and cleared
   * unread. `kept` says the store took it.
   */
  private wipe(): { were: string[]; kept: boolean } {
    const held = Object.keys(this.modes);
    this.modes = {};
    let stored: string[] | undefined;
    try {
      stored = Object.keys(this.read());
    } catch (err) {
      this.report(`chat modes: the store's Auto could not be read, and is cleared unread: ${err instanceof Error ? err.message : String(err)}`);
    }
    const were = [...new Set([...held, ...(stored ?? [])])];
    if (stored !== undefined && were.length === 0) return { were, kept: true };
    try {
      this.settings.set(CHAT_MODES_KEY, {});
    } catch (err) {
      this.report(`chat modes: Auto was not cleared in the store, and will be again: ${err instanceof Error ? err.message : String(err)}`);
      return { were, kept: false };
    }
    for (const id of were) {
      try {
        this.written(id);
      } catch (err) {
        this.report(`chat modes: ${id} was not told its Auto ended: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { were, kept: true };
  }

  /** The chats a mode is held for, as last written: read before `autoChats` to tell which of them it then drops. */
  kept(): string[] {
    return Object.keys(this.modes);
  }

  /** The chats in Auto now, by id. */
  autoChats(): string[] {
    this.heedHalt();
    const now = this.now();
    // Auto that ran out is dropped as it is found, here as in `of`, so its end is a write like any other.
    for (const [id, mode] of Object.entries(this.modes)) if (liveMode(mode, now).mode !== "auto") this.set(id, ASK);
    return Object.keys(this.modes);
  }

  private read(): Record<string, ChatMode> {
    const saved = this.settings.get<Record<string, unknown>>(CHAT_MODES_KEY);
    if (typeof saved !== "object" || saved === null || Array.isArray(saved)) return {};
    const modes: Record<string, ChatMode> = {};
    for (const [id, raw] of Object.entries(saved)) {
      const mode = parseChatMode(raw);
      if (mode?.mode === "auto") modes[id] = mode;
    }
    return modes;
  }

  /**
   * A chat that acted alone in the owner's Chrome starts in Ask. Auto covers
   * far more of a chat than that setting did, so it is never widened into
   * silently: the owner turns Auto on per chat. The ids are told once.
   */
  private migrate(): string[] {
    const old = this.settings.get<unknown>(ACTS_ALONE_KEY);
    if (old === undefined) return [];
    this.settings.delete(ACTS_ALONE_KEY);
    return Array.isArray(old) ? old.filter((id): id is string => typeof id === "string") : [];
  }
}
