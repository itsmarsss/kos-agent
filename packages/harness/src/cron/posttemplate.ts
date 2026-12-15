import { isReadOnlyQuery } from "@kos/shared";

import { parseTarget } from "../tools/notify.js";

/**
 * A job's fixed post: text with {column} placeholders, a query over the
 * job's own project tables whose first row fills them, and where it goes.
 *
 * A scheduled job that reads guest-supplied rows and posts what it found
 * has its whole run tainted, so every post asks. With a template the model
 * never writes the words: KOS runs the stored query, escapes each value for
 * the destination and fills the stored text. Guest values arrive as data,
 * never as markdown, links or mentions, so the post needs no ask as long as
 * the template, query and destination are the job's stored ones.
 *
 * Stored on the job (crons, a trust table sql never writes) and set only by
 * the owner: the dashboard, the CLI, or cron.schedule from their own turn.
 */
export interface PostTemplate {
  /** The post's words, {column} standing for a value from the query's row. */
  text: string;
  /** One read-only SELECT over the job's own project tables; its first row fills the text. */
  query: string;
  /** Where it posts, as notify's `to` takes it. */
  to: string;
  /** The most characters one value keeps before it is cut. */
  fieldMax: number;
  /**
   * The owner's word that this job posts without asking even when the row
   * it reads was written by a run after reading outside text (a page it
   * fetched): the words, escaping and destination stay fixed, previews stay
   * off for such a row, and each such post is audited. Set only from the
   * dashboard or the CLI, never by a tool (parsePostTemplate's `byOwner`).
   */
  trustRows?: true;
}

/** How a destination reads text: Discord's markdown, or plain words. */
export type PostDialect = "discord" | "plain";

/** Discord's limit on one message's text. */
export const POST_TOTAL_MAX = 2000;
/** The longest template text: room left for the values. */
export const TEMPLATE_TEXT_MAX = 1500;
export const FIELD_MAX_DEFAULT = 200;
const FIELD_MAX_LIMIT = 1000;

const PLACEHOLDER = /\{(\w+)\}/g;
/** A placeholder inside a masked link's target, an angle-bracketed address, or touching an address with no space between. */
const IN_LINK = /\]\([^)\n]*\{\w+\}|<[^<>\n]*\{\w+\}[^<>\n]*>|https?:\/\/\S*\{\w+\}|\{\w+\}https?:\/\//;
const KEYS = new Set(["text", "query", "to", "fieldMax", "trustRows"]);

/** The columns a template's text names, once each, in order. */
export function placeholders(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1]!))];
}

/** Who is giving a template: `byOwner` only from the owner's own surfaces (the dashboard, the CLI), never a tool call. */
export interface TemplateSource {
  byOwner?: boolean;
}

/** Why a tool cannot set trustRows: the owner's word alone lets a marked row post unasked. */
export const TRUST_ROWS_OWNER_ONLY = "trustRows (post without asking, even when its rows came from the web) is the owner's to set, on the schedule in the dashboard or with kos cron template; a tool cannot";

/** A template as given (a form, a file, a tool call), checked and with its defaults; throws saying what is wrong. */
export function parsePostTemplate(raw: unknown, source: TemplateSource = {}): PostTemplate {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("a post template is an object {text, query, to, fieldMax?}");
  }
  const input = raw as Record<string, unknown>;
  const stray = Object.keys(input).filter((k) => !KEYS.has(k));
  if (stray.length) throw new Error(`a post template takes text, query, to, fieldMax and trustRows; not ${stray.join(", ")}`);
  const text = typeof input.text === "string" ? input.text.replace(/\r\n?/g, "\n") : "";
  if (!text.trim()) throw new Error("a post template needs its text");
  if (text.length > TEMPLATE_TEXT_MAX) throw new Error(`a post template's text is at most ${TEMPLATE_TEXT_MAX} characters, leaving room for its values`);
  if (IN_LINK.test(text)) throw new Error("a post template cannot put a {column} inside a link's address, ](...) or <...>: a value there would choose where the link goes");
  const query = typeof input.query === "string" ? input.query.trim() : "";
  if (!query) throw new Error("a post template needs the query that fills it");
  if (!isReadOnlyQuery(query)) throw new Error("a post template's query is one read-only SELECT or WITH");
  const to = typeof input.to === "string" ? input.to.trim() : "";
  if (!to) throw new Error("a post template needs where it posts (to), as notify takes it");
  parseTarget(to);
  const fieldMax = input.fieldMax === undefined || input.fieldMax === null ? FIELD_MAX_DEFAULT : Number(input.fieldMax);
  if (!Number.isInteger(fieldMax) || fieldMax < 1 || fieldMax > FIELD_MAX_LIMIT) {
    throw new Error(`fieldMax is a whole number from 1 to ${FIELD_MAX_LIMIT}`);
  }
  const trusted = input.trustRows;
  if (trusted !== undefined && trusted !== null && typeof trusted !== "boolean") throw new Error("trustRows is true or false");
  if (trusted === true && !source.byOwner) throw new Error(TRUST_ROWS_OWNER_ONLY);
  return { text, query, to, fieldMax, ...(trusted === true ? { trustRows: true as const } : {}) };
}

