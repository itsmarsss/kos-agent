/**
 * The slash commands a conversation understands.
 *
 * Shared because three places need to agree on the list and none of them can
 * derive it: the harness dispatches on it, the composer highlights it, and
 * the transcript renders it as a chip. Kept in one file after the renderer's
 * private copy went stale and /compact, /clear and /tools stopped being
 * recognised as commands at all.
 */

/** What a surface with pickers offers for a command's argument as it is typed. */
export type CommandPick = "chat" | "job" | "approval";

/** A command's argument, as a surface with typed options (Discord's slash commands) takes it. */
export interface CommandOption {
  name: string;
  description: string;
  required?: boolean;
  /** Offered from what there is, as it is typed. */
  pick?: CommandPick;
  /** The only values it takes. */
  choices?: readonly string[];
}

export interface CommandSpec {
  name: string;
  /** Placeholder for what follows the command, where it takes something. */
  args?: string;
  description: string;
  /** Set when only the dashboard can do it; other surfaces say so. */
  where?: "dashboard";
  /** It is about no one chat, so it may be sent where none is open (New chat). One without this is about the chat it is typed in. */
  noChat?: true;
  /** What follows the command, for a surface that asks for it as an option. */
  option?: CommandOption;
  /** Other names it answers to, registered as commands of their own where a surface keeps a list (Discord's slash commands). */
  aliases?: readonly string[];
  /** Names it answers to where it is typed, offered and registered nowhere. */
  also?: readonly string[];
}

const text = (name: string, description: string, required = false): CommandOption => ({ name, description, ...(required ? { required } : {}) });

/**
 * Every command a chat understands, once: the dashboard's composer, KOS for
 * Chrome and KOS for Mac offer these, the kernel runs them, and Discord
 * registers them as slash commands. A command added here is on every
 * surface; none keeps a list of its own.
 */
export const CHAT_COMMANDS: CommandSpec[] = [
  { name: "new", also: ["n"], args: "[title]", description: "start another chat", noChat: true, option: text("title", "what it is for") },
  { name: "chats", also: ["chat", "ls", "list"], description: "list your chats", noChat: true },
  { name: "switch", also: ["s", "go", "goto"], args: "<number|title>", description: "move to one", noChat: true, option: { name: "chat", description: "which one", required: true, pick: "chat" }, aliases: ["target"] },
  { name: "here", also: ["home"], description: "go back to this surface's own chat" },
  { name: "rename", also: ["title"], args: "<title>", description: "rename this chat", option: text("title", "the new title", true) },
  { name: "fork", also: ["copy"], args: "[title]", description: "copy this chat, history and all, and move to the copy", option: text("title", "what to call the copy") },
  { name: "archive", also: ["close", "done"], description: "close this chat" },
  { name: "retry", also: ["again"], description: "ask the last message again" },
  { name: "stop", also: ["cancel"], description: "stop the turn running here" },
  { name: "mode", args: "[ask|auto]", description: "show or set whether KOS asks before risky steps here", option: { name: "mode", description: "ask, or auto", choices: ["ask", "auto"] } },
  { name: "brief", also: ["instructions"], args: "[text]", description: "show or set this chat's standing instructions", option: text("text", "the instructions; - clears them") },
  { name: "agent", also: ["spawn"], args: "[title]", description: "start an agent in this project and move to it", option: text("title", "what it is for") },
  { name: "agents", description: "list this project's agents and what they are doing" },
  { name: "dispatch", also: ["delegate"], args: "<agent>: <task>", description: "hand a task to an agent", option: text("task", "<agent>: <task>", true) },
  { name: "project", args: "<name>", description: "stand up a project with its orchestrator", noChat: true, option: text("name", "the project's name", true) },
  { name: "inbox", also: ["pending"], description: "what is waiting on you, to approve or deny", noChat: true },
  { name: "approve", also: ["yes"], args: "[#]", description: "approve what this chat is waiting on", option: { name: "id", description: "which ask", pick: "approval" } },
  { name: "deny", also: ["no", "reject"], args: "[#]", description: "deny it", option: { name: "id", description: "which ask", pick: "approval" } },
  { name: "status", description: "what is running, and what is waiting on you", noChat: true },
  { name: "run", args: "<job>", description: "run a scheduled job now", noChat: true, option: { name: "job", description: "which job", required: true, pick: "job" } },
  { name: "halt", also: ["kill"], description: "halt KOS: nothing runs until /resume", noChat: true },
  { name: "resume", description: "let KOS run again after a halt", noChat: true },
  { name: "compact", also: ["summarise", "summarize"], description: "replace this chat's history with a summary of it" },
  { name: "clear", also: ["reset"], description: "forget this chat's history, keep the chat" },
  { name: "trust", description: "trust this chat again after it read text you did not write" },
  { name: "browsing", also: ["browse"], args: "[end]", description: "say what this chat's browsing grant covers, or end it" },
  { name: "tools", also: ["scope"], description: "choose which tools this chat may use" },
  { name: "btw", also: ["aside"], args: "<question>", description: "a side question about this chat, without adding to it", noChat: true, where: "dashboard" },
  { name: "export", also: ["download"], description: "download this chat as markdown", where: "dashboard" },
  { name: "files", also: ["workspace"], description: "open this project's files", noChat: true, where: "dashboard" },
  { name: "help", also: ["?"], description: "show these commands", noChat: true },
];

