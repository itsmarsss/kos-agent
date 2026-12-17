import { readdirSync } from "node:fs";
import { join, relative } from "node:path";

import { decodeRefId, MENTION_SOURCE, mentionIdOf, PLAIN_ID_SOURCE, writeRef } from "@kos/shared";

import type { Workspace } from "../store/workspace.js";

/**
 * Things the owner can point at with @.
 *
 * One list across every kind, because when you are mid-sentence you know what
 * you mean, not which tab it lives under. The reference that goes into the
 * message is unambiguous (`@project:budget_tracker`) so the agent never has to
 * guess which of several similarly named things was meant.
 */

export type MentionKind =
  | "project"
  | "page"
  | "file"
  | "schedule"
  | "chat"
  | "site"
  /** A blob, by name: the role under blobs/. */
  | "blob"
  /** A coding sub-agent, by id. */
  | "build"
  | "tab"
  /** A Discord channel, by name; written `#<name>`, as on Discord. */
  | "channel"
  /** An approval, by its number; opens it on the dashboard, waiting or decided. */
  | "approval"
  /** A run, by its number; opens it in Runs, its steps and what went wrong. */
  | "run";

export interface Mention {
  kind: MentionKind;
  /** Stable identifier: slug, page id, workspace-relative path, or job name. */
  id: string;
  /** What the owner sees in the list. */
  label: string;
  /** Secondary line, when there is something worth saying. */
  hint?: string;
  /** Where the thing is outside the dashboard, when that is where it opens: a channel, on Discord. */
  url?: string;
}

export interface MentionSources {
  projects: { slug: string; name: string; type: string }[];
  pages: { id: string; title: string; projectSlug: string | null }[];
  crons: { id: number; name: string; schedule: string }[];
  workspace: Workspace;
  /** Conversations, so the palette can jump straight to one. */
  chats?: { id: string; title: string; projectSlug?: string | null }[];
  /** Built sites, addressed as project/name. */
  sites?: { project: string; name: string; path: string }[];
  /**
   * Coding sub-agents, running or recently finished. Addressed by id because
   * two builds in the same folder are different agents.
   */
  builds?: { id: number; dir: string; status: string }[];
  /** Blobs, by name, with what each is for. */
  roles?: { name: string; description: string }[];
  /**
   * The browser's open tabs, so the owner can point an agent at a page
   * they or another agent have open. Named by the page; `owner` is whose
   * it is, already in words.
   */
  tabs?: { id: string; title: string; url: string; owner?: string }[];
  /** The Discord server's text channels, each with whose home it is, in words. */
  channels?: { name: string; category?: string; bound?: string; home?: string; url?: string }[];
  /** Approvals still waiting, each said in words. */
  approvals?: { id: number; summary: string }[];
}

/** A tab's name in a list: its title, else its host, else blank. */
export function tabLabel(tab: { title: string; url: string }): string {
  // Chrome titles a blank page "about:blank"; the owner would not.
  if (!tab.url || tab.url === "about:blank") return "blank tab";
  if (tab.title.trim()) return tab.title.trim();
  try {
    return new URL(tab.url).host || tab.url;
  } catch {
    return tab.url;
  }
}

/**
 * Machinery rather than the owner's work.
 *
 * Anything hidden is already skipped, which covers .git, .venv and the rest.
 * These are the ones that are not hidden and would otherwise bury a picker in
 * thousands of files nobody is looking for: a Python venv alone is enough.
 */
const SKIP = new Set([
  "node_modules",
  "__pycache__",
  "site-packages",
  "venv",
  "env",
  "dist",
  "build",
  "target",
  "vendor",
  "coverage",
  "out",
]);
const MAX_FILES = 400;

/**
 * Walk the workspace for files worth naming. Bounded rather than exhaustive: a
 * picker is for reaching something you already have in mind, and a workspace
 * with a large project in it should not make typing @ slow.
 */
