import { CHAT_COMMANDS, type ChatCommand, parseChatCommand } from "@kos/shared";
import type { Conversation, ConversationStore } from "./conversations.js";

/**
 * Conversation commands, run in the kernel rather than in any adapter; read by the parser beside their table (packages/shared).
 *
 * A surface with native threads (Slack, a Discord guild thread) can map a
 * thread to a conversation and never need these. A plain DM has one stream of
 * messages, so switching has to be something you can type. Putting the verbs
 * here means every channel gets the same ones for free, and the CLI and the
 * dashboard behave identically to Discord.
 */

export { parseChatCommand, type ChatCommand };

/**
 * Find a conversation from what someone typed: the position shown by /chats,
 * an exact id, or a case-insensitive title prefix. Positions are what people
 * actually use, so they win.
 */
export function resolveConversation(
  list: Conversation[],
  target: string,
): Conversation | undefined {
  const trimmed = target.trim();
  const index = Number(trimmed);
  if (Number.isInteger(index) && index >= 1 && index <= list.length) {
    return list[index - 1];
  }
  const exact = list.find((c) => c.id === trimmed);
  if (exact) return exact;
  const lower = trimmed.toLowerCase();
  return (
    list.find((c) => c.title.toLowerCase() === lower) ??
    list.find((c) => c.title.toLowerCase().startsWith(lower))
  );
}

export interface CommandContext {
  conversations: ConversationStore;
  channel: string;
  userId: string;
  /** The conversation this surface is currently pointed at. */
  currentId: string;
  /** The chats this surface may list and move to, when it keeps to its own: the Chrome side panel's. */
  within?: (c: Conversation) => boolean;
}

/**
 * A surface's current chat when that chat is its own. A surface that keeps
 * to its own chats (the Chrome side panel) may still have an older pointer
 * at a dashboard chat, from before it kept to them; that one is not its.
 */
export function activeOwnChat(conversations: ConversationStore, channel: string, userId: string): string | undefined {
  const id = conversations.activeFor(channel, userId);
  return id !== undefined && conversations.get(id)?.channel === channel ? id : undefined;
}

export interface CommandResult {
  /** A panel the surface should open, when the command is a request to. */
  opens?: "tools";
  reply: string;
  /** Set when the command moved this surface to a different conversation. */
  switchedTo?: string;
}

/**
 * Every command, once.
 *
 * The dashboard's autocomplete and the help text both read this, so a command
 * cannot exist in one and be missing from the other.
 */
const HELP = [
  "Conversation commands:",
  ...CHAT_COMMANDS.map(
    (c) =>
      `\`/${c.name}${c.args ? ` ${c.args}` : ""}\` ${c.description}${c.where ? ` (${c.where} only)` : ""}`,
  ),
].join("\n");

function line(c: Conversation, i: number, currentId: string): string {
  const here = c.id === currentId ? " ← here" : "";
  return `${i + 1}. ${c.title}${here}`;
}

