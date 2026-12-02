import { readFileSync } from "node:fs";

import type { PostTemplateWire } from "@kos/client";

/**
 * `kos cron template`: a job's fixed post, read, previewed, set from a JSON
 * file or cleared, on the host or a local kernel alike. The same owner-only
 * path as the dashboard's: the host checks the template against the job's
 * own rows before it keeps it.
 */

/** What the command needs of wherever the jobs live. */
export interface TemplateHost {
  /** The job's name and stored template; undefined when there is no such job. */
  job(id: number): Promise<{ name: string; postTemplate: PostTemplateWire | null } | undefined>;
  set(id: number, template: PostTemplateWire | null): Promise<void>;
  preview(id: number, template?: PostTemplateWire): Promise<{ text: string; to: string }>;
}

export const CRON_TEMPLATE_USAGE = `usage: kos cron template <job id> [show | preview [file.json] | set <file.json> | clear]
  file.json is {"text": "... {column} ...", "query": "SELECT column FROM <project>_table", "to": "discord:channel:<id>", "fieldMax": 200}`;

/** A template file as given: JSON, its keys checked by the host. */
function readTemplate(path: string, read: (path: string) => string): PostTemplateWire {
  try {
    return JSON.parse(read(path)) as PostTemplateWire;
  } catch (err) {
    throw new Error(`${path} is not a JSON template: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** A stored template as the owner reads it: where, from what, then the words. */
function shown(id: number, name: string, template: PostTemplateWire | null): string {
  if (!template) return `#${id} ${name} has no fixed post`;
  return [
    `#${id} ${name} posts to ${template.to}`,
    `query: ${template.query}`,
    `each value cut at ${template.fieldMax ?? 200} characters`,
    "---",
    template.text,
  ].join("\n");
}

/** Run `kos cron <rest>`; only `template` is a cron subcommand today. */
export async function cronCommand(host: TemplateHost, rest: string[], read: (path: string) => string = (path) => readFileSync(path, "utf8")): Promise<string> {
  const [sub, rawId, action = "show", file] = rest;
  const id = Number(rawId);
  if (sub !== "template" || !Number.isInteger(id)) return CRON_TEMPLATE_USAGE;
  const job = await host.job(id);
  if (!job) return `no such job: ${id}`;
  switch (action) {
    case "show":
      return shown(id, job.name, job.postTemplate);
    case "preview": {
      const post = await host.preview(id, file ? readTemplate(file, read) : undefined);
      return `to ${post.to}:\n${post.text}`;
    }
    case "set": {
      if (!file) return CRON_TEMPLATE_USAGE;
      const template = readTemplate(file, read);
      await host.set(id, template);
      const done = `set the fixed post of #${id} ${job.name}`;
      try {
        const post = await host.preview(id);
        return `${done}. As it would go now, to ${post.to}:\n${post.text}`;
      } catch (err) {
        return `${done}. No preview now: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    case "clear":
      await host.set(id, null);
      return `cleared the fixed post of #${id} ${job.name}`;
    default:
      return CRON_TEMPLATE_USAGE;
  }
}
