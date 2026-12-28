/**
 * What happens in the kernel, told to modules.
 *
 * Modules compose through shared surfaces: the workspace, the tool
 * registry, the manifest, and the cron and event layer. The first three
 * existed; this is the fourth. A module subscribes when it activates and is
 * unsubscribed when it is switched off, the same way its tools are taken
 * back, so a module that is gone is gone.
 *
 * A handler that throws is contained and reported, never propagated: a
 * module reacting to a turn ending must not be able to end the next one.
 */

import type { ChatMode, DashboardTheme } from "@kos/shared";

import type { KeptFile } from "../kernel/attachments.js";
import type { MessageFrom } from "../models/types.js";

export type KernelEvent =
  | { kind: "turn:start"; conversationId: string; projectSlug: string | null }
  | { kind: "turn:end"; conversationId: string; projectSlug: string | null }
  /** The owner pressed Stop on a chat's running turn: whatever that turn waits on stops waiting. */
  | { kind: "turn:stop"; conversationId: string }
  /** The owner's words said meanwhile reached a chat's running turn, at its next step: what they said may change what it may do. */
  | { kind: "turn:heard"; conversationId: string }
  /** A context that has seen no picture of the chat's screen: a turn carried on in a fresh query, or a screen subagent starting. */
  | { kind: "query:fresh"; conversationId: string }
  /**
   * A turn that ended with words: what was said to the chat and what it
   * answered, with where the words came from, so a surface that shows the
   * chat elsewhere can show this exchange too, and skip its own.
   */
  | {
      kind: "turn:said";
      conversationId: string;
      projectSlug: string | null;
      text: string;
      reply: string;
      origin: "owner" | "system";
      channel: string | null;
      files: KeptFile[];
      /** The turn waited on an approval and this is the answer after it: the surface it came from has nothing posting it. */
      resumed?: boolean;
      /** Who passed the words on, when a chat or a schedule did: the mirror speaks as them, never as the owner. */
      from?: MessageFrom;
      /** The words came in a direct message: an answer after an approval goes back there, whatever thread the chat has. */
      dm?: boolean;
    }
  /**
   * A scheduled run's turn ended (a job's or a blob's): its closing words,
   * and whether that turn sent anything (a message with notify, a quiet
   * ending saying it had none, or the answer reported to the owner). A run
   * that sent nothing has only these words, unless it failed: then its
   * health notice is what the owner hears.
   */
  | { kind: "run:said"; conversationId: string; jobId: number; reply: string; sent: boolean; failed: boolean }
  /** A slash command run in a chat: the line as typed and what it answered, with where it was typed. */
  | { kind: "command:ran"; conversationId: string; text: string; reply: string; channel: string | null }
  /** A chat was made: a project's orchestrator or a blob's thread is a channel to lay out now. */
  | { kind: "chat:created"; conversationId: string }
  /** A chat's title changed; whatever stands for it on a surface is named the same. */
  | { kind: "chat:renamed"; conversationId: string; title: string }
  /** What the chat read that the owner did not write no longer holds: trusted again, or cleared. */
  | { kind: "chat:trusted"; conversationId: string }
  /** What a chat's steps came to changed with no turn to say so: an ask of its last run decided while another waits. */
  | { kind: "chat:steps"; conversationId: string }
  /** A chat deleted for good; whatever stood for it on a surface goes with it. */
  | { kind: "chat:deleted"; conversationId: string }
  /** A deleted schedule's thread was archived; whatever stood for it on a surface is closed. */
  | { kind: "chat:retired"; conversationId: string }
  | { kind: "tool:end"; tool: string; isError: boolean; conversationId: string | null }
  | { kind: "approval:requested"; id: number; tool: string; conversationId: string | null }
  /** Every settle: approved, denied, or lapsed unanswered (`expired`). */
  | { kind: "approval:decided"; id: number; approved: boolean; status?: "approved" | "denied" | "expired"; decidedBy: string | null }
  | { kind: "cron:fired"; jobId: number; name: string; ok: boolean; error: string | null }
  /** The kill switch was thrown or released: whatever runs on its own stops at once. */
  | { kind: "halt:changed"; halted: boolean }
  /** A chat's mode changed: set on a surface, or Auto ended with its task. */
  | { kind: "chat:mode"; conversationId: string; mode: ChatMode }
  /** A chat's own model on the chat engine changed, or with no chat, the owner's default for every chat: the devices showing one redraw its chip. */
  | { kind: "chat:model"; conversationId?: string }
  /** The owner changed KOS's own face: whatever draws KOS draws it again. */
  | { kind: "face:changed" }
  /** The dashboard's theme or the palette it is drawn in changed: every device that follows it draws it. */
  | ({ kind: "theme:changed" } & DashboardTheme)
  | { kind: "module:enabled"; name: string }
  | { kind: "module:disabled"; name: string };

export type EventKind = KernelEvent["kind"];

export type EventHandler<K extends EventKind = EventKind> = (
  event: Extract<KernelEvent, { kind: K }>,
) => void | Promise<void>;

/** What a module gets: subscribe, and say something of its own. */
export interface KernelEvents {
  on<K extends EventKind>(kind: K | "*", handler: EventHandler<K>): () => void;
  emit(event: KernelEvent): void;
}

export class EventBus implements KernelEvents {
  private readonly handlers = new Map<string, Set<EventHandler>>();

  constructor(private readonly report: (message: string) => void = () => undefined) {}

  on<K extends EventKind>(kind: K | "*", handler: EventHandler<K>): () => void {
    const set = this.handlers.get(kind) ?? new Set<EventHandler>();
    set.add(handler as unknown as EventHandler);
    this.handlers.set(kind, set);
    return () => {
      set.delete(handler as unknown as EventHandler);
      if (set.size === 0) this.handlers.delete(kind);
    };
  }

  emit(event: KernelEvent): void {
    for (const key of [event.kind, "*"]) {
      for (const handler of this.handlers.get(key) ?? []) {
        try {
          const out = handler(event as never);
          if (out && typeof (out as Promise<void>).catch === "function") {
            (out as Promise<void>).catch((err: unknown) => this.report(this.describe(event, err)));
          }
        } catch (err) {
          this.report(this.describe(event, err));
        }
      }
    }
  }

  /** How many handlers listen, for tests and the status line. */
  count(kind?: EventKind | "*"): number {
    if (kind) return this.handlers.get(kind)?.size ?? 0;
    let n = 0;
    for (const set of this.handlers.values()) n += set.size;
    return n;
  }

  private describe(event: KernelEvent, err: unknown): string {
    return `a module's ${event.kind} handler failed: ${err instanceof Error ? err.message : String(err)}`;
  }
}