/**
 * Folders, for anything that asks the owner to name one.
 *
 * Starting a coding agent needs a folder, and a free-text box gives no idea
 * what is already there or what the paths look like. Same walk as the file
 * index, collecting the directories rather than what is in them.
 */
export function walkFolders(workspace: Workspace, limit = MAX_FILES): string[] {
  const out: string[] = [];
  const root = workspace.root;

  const walk = (dir: string, depth: number): void => {
    if (out.length >= limit || depth > 5) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= limit) return;
      if (entry.name.startsWith(".")) continue;
      if (!entry.isDirectory()) continue;
      if (SKIP.has(entry.name)) continue;
      const full = join(dir, entry.name);
      out.push(relative(root, full));
      walk(full, depth + 1);
    }
  };

  walk(root, 0);
  return out.sort();
}

export function walkFiles(workspace: Workspace, limit = MAX_FILES): string[] {
  const out: string[] = [];
  const root = workspace.root;

  const walk = (dir: string, depth: number): void => {
    if (out.length >= limit || depth > 6) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= limit) return;
      // Hidden first: dotfiles and dot-directories are never what someone is
      // reaching for with @, and .venv would swamp everything else.
      if (entry.name.startsWith(".")) continue;
      if (entry.isDirectory() && SKIP.has(entry.name)) continue;
      if (/\.egg-info$/.test(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full, depth + 1);
      else if (entry.isFile()) out.push(relative(root, full));
    }
  };

  walk(root, 0);
  return out;
}

function score(text: string, query: string): number {
  const haystack = text.toLowerCase();
  if (!query) return 1;
  const index = haystack.indexOf(query);
  if (index < 0) return 0;
  // Earlier is better, and a prefix match beats one buried in the middle.
  return index === 0 ? 3 : 2 - Math.min(1, index / haystack.length);
}

