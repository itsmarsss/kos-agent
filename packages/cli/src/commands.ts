import { primarySessionId, unreadableNote, type Kernel } from "@kos/harness";

import { cronCommand, type TemplateHost } from "./crontemplate.js";

/**
 * CLI command dispatch, kept separate from IO so it is testable. Each command
 * takes the booted kernel and returns text to print. The REPL maps slash
 * commands (e.g. /status) to the same dispatch; argv subcommands use it too.
 */

export interface ParsedArgs {
  command: string;
  rest: string[];
  flags: Record<string, string | boolean>;
}

export function parseArgs(argv: string[]): ParsedArgs {
  const flags: Record<string, string | boolean> = {};
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(a);
    }
  }
  return { command: positional[0] ?? "chat", rest: positional.slice(1), flags };
}

const HELP = `kos commands:
  start [--foreground] multi-modal host (API + cron + Discord if configured)
  stop                 stop the background host
  restart              stop then start; run pnpm build first to pick up code changes
  service <install|uninstall|status>  run the host as a launchd agent (macOS)
  chat                 REPL (attaches to host if running; default)
  once <message>       one message (via host if running)
  status               crons, queue, kill switch, pending, host info
  approvals | approve | deny | halt | resume
  crons | snapshot | clear | memory | pages
  cron template <id> [show | preview [file.json] | set <file.json> | trust on|off | clear]  a job's fixed post, filled from its rows
  doctor               preflight checks
  secrets <init|status|unlock|list|add|rm|rotate|export|wipe>  the encrypted vault (kos secrets help)
  eval memory [--agent] | recall | dream | observe  score a memory job on its golden set; --agent runs kos.memory itself; recall scores what a turn is given
  memory backfill --from <day> --to <day> [--dry-run] [--chat <id>] [--batches <n>]  log and read turns memory never got
  memory-mcp --token <caller token>  KOS memory as an MCP server for another agent, within that caller's grant
  serve                alias: host in foreground (API; Discord optional)
  discord              alias: host in foreground, require Discord
  help

Flags:
  --workspace <path>   workspace (default ~/kos-workspace or KOS_WORKSPACE)
  --host <addr>        host bind (default 127.0.0.1)
  --port <n>           host port (default 4317 or KOS_PORT)
  --sites-port <n>     port for serving built sites (default port+1, 0 off)
  --foreground / --fg  keep host in this terminal
  --no-discord         start host without Discord
  --discord            require Discord credentials

Typical flow:
  kos start            # background host + Discord if .env set
  kos                  # attach REPL (same session as Discord DMs)
  kos restart          # after changing config or rebuilding
  kos stop

Chat needs ANTHROPIC_API_KEY or OPENAI_API_KEY in .env.
  module install <git url | folder> [--name x] | update <name> [--yes <word>] | remove <name> | list
  skill install <git url | folder> [--name x] | update <name> [--yes <word>] | remove <name> | list
  files tidy [--yes]   move projects' files written loose at the workspace root into their folders, after asking
  mcp add <name> (--command "<cmd args>" [--outside] | --url <url> [--token]) [--risk safe] | add --json '<config>'
  mcp list | enable <name> | disable <name> | remove <name>
  connections [list] | client google <file> | client microsoft <id> | add google [label] | add microsoft personal|work [label]
  connections reconnect|cancel|on|off|primary|remove <account> | rename <account> <label> | color <account> <colour>
                       your Google and Microsoft accounts (mail, calendar, files), read-only
  sessions [list] | revoke <id> | revoke-all
                       browsers kept signed in to the dashboard with its token`;