/** How a destination reads text: Discord unless it names a surface that has no markdown. */
export function dialectOf(to: string): PostDialect {
  const surface = parseTarget(to).surface;
  return surface === undefined || surface === "discord" ? "discord" : "plain";
}

/** Control, format and line-separator characters, and the blank fillers that show as nothing: a value's own line breaks, direction overrides and zero-width tricks. */
const UNPRINTED = /[\p{Cc}\p{Cf}\u2028\u2029\u115F\u1160\u3164\uFFA0\u2800]+/gu;
/** An address in a value. */
const URL_IN_VALUE = /https?:\/\/[^\s<>"'`\\]+/gi;
/** Punctuation an address ends a sentence with, not part of it. */
const URL_TAIL = /[.,;:!?)\]}]+$/;
/** What Discord reads as markdown, a mention or a link: emphasis, code, spoilers, quotes, headings, lists, masked links, <@id>, @everyone, and the dot of a bare invite. */
const DISCORD_MARKUP = /[\\*_~`|<>#\-[\]().@%]/g;
/** A host name and nothing else: no address, no user, no port trick. */
const PLAIN_HOST = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/;
/** Hosts whose every address Discord draws as an invite or a gift card, bracketed or not. */
const INVITE_HOSTS = new Set(["discord.gg", "discord.gift", "discord.new"]);
/** Hosts whose invite, gift and event paths Discord draws as a card. */
const DISCORD_HOSTS = new Set(["discord.com", "discordapp.com", "ptb.discord.com", "canary.discord.com"]);

/** Whether Discord draws this parsed address as an invite or a gift, by its host and its path as Discord reads them. */
function invites(url: URL): boolean {
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (INVITE_HOSTS.has(host)) return true;
  if (!DISCORD_HOSTS.has(host)) return false;
  let path = url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    // A path that does not decode is read as written.
  }
  return /^\/+(?:api\/+(?:v\d+\/+)?)?(?:invite|gifts?|events?)\b/i.test(path.replace(/\/{2,}/g, "/"));
}
/** Characters Discord would still read inside a bracketed address. */
const URL_MARKUP = /[[\]()*_~|@]/g;

/** A value cut to `max` characters, by code point, its end marked. */
function capped(value: string, max: number): string {
  const points = Array.from(value);
  return points.length <= max ? value : `${points.slice(0, Math.max(0, max - 1)).join("")}…`;
}

/** Words with no markup Discord reads in them; a leading "+ " kept from becoming a list. */
function discordWords(words: string): string {
  return words.replace(DISCORD_MARKUP, "\\$&").replace(/^\+/, "\\+");
}

/**
 * An address as Discord shows it from a value: in angle brackets, so it
 * draws no preview, with anything it could still read as markup encoded.
 * One that does not parse, names a user or a host that is not a plain name,
 * or is an invite or a gift (whose card shows bracketed or not) is words.
 */
function discordLink(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return discordWords(url);
  }
  if (parsed.username || parsed.password || !PLAIN_HOST.test(parsed.hostname) || invites(parsed)) return discordWords(url);
  return `<${url.replace(URL_MARKUP, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`)}>`;
}

/**
 * One value as the destination shows it: on one line, cut to `max`, and on
 * Discord with every markdown, mention and link character escaped and each
 * plain address in angle brackets, so it is shown as a link that draws no
 * preview and never as a masked link, an invite, a ping or a code block.
 */
export function escapeValue(value: unknown, dialect: PostDialect, max: number): string {
  if (value === null || value === undefined) return "";
  const line = capped(String(value).replace(UNPRINTED, " ").replace(/\s+/g, " ").trim(), max);
  if (dialect === "plain") return line;
  let out = "";
  let at = 0;
  for (const match of line.matchAll(URL_IN_VALUE)) {
    const tail = URL_TAIL.exec(match[0])?.[0] ?? "";
    const url = match[0].slice(0, match[0].length - tail.length);
    out += discordWords(line.slice(at, match.index)) + discordLink(url) + discordWords(tail);
    at = match.index + match[0].length;
  }
  return out + discordWords(line.slice(at));
}

/** The text filled from one row, each value escaped and cut to `max`. */
function filled(text: string, row: Record<string, unknown>, dialect: PostDialect, max: number): string {
  return text.replace(PLACEHOLDER, (_whole, column: string) => escapeValue(row[column], dialect, max));
}

/**
 * A template filled from its query's row, for its destination.
 *
 * Every placeholder must be a column of the row: a name the query does not
 * return is a template that no longer matches its query, refused rather than
 * posted with a hole. Over the total, the values are cut shorter until it
 * fits; the template's own words are never cut.
 */
export function fillPostTemplate(template: PostTemplate, row: Record<string, unknown>, dialect: PostDialect = dialectOf(template.to)): string {
  const missing = placeholders(template.text).filter((name) => !(name in row));
  if (missing.length) throw new Error(`the template names ${missing.map((m) => `{${m}}`).join(", ")}, which its query does not return`);
  for (let max = template.fieldMax; max >= 1; max = Math.floor(max * 0.75)) {
    const text = filled(template.text, row, dialect, max);
    if (text.length <= POST_TOTAL_MAX) return text;
  }
  throw new Error(`the template's own text is past ${POST_TOTAL_MAX} characters once filled`);
}