export function findMentions(
  sources: MentionSources,
  query: string,
  limit = 12,
  /** Narrow to one kind, as when the owner has typed `@file:`. */
  kind?: MentionKind,
  /**
   * The project the owner is working in. Its own things come first: asked
   * from inside a project, "@file:plan" means that project's plan before
   * anyone else's.
   */
  project?: string,
): Mention[] {
  const q = query.trim().toLowerCase();
  // Each entry says whose it is, so the project asked for can be put first.
  const all: (Mention & { of?: string })[] = [
    ...sources.projects.map((p) => ({
      kind: "project" as const,
      id: p.slug,
      label: p.name,
      hint: p.type,
      of: p.slug,
    })),
    ...sources.pages.map((p) => ({
      kind: "page" as const,
      id: p.id,
      label: p.title,
      ...(p.projectSlug ? { hint: p.projectSlug, of: p.projectSlug } : { hint: "workspace" }),
    })),
    // By id, so a reference outlives a rename; the name is the label.
    ...sources.crons.map((c) => ({
      kind: "schedule" as const,
      id: String(c.id),
      label: c.name,
      hint: c.schedule,
    })),
    ...(sources.chats ?? []).map((c) => ({
      kind: "chat" as const,
      id: c.id,
      label: c.title,
      ...(c.projectSlug ? { of: c.projectSlug } : {}),
    })),
    ...(sources.roles ?? []).map((r) => ({
      kind: "blob" as const,
      id: r.name,
      label: r.name,
      hint: r.description,
    })),
    ...(sources.builds ?? []).map((a) => ({
      kind: "build" as const,
      id: String(a.id),
      label: a.dir,
      hint: a.status,
    })),
    ...(sources.sites ?? []).map((s) => ({
      kind: "site" as const,
      id: `${s.project}/${s.name}`,
      label: s.name,
      hint: s.project,
      of: s.project,
    })),
    ...(sources.tabs ?? []).map((t) => ({
      kind: "tab" as const,
      id: t.id,
      label: tabLabel(t),
      hint: [t.owner, t.url !== "about:blank" ? t.url : ""].filter(Boolean).join(" · "),
    })),
    ...(sources.approvals ?? []).map((a) => ({
      kind: "approval" as const,
      id: String(a.id),
      label: `#${a.id} ${a.summary}`,
      hint: "waiting on you",
    })),
    ...(sources.channels ?? []).map((c) => {
      const hint = [c.category, c.home ? `home of ${c.home}` : ""].filter(Boolean).join(" · ");
      return {
        kind: "channel" as const,
        id: c.name,
        label: `#${c.name}`,
        ...(hint ? { hint } : {}),
        ...(c.url ? { url: c.url } : {}),
        ...(c.bound?.startsWith("project:") ? { of: c.bound.slice("project:".length) } : {}),
      };
    }),
    ...walkFiles(sources.workspace).map((path) => ({
      kind: "file" as const,
      id: path,
      label: path,
      ...(path.startsWith("projects/") ? { of: path.split("/")[1] } : {}),
    })),
  ];

  const own = (m: { of?: string }): number => (project !== undefined && m.of === project ? 1 : 0);
  return all
    .filter((m) => kind === undefined || m.kind === kind)
    .map((m) => ({ m, s: Math.max(score(m.label, q), score(m.id, q)) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => own(b.m) - own(a.m) || b.s - a.s || a.m.label.length - b.m.label.length)
    .slice(0, limit)
    .map(({ m: { of: _of, ...m } }) => m);
}

/** A reference as it appears in a message: `@project:budget_tracker`. */
export function mentionToken(mention: Mention): string {
  return writeMention(mention.kind, mention.id);
}

/**
 * Write a reference to something, bracketing the id when it needs it
 * (@kos/shared's writeRef says how, and why).
 */
export function writeMention(kind: MentionKind, id: string): string {
  // A channel is written as Discord writes it.
  if (kind === "channel") return `#${id}`;
  return writeRef(kind, id);
}

/** A mention as @kos/shared writes one (MENTION_SOURCE says why its id is shaped so, and its groups). */
const TOKEN = new RegExp(MENTION_SOURCE, "g");

/** The rest of a plain id carried on to the next line, as a pasted path wraps: one line break, then id characters. */
const WRAPPED = new RegExp(String.raw`^\r?\n(${PLAIN_ID_SOURCE})`);

/** A reference in a message: its kind, the id it names, and other readings of what was written, for a file not found. */
export interface ParsedMention {
  kind: MentionKind;
  id: string;
  /**
   * What else the words may have meant, most likely first: the id as written
   * when decoding changed it (a file named "a%20b.pdf"), the path carried on
   * past a line break, a bracketed id's line break read as a space or as
   * nothing. Only a file is looked up by them.
   */
  alts?: string[];
}

/**
 * Pull the references out of a message.
 *
 * Returned in the order written and deduped, so a message naming the same file
 * twice does not have it resolved and attached twice.
 */
export function parseMentions(text: string): ParsedMention[] {
  const out: ParsedMention[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(TOKEN)) {
    const id = mentionIdOf(match);
    if (!id) continue;
    const key = `${match[1]}:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const alts = readingsOf(match, text);
    out.push({ kind: (match[1] === "agent" ? "blob" : match[1]) as MentionKind, id, ...(alts.length ? { alts } : {}) });
  }
  return out;
}

/** The other readings of a reference's id, as ParsedMention.alts has them. */
function readingsOf(match: RegExpMatchArray, text: string): string[] {
  const written = match[2] ?? match[3] ?? "";
  const id = decodeRefId(written);
  const out: string[] = [written];
  if (match[3] !== undefined) {
    const more = WRAPPED.exec(text.slice((match.index ?? 0) + match[0].length))?.[1];
    if (more) out.push(id + decodeRefId(more), written + more);
  } else if (/[\r\n]/.test(id)) {
    out.push(id.replace(/\s*\r?\n\s*/g, " "), id.replace(/\s*\r?\n\s*/g, ""));
  }
  return [...new Set(out)].filter((alt) => alt !== id);
}