/**
 * The command some typed words begin with, by any name it answers to;
 * undefined for anything else, "/etc/hosts" too. The one reading of names:
 * the kernel runs a command by it, and a page that asks agrees with it.
 */
export function commandIn(words: string): CommandSpec | undefined {
  const name = /^\s*\/(\S+)/.exec(words)?.[1]?.toLowerCase();
  return name === undefined ? undefined : CHAT_COMMANDS.find((c) => c.name === name || c.aliases?.includes(name) || c.also?.includes(name));
}

/** What a command about a chat is refused with where none is open. */
export const NEEDS_CHAT = "Needs an open chat";

/** Whether typed words are a command about a chat, which New chat has none of: KOS runs no such thing for it. */
export function needsChat(words: string): boolean {
  const command = commandIn(words);
  return command !== undefined && !command.noChat;
}

export type ChatCommand =
  | { kind: "new"; title?: string }
  | { kind: "list" }
  | { kind: "switch"; target: string }
  | { kind: "here" }
  | { kind: "mode"; mode?: "ask" | "auto" }
  | { kind: "inbox" }
  | { kind: "run"; job: string }
  | { kind: "halt" }
  | { kind: "resume" }
  | { kind: "rename"; title: string }
  | { kind: "fork"; title?: string }
  | { kind: "archive" }
  | { kind: "retry" }
  | { kind: "stop" }
  | { kind: "brief"; text?: string }
  | { kind: "agent"; title?: string }
  | { kind: "agents" }
  | { kind: "dispatch"; target: string; task: string }
  | { kind: "project"; name: string }
  | { kind: "approve"; id?: number }
  | { kind: "deny"; id?: number }
  | { kind: "status" }
  | { kind: "compact" }
  | { kind: "clear" }
  | { kind: "trust" }
  | { kind: "browsing"; end?: true }
  | { kind: "tools" }
  | { kind: "btw"; question: string }
  | { kind: "export" }
  | { kind: "files" }
  | { kind: "help" };

/** "#12" or "12" as a pending action's number; anything else is nothing. */
function actionNumber(arg: string): number | undefined {
  const n = Number(arg.replace(/^#/, ""));
  return arg !== "" && Number.isInteger(n) && n > 0 ? n : undefined;
}

/**
 * Recognise a leading slash command. Anything else is a message for the agent,
 * including text that merely contains a slash.
 */
export function parseChatCommand(text: string): ChatCommand | null {
  const line = text.trim();
  if (!line.startsWith("/")) return null;

  const name = commandIn(line)?.name;
  if (!name) return null;
  const kind = name === "chats" ? "list" : (name as Exclude<ChatCommand["kind"], "list">);
  const arg = line.split(/\s+/).slice(1).join(" ");

  switch (kind) {
    case "new":
      return arg ? { kind: "new", title: arg } : { kind: "new" };
    case "fork":
      return arg ? { kind: "fork", title: arg } : { kind: "fork" };
    case "agent":
      return arg ? { kind: "agent", title: arg } : { kind: "agent" };
    case "brief":
      return arg ? { kind: "brief", text: arg } : { kind: "brief" };
    case "switch":
      return arg ? { kind: "switch", target: arg } : { kind: "help" };
    case "rename":
      return arg ? { kind: "rename", title: arg } : { kind: "help" };
    case "project":
      return arg ? { kind: "project", name: arg } : { kind: "help" };
    case "btw":
      return arg ? { kind: "btw", question: arg } : { kind: "help" };
    case "run":
      return arg ? { kind: "run", job: arg } : { kind: "help" };
    case "mode": {
      const mode = arg.toLowerCase();
      if (!mode) return { kind: "mode" };
      return mode === "ask" || mode === "auto" ? { kind: "mode", mode } : { kind: "help" };
    }
    case "dispatch": {
      // "<agent>: <task>": the colon is the seam, so a title may have spaces.
      const colon = arg.indexOf(":");
      const target = colon > 0 ? arg.slice(0, colon).trim() : "";
      const task = colon > 0 ? arg.slice(colon + 1).trim() : "";
      return target && task ? { kind: "dispatch", target, task } : { kind: "help" };
    }
    case "browsing": {
      const what = arg.toLowerCase();
      if (!what) return { kind: "browsing" };
      return what === "end" || what === "stop" ? { kind: "browsing", end: true } : { kind: "help" };
    }
    case "approve":
    case "deny": {
      const id = actionNumber(arg);
      return id === undefined ? { kind } : { kind, id };
    }
    default:
      return { kind };
  }
}

/** Every command name, longest first so /chats is not matched as /chat. */
export const COMMAND_NAMES: string[] = CHAT_COMMANDS.map((c) => c.name).sort(
  (a, b) => b.length - a.length,
);
