import type { ServerReach } from "../tools/mcp.js";
import { MAINTENANCE } from "./caretaker.js";

/**
 * What an orchestrator is told of the reach of the chats it starts, live
 * each turn, and that it is to be used rather than spoken of. The root and a
 * project's orchestrator hold few tools on purpose: asked about a server the
 * owner had connected, the root said it had no way to reach it.
 *
 * KOS's own words and the names of tools: never what a server says of itself.
 * A server picks its tools' names, though, and this note taints no turn. They
 * come in letters, digits and _ alone (mcpToolName); a long one is only
 * counted, and so are all of a server whose words are outside text. The names
 * of servers in mcp.json are cut to plain ones too, a project that is no slug
 * is only counted, and so is a server the owner has not said yes to.
 */

/** What a tool of KOS's own lets a chat do, in the owner's words. */
const OWN: readonly (readonly [tool: string, does: string])[] = [
  ["files.read", "files"],
  ["browser.visit", "the web"],
  ["python.run", "code"],
  ["shell.run", "programs"],
  ["skills.run", "the skills listed"],
];

/** The servers named, the tools named for each, and the longest name shown: enough to say what each is for. */
const SERVERS_NAMED = 20;
const TOOLS_NAMED = 8;
const NAME_MAX = 40;
const PROJECTS_NAMED = 20;

const SERVERS = "Settings > Extensions > MCP servers";

/** A name of the config's, on one line: letters of any script, digits and a few marks. */
const plain = (name: string): string => [...name.replace(/[^\p{L}\p{M}\p{N}._-]+/gu, " ").trim()].slice(0, NAME_MAX).join("") || "unnamed";

/** A project's slug, as KOS makes them. */
const SLUG = /^[a-z0-9][a-z0-9_-]{0,62}$/;

/** Where a server's tools are, for one kept to some projects: each by its whole slug, or only counted. */
function keptTo(projects: readonly string[]): string {
  const named = projects.filter((p) => SLUG.test(p)).slice(0, TOOLS_NAMED);
  const more = projects.length - named.length;
  const others = more ? `${more} ${named.length ? "more" : `project${more === 1 ? "" : "s"}`}` : "";
  return ` (only through ${[named.map((p) => `@project:${p}`).join(", "), others].filter(Boolean).join(" and ")})`;
}

/** What reads or changes tables alone: a chat with no project that may not build one has no use for it. */
export const TABLE_TOOLS = ["sql", "export.query", "systems.migrate"] as const;

/**
 * What a schedule's run with no project is told as it starts: whose the
 * tables are, so it hands the work over rather than trying each. The
 * active projects by slug alone, as its prompt lists them, and the rest
 * counted; no table is named.
 */
export function noTablesNote(projects: readonly { slug: string; status: string }[]): string {
  const theirs = projects.filter((p) => p.slug !== MAINTENANCE.slug);
  const named = theirs.filter((p) => p.status === "active" && SLUG.test(p.slug)).slice(0, PROJECTS_NAMED);
  const more = theirs.length - named.length;
  return [
    "## Not this run's to read",
    "This run belongs to no project, so no table is its to read or write, whatever its task or a memory names. A table belongs to the project its name starts with:",
    ...named.map(({ slug }) => `- ${slug}_... @project:${slug}`),
    ...(more ? [`- and ${more} more project${more === 1 ? "" : "s"}, each the same way`] : []),
    "For anything in one, hand the work over at once with chats.handoff to that project, saying what to do with the answer: it does not come back within this run. Any other table, the schema and KOS's log are @project:maintenance's.",
  ].join("\n");
}

/** The same for a chat that stands at the root (Main): its prompt lists the projects, and an answer comes back to it. */
export const ROOT_TABLES_NOTE =
  "No table is this chat's to read or write. Give anything about a project's data to that project with chats.handoff to @project:<slug>, building the tables of one you have just made included; the schema and KOS's log are @project:maintenance's.";

/** Each server by its name; one that reads as another before it is numbered. */
function namedApart(servers: readonly ServerReach[]): string[] {
  const seen = new Map<string, number>();
  return servers.map((s) => {
    const name = plain(s.name);
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name} (${n})`;
  });
}

function standing(server: ServerReach & { state: Exclude<ServerReach["state"], "asking"> }): string {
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
  }
}

/** The note, for the root or for one project, whose chats reach only the servers that are for it or for all. */
export function chatsReachNote(options: { has: (tool: string) => boolean; servers: readonly ServerReach[]; project?: string }): string {
  const { has, project } = options;
  const servers = options.servers.filter((s) => project === undefined || !s.projects?.length || s.projects.includes(project));
  const answered = servers.flatMap((s) => (s.state === "asking" ? [] : [{ ...s, state: s.state }]));
  const asking = servers.length - answered.length;
  const more = answered.length - SERVERS_NAMED;
  const names = namedApart(answered);
  const only = (s: ServerReach): string => (project === undefined && s.projects?.length ? keptTo(s.projects) : "");
  const own = OWN.filter(([tool]) => has(tool)).map(([, does]) => does);
  return [
    "## What you reach through your chats",
    `Work you give a chat can use ${[...own, "the owner's connected servers"].join(", ")}.`,
    ...(answered.length ? ["Servers:", ...answered.slice(0, SERVERS_NAMED).map((s, i) => `- ${names[i]}${only(s)}: ${standing(s)}`)] : ["No server is connected."]),
    ...(more > 0 ? [`- and ${more} more, in ${SERVERS}`] : []),
    ...(asking ? [`- ${asking} more wait${asking === 1 ? "s" : ""} for the owner's yes in the Inbox`] : []),
    "This is your own reach. Asked for something you have no tool for and a chat does, or whether you can, give it to a chat at once: one used for the same thing before when chats.list shows it, else a new one. With quick: true its reply comes back to you, and you answer from it as your own work. Never say that you cannot before a chat has tried, nor give your own lack of access or tools as the reason, and say nothing of how chats and tools work unless they ask.",
    "Say what happened, no better than it was. It is done only when the reply says so: if it failed, was refused or did only part, say that and why. Still running, or waiting for the owner's yes: say so. Where what it found comes from a page, a mail or a server and that matters, say which.",
    `A true no is said plainly, with the one thing to do when there is one: a server down or waiting above; one not named here, which is not connected or is switched off (add it or switch it on in ${SERVERS}); a chat kept to fewer tools; or something none of this can do.`,
  ].join("\n");
}
