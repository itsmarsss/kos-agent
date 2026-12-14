/**
 * References, as links, for a surface that cannot draw a chip.
 *
 * The dashboard renders `@page:book_crm_home` and `@schedule:[Email Amy
 * Reminder]` as chips that open the thing. Discord shows the raw token,
 * which reads as a typo. A bot may send masked links, so each token becomes
 * one, pointing at the same place the chip would: the dashboard route for
 * that kind. Without a base URL the token is still tidied to its name.
 *
 * The pattern is the dashboard's own, so the two agree on what a reference
 * is. Code is left alone: a token inside backticks is being quoted, not used.
 */

import { mentionIdOf, mentionSource, pathsIn, refLabel } from "@kos/shared";

const MENTION = new RegExp(mentionSource(["project", "page", "file", "schedule", "chat", "site", "blob", "agent", "approval"]), "g");

/** Fenced blocks and inline code, which are not rewritten. */
const CODE = /(```[\s\S]*?```|`[^`\n]*`)/g;

/** The text with `rewrite` applied to every part that is not code; code is quoted, not used. */
export function outsideCode(text: string, rewrite: (part: string) => string): string {
  return text
    .split(CODE)
    .map((part, i) => (i % 2 === 1 ? part : rewrite(part)))
    .join("");
}

/** What Discord reads as markup: emphasis, code, quotes, headers, masked links, mentions. */
const MARKUP = /[\\*_~`|>#@[\]()<]/g;

/**
 * Words a model wrote, with Discord's markup made literal: no bold, no
 * header, no masked link that reads as one thing and opens another, no
 * mention. For a line the owner decides on, where the model's account of a
 * step must read as exactly what it says.
 */
export function literal(text: string): string {
  return text.replace(MARKUP, "\\$&");
}

/** What a link's words cannot hold as themselves: literal's markup but the underscore, which inside a name ("book_crm_home") styles nothing. */
const LABEL_MARKUP = /[\\*~`|>#@[\]()<]/g;

/** A name as a link's words: one line, no format characters, its markup made literal, so it reads as the name and nothing else. */
export function linkLabel(name: string): string {
  return refLabel(name).replace(LABEL_MARKUP, "\\$&");
}

/**
 * literal, leaving the references and workspace paths in the words as they
 * are, so a step line still links what it names once the markup is made
 * literal around them. A path stays as written, escapes and all: decoded
 * here, a steered "uploads/a%5Bx%5D%28https%3A..." would become live markup.
 */
export function literalWords(text: string): string {
  const gap = (part: string): string =>
    pathsIn(part)
      .map((run) => (run.path ? run.text : literal(run.text)))
      .join("");
  let out = "";
  let at = 0;
  for (const m of text.matchAll(MENTION)) {
    out += gap(text.slice(at, m.index)) + m[0];
    at = (m.index ?? 0) + m[0].length;
  }
  return out + gap(text.slice(at));
}

/** Where a reference goes on the dashboard, mirroring the chip's own href. */
export function mentionRoute(kind: string, id: string): string {
  // Parentheses too, which encodeURIComponent leaves: an unbalanced one in a name would end a masked link early.
  const enc = (part: string): string => encodeURIComponent(part).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"));
  switch (kind) {
    case "page":
      return `#/page/${enc(id)}`;
    case "file":
      return `#/files/${enc(id)}`;
    case "schedule":
      return `#/schedule/${enc(id)}`;
    case "chat":
      return `#/chats/${enc(id)}`;
    case "blob":
    case "agent":
      return `#/blobs/${enc(id)}`;
    case "build":
      return `#/builds/${enc(id)}`;
    case "approval":
      return `#/inbox/${enc(id)}`;
    case "site":
      return `#/files/${enc(`projects/${id.replace("/", "/sites/")}`)}`;
    case "project":
      return `#/project/${enc(id)}`;
    default:
      return "#/projects";
  }
}

/**
 * The text with every reference tidied to its name and nothing more, for a
 * place that renders no markdown at all: an embed's title or footer, where
 * a masked link would show as its own brackets.
 */
export function plainMentions(text: string): string {
  return outsideCode(text, (part) => part.replace(MENTION, (...m: (string | undefined)[]) => refLabel(mentionIdOf(m))));
}

/**
 * The text with every workspace path turned into a link to the file on the
 * dashboard, for a step line ("Read blobs/verity/blob.md") so the file it
 * names can be opened from where the step is read. The decoded name is the
 * label (linkLabel); the route is built from it, encoded.
 */
export function linkPaths(text: string, dashboardUrl?: string): string {
  const base = dashboardUrl?.replace(/\/+$/, "");
  if (!base) return text;
  return outsideCode(text, (part) =>
    pathsIn(part)
      .map((run) => (run.path ? `[${linkLabel(run.path)}](<${base}/${mentionRoute("file", run.path)}>)` : run.text))
      .join(""),
  );
}

/** What to call a reference on a surface that cannot look it up: a title for an id, when known. */
export type LabelOf = (kind: string, id: string) => string | undefined;

/** The text with every reference turned into a link, or a plain name when there is nowhere to link to. */
export function linkMentions(text: string, dashboardUrl?: string, labelOf?: LabelOf): string {
  const base = dashboardUrl?.replace(/\/+$/, "");
  return outsideCode(text, (part) =>
    part.replace(MENTION, (...m: (string | undefined)[]) => {
      const kind = m[1] ?? "";
      const id = mentionIdOf(m);
      // A chat's id or a job's number is no name for a link; the kernel's
      // label for it is. As linkLabel has it: a decoded id can hold
      // brackets, a link, a mention or a line break.
      const label = linkLabel(labelOf?.(kind, id) ?? id);
      return base ? `[${label}](${base}/${mentionRoute(kind, id)})` : `**${label}**`;
    }),
  );
}
