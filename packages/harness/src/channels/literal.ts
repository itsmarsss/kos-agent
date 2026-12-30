import type { OutboundMessage } from "./types.js";

/**
 * A literal message (OutboundMessage.literal) as each surface shows it: every
 * character as it is, whatever text from outside is in it. Nothing in it is
 * markup, a mention or an address; its button is the one link.
 */

/** What Discord reads as markup anywhere in a line. */
const MARKUP = /[\\*_~`|<@[\]]/g;
/** What it reads as markup at a line's start: a heading, a quote, a list, small text. */
const LINE_START = /^([ \t]*)([#>+-]|\d+(?=[.)]))/gm;
/** Where an address begins, and where a bare host's path does (an invite is drawn without its scheme). */
const SCHEME = /:(?=\/)/g;
const HOST_PATH = /(?<=\.[a-z]{2,})\//gi;

/** A name between colons, which Discord may draw as an emoji. */
const EMOJI = /:(?=[\w+-]*[a-z][\w+-]*:)/gi;

/** Words as Discord shows them, with only what it would read escaped: a phone's lock screen may show the escapes. */
export function discordLiteral(text: string): string {
  return text
    .replace(MARKUP, "\\$&")
    .replace(EMOJI, "\\:")
    .replace(SCHEME, "\\:")
    .replace(HOST_PATH, "\\/")
    .replace(LINE_START, (_m, space: string, mark: string) => (/\d/.test(mark) ? `${space}${mark}\\` : `${space}\\${mark}`));
}

/** A run of code, which holds no markup; a backtick in it would end it. */
export const codeSpan = (text: string): string => `\`${text.replace(/`/g, "'")}\``;

/** The message's own line: its title, in bold. */
export const discordTitle = (text: string): string => `**${discordLiteral(text)}**`;

/** A dot, as any script writes one, with a letter after it, as every address has. */
const DOT = /[.。．｡](?=\p{L}[\p{L}\p{M}\p{N}-])/gu;

/** Addresses in plain text written so a phone makes no link of them. */
const unlinked = (text: string): string => text.replace(/:\/\//g, ":// ").replace(DOT, "[.]");

/** A file by how its path ends, in no ending that is also a domain's. */
const FILE = /\.(?:ts|tsx|js|jsx|mjs|json|ya?ml|toml|lock|css|html|txt|swift|png|csv)$/i;

/** Paths written the same way, but for the dot of such an ending, so most files read as they are. */
function unlinkedPaths(text: string): string {
  return text.replace(/[^\s,]+/g, (path) => {
    const end = FILE.exec(path)?.[0] ?? "";
    return `${unlinked(path.slice(0, path.length - end.length))}${end}`;
  });
}

/** The message as plain lines: its title, its facts, then its link. A value's further lines are set in, so none passes for a fact. */
export function literalText(msg: OutboundMessage): string {
  const value = (f: { value: string; code?: boolean }): string => (f.code ? unlinkedPaths : unlinked)(f.value).replace(/\n/g, "\n  ");
  return [
    unlinked(msg.text),
    ...(msg.card?.fields ?? []).map((f) => `${f.name}: ${value(f)}`),
    ...(msg.buttons ?? []).flatMap((b) => (b.url ? [b.url] : [])),
  ].join("\n");
}

/** Characters no reading of markdown gives a meaning to, an address aside. */
const NO_MARKUP = /^(?!.*:\/\/)[\p{L}\p{N}\p{M} .,:;'’“”!?%&+-]*$/u;

/** The message as a note in a chat on the dashboard, whose markdown has no escapes: what could be read as markup is code. */
export function literalNote(msg: OutboundMessage): string {
  const said = (text: string, wrap = ""): string => (NO_MARKUP.test(text) ? `${wrap}${text}${wrap}` : text.split("\n").map(codeSpan).join("\n"));
  const facts = (msg.card?.fields ?? []).map((f) => `- ${f.name}: ${f.code ? codeSpan(f.value) : said(f.value.replace(/\n/g, " / "))}`);
  const links = (msg.buttons ?? []).flatMap((b) => (b.url ? [`[${b.label}](${b.url})`] : []));
  return [said(msg.text, "**"), facts.join("\n"), links.join("\n")].filter(Boolean).join("\n\n");
}