export function statusLine(kernel: Kernel): string {
  const crons = kernel.crons.list().length;
  const pending = kernel.approvals.pending().length;
  // The routing table is picked from whichever API keys are present, so a
  // workspace with one provider gets a different agent from the default and
  // nothing said which one was answering.
  const reasoning = kernel.routes()?.["reasoning"];
  return [
    `kill switch: ${kernel.killSwitch.halted ? "HALTED" : "running"}`,
    `queue depth: ${kernel.queue.depth}`,
    `crons: ${crons}`,
    `pending approvals: ${pending}`,
    `projects: ${kernel.manifest.list().length}`,
    `pages: ${kernel.pages.list().length}`,
    ...(reasoning ? [`model: ${reasoning.model}`] : []),
  ].join(" | ");
}

/** A local kernel's jobs, for `kos cron template`. */
function kernelTemplates(kernel: Kernel): TemplateHost {
  return {
    job: async (id) => {
      const job = kernel.crons.get(id);
      return job ? { name: job.name, postTemplate: job.postTemplate ?? null } : undefined;
    },
    set: async (id, template) => {
      await kernel.setPostTemplate(id, template);
    },
    preview: async (id, template) => kernel.previewPost(id, template),
  };
}

/** Run a non-chat command. Returns text to print, or null for unknown. */
export async function runCommand(
  kernel: Kernel,
  command: string,
  rest: string[],
): Promise<string> {
  switch (command) {
    case "help":
      return HELP;

    case "status":
      return statusLine(kernel);

    case "approvals": {
      const pending = kernel.approvals.pending();
      if (pending.length === 0) return "no pending approvals";
      return pending
        .map((p) => `#${p.id} ${p.tool} ${p.args} (${p.reason ?? ""})`)
        .join("\n");
    }

    case "approve": {
      const id = Number(rest[0]);
      if (!Number.isInteger(id)) return "usage: approve <id>";
      const res = await kernel.approve(id, undefined, { surface: "cli" });
      return res.reply ?? res.message;
    }

    case "deny": {
      const id = Number(rest[0]);
      if (!Number.isInteger(id)) return "usage: deny <id>";
      const res = await kernel.deny(id, undefined, { surface: "cli" });
      return res.reply ?? res.message;
    }

    case "halt":
      kernel.killSwitch.halt();
      return "kill switch engaged; crons and self-prompts halted";

    case "resume":
      kernel.killSwitch.resume();
      return "kill switch released";

    case "crons": {
      const jobs = kernel.crons.list();
      if (jobs.length === 0) return "no scheduled jobs";
      return jobs
        .map((j) => `#${j.id} ${j.name} [${j.schedule}] ${j.type} ${j.enabled ? "" : "(disabled)"}`)
        .join("\n");
    }

    case "cron":
      return cronCommand(kernelTemplates(kernel), rest);

    case "snapshot": {
      await kernel.backup.ensureRepo();
      const { sha, skipped } = await kernel.backup.take(rest.join(" ") || undefined);
      const said = sha ? `snapshot ${sha.slice(0, 10)}` : "nothing to snapshot";
      return skipped.length > 0 ? `${said}; ${unreadableNote(skipped)}` : said;
    }

    case "clear": {
      const sessionId = rest[0] ?? primarySessionId(kernel.profile.ownerId);
      try {
        kernel.clearSession(sessionId);
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
      return `cleared session ${sessionId}`;
    }

    case "memory": {
      const facts = kernel.facts.all(kernel.profile.ownerId).slice(0, 20);
      if (facts.length === 0) return "no durable facts yet";
      return facts.map((f) => `(${f.kind}) ${f.key}: ${f.value}`).join("\n");
    }

    case "pages": {
      const list = kernel.pages.list();
      if (list.length === 0) return "no pages";
      return list
        .map((p) => `${p.id} [${p.projectSlug}] ${p.title}`)
        .join("\n");
    }

    default:
      return `unknown command: ${command}\n${HELP}`;
  }
}

/** Commands that do not require a model (usable without an API key). */
export const OFFLINE_COMMANDS = new Set([
  "help",
  "status",
  "approvals",
  "approve",
  "deny",
  "halt",
  "resume",
  "crons",
  "cron",
  "snapshot",
  "clear",
  "memory",
  "pages",
  "doctor",
]);
