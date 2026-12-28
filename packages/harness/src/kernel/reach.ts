import type { ServerReach } from "../tools/mcp.js";

/**
 * What an orchestrator is told of the reach of the chats it starts, live
 * each turn, and that it is to be used rather than spoken of. The root and a
 * project's orchestrator hold few tools on purpose: asked about a server the
 * owner had connected, the root said it had no way to reach it.
 *
 * KOS's own words and the names of tools: never what a server says of itself.
 * A server picks its tools' names, though, and this note taints no turn. They
 * come in letters, digits and _ alone (mcpToolName); a long one is only
 * counted, and so are all of a server whose words are outside text.
 */

/** What a tool of KOS's own lets a chat do, in the owner's words. */
const OWN: readonly (readonly [tool: string, does: string])[] = [
  ["files.read", "files"],
  ["browser.visit", "the web"],
  ["python.run", "code"],
  ["shell.run", "programs"],
  ["skills.run", "the skills listed"],
];

/** The tools named for a server, at most, and the longest name shown: enough to say what it is for. */
const TOOLS_NAMED = 8;
const NAME_MAX = 40;

const SERVERS = "Settings > Extensions > MCP servers";

function standing(server: ServerReach): string {
  switch (server.state) {
    case "up": {
      const count = server.tools.length;
      const named = server.outside ? [] : server.tools.filter((t) => t.length <= NAME_MAX).slice(0, TOOLS_NAMED);
      if (!named.length) return `connected; ${count || "no"} tool${count === 1 ? "" : "s"}`;
      return `connected; ${named.join(", ")}${count > named.length ? ` and ${count - named.length} more` : ""}`;
    }
    case "starting":
      return "starting; try it";
    case "down":
      return `down, KOS keeps trying; why is in ${SERVERS}`;
    case "locked":
      return "waiting for the vault; the owner opens it in Settings > Permissions > Secrets";
    case "asking":
      return "waiting for the owner's yes to it in the Inbox";
  }
}

/** The note, for the root or for one project, whose chats reach only the servers that are for it or for all. */
export function chatsReachNote(options: { has: (tool: string) => boolean; servers: readonly ServerReach[]; project?: string }): string {
  const { has, project } = options;
  const servers = options.servers.filter((s) => project === undefined || !s.projects?.length || s.projects.includes(project));
  const only = (s: ServerReach): string => (project === undefined && s.projects?.length ? ` (only through ${s.projects.map((p) => `@project:${p}`).join(", ")})` : "");
  const own = OWN.filter(([tool]) => has(tool)).map(([, does]) => does);
  return [
    "## What you reach through your chats",
    `Work you give a chat can use ${[...own, "the owner's connected servers"].join(", ")}.`,
    ...(servers.length ? ["Servers:", ...servers.map((s) => `- ${s.name}${only(s)}: ${standing(s)}`)] : ["No server is connected."]),
    `This is your own reach. Asked for something you have no tool for and they do, or whether you can, give it to a chat at once: one used for the same thing before when chats.list shows it, else a new one. With quick: true its reply comes back to you, and your answer is what it found or did, as your own.`,
    `Never tell the owner that you have no access or no tool, that you cannot do it directly, or that you are passing it on, and say nothing of chats, tools or how you did it, unless they ask how it works.`,
    `Out of reach is only what is down or waiting above, or a server not named here, which is not connected or is switched off: say so plainly, with the one thing to do (add it or switch it on in ${SERVERS}).`,
  ].join("\n");
}