/** Run a parsed command. Never touches the agent loop or the model. */
export function runChatCommand(
  command: ChatCommand,
  ctx: CommandContext,
): CommandResult {
  const { conversations, channel, userId, currentId } = ctx;

  switch (command.kind) {
    case "help":
      return { reply: HELP };

    case "new": {
      const created = conversations.create({
        userId,
        channel,
        ...(command.title ? { title: command.title } : {}),
      });
      conversations.setActive(channel, userId, created.id);
      return {
        reply: `Started “${created.title}”. This surface is now on it; \`/chats\` lists the rest.`,
        switchedTo: created.id,
      };
    }

    case "list": {
      const list = conversations.list(userId).filter((c) => ctx.within?.(c) ?? true);
      if (list.length === 0) return { reply: "No chats yet." };
      return {
        reply: [
          `${list.length} chat${list.length === 1 ? "" : "s"}:`,
          ...list.map((c, i) => line(c, i, currentId)),
          "",
          "`/switch <number>` to move.",
        ].join("\n"),
      };
    }

    case "switch": {
      const list = conversations.list(userId).filter((c) => ctx.within?.(c) ?? true);
      const found = resolveConversation(list, command.target);
      if (!found) {
        return { reply: `No chat matches “${command.target}”. Try \`/chats\`.` };
      }
      if (found.id === currentId) {
        return { reply: `Already on “${found.title}”.` };
      }
      conversations.setActive(channel, userId, found.id);
      return { reply: `Now on “${found.title}”.`, switchedTo: found.id };
    }

    case "rename": {
      const renamed = conversations.rename(currentId, command.title);
      return { reply: renamed ? `Renamed to “${renamed.title}”.` : "Nothing to rename." };
    }

    case "brief": {
      const current = conversations.get(currentId);
      if (!current) return { reply: "No chat to brief." };
      if (command.text === undefined) {
        return {
          reply: current.brief
            ? `This chat's brief:\n\n${current.brief}`
            : "This chat has no brief. `/brief <text>` gives it standing instructions; `/brief -` clears them.",
        };
      }
      if (command.text === "-") {
        conversations.configure(currentId, { brief: null });
        return { reply: "Brief cleared." };
      }
      conversations.configure(currentId, { brief: command.text });
      return { reply: "Brief set. Every turn here starts from it." };
    }

    case "agent": {
      // An agent is a chat stamped with the project. It is named by its
      // first message like any other, unless a title came with the command.
      const slug = conversations.get(currentId)?.projectSlug;
      if (!slug) {
        return { reply: "This chat is not in a project. From a project's orchestrator or one of its agents, `/agent` starts another." };
      }
      const made = conversations.create({
        userId,
        channel,
        projectSlug: slug,
        ...(command.title ? { title: command.title } : {}),
      });
      conversations.setActive(channel, userId, made.id);
      return {
        reply: `Started an agent in this project${command.title ? ` as “${made.title}”` : ""}. Now on it: say what it should do.`,
        switchedTo: made.id,
      };
    }

    case "archive": {
      const current = conversations.get(currentId);
      if (!current) return { reply: "Nothing to archive." };
      conversations.setArchived(currentId, true);
      // Land somewhere real rather than on an archived conversation, and on
      // one of this surface's own when it keeps to them.
      const remaining = conversations.list(userId).filter((c) => ctx.within?.(c) ?? true);
      const next =
        remaining[0] ??
        conversations.create({ userId, channel });
      conversations.setActive(channel, userId, next.id);
      return {
        reply: `Archived “${current.title}”. Now on “${next.title}”.`,
        switchedTo: next.id,
      };
    }

    case "tools":
      // Opening a panel is the caller's job; the kernel has no UI. Saying so
      // beats silence on a surface that cannot show one.
      return { reply: "Opening the tool scope for this chat.", opens: "tools" };

    case "btw":
    case "export":
    case "files":
      // The dashboard runs these itself before anything reaches here; on a
      // surface without one there is nothing to open or download.
      return { reply: `\`/${command.kind}\` works on the dashboard; this surface has nothing to open.` };

    case "fork":
    case "retry":
    case "stop":
    case "here":
    case "mode":
    case "inbox":
    case "run":
    case "halt":
    case "resume":
    case "agents":
    case "dispatch":
    case "project":
    case "approve":
    case "deny":
    case "status":
    case "compact":
    case "clear":
    case "trust":
    case "browsing":
      // Handled by the kernel, which owns the sessions, the queue and the
      // model. Reaching here means a caller ran the command table without
      // checking needsKernel first.
      return { reply: `\`/${command.kind}\` is not available on this surface.` };
  }
}

/**
 * Commands that need the kernel rather than the conversation store alone:
 * a chat's history, a running turn, the approval queue, the manifest.
 *
 * They are split out because everything else here is pure bookkeeping over
 * the conversation store, while these reach into what the kernel runs.
 * Keeping that distinction visible stops runChatCommand quietly becoming a
 * second agent loop.
 */
const KERNEL_KINDS: ReadonlySet<ChatCommand["kind"]> = new Set([
  "here",
  "mode",
  "inbox",
  "run",
  "halt",
  "resume",
  "fork",
  "retry",
  "stop",
  "agents",
  "dispatch",
  "project",
  "approve",
  "deny",
  "status",
  "compact",
  "clear",
  "trust",
  "browsing",
]);

export function needsKernel(command: ChatCommand): boolean {
  return KERNEL_KINDS.has(command.kind);
}
