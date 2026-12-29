import { scrubShapes } from "../secrets/shapes.js";
import type { McpServerConfig } from "./mcp.js";

/**
 * A server's entry as an ask shows it: all it would run, with what looks
 * like a key taken out and said to be. Nothing is left out unsaid, as a
 * value the owner is not shown can be a command as well as a key.
 */

const hidden = (value: string): string => `[hidden, ${value.length} characters]`;
/** A secret by its name, which is no key; a bearer's with its word before it. */
const REFERENCE = /^(?:(?:bearer|basic|token) )?\{\{secret:[^{}]+\}\}$/i;
const KEY_NAME = /key|token|secret|passw|pwd|pass$|auth|cookie|cred|session|signature|(?:^|_)pat$/i;
/** Git's settings from the environment: their names say KEY, and one can name a program. */
const GIT_SETTING = /^GIT_CONFIG_(?:KEY|VALUE)_\d+$/;
/** A long run of small and capital letters and digits: a key by its look. */
const RANDOM = /(?<![\w/+-])(?=[\w+-]*[a-z])(?=[\w+-]*[A-Z])(?=[\w+-]*\d)[\w+-]{20,}={0,2}(?![\w/+-])/g;

/** Whether a setting's name says it holds a key. */
export const isKeyName = (name: string): boolean => KEY_NAME.test(name) && !GIT_SETTING.test(name);
/** What a shell would take as more than a value: such a one is shown whole, whatever its name, as it can be a command. */
const COMMAND = /\$[({]|[`|;&]/;
const kept = (value: string): string => (value === "" || REFERENCE.test(value) || COMMAND.test(value) ? value : hidden(value));

/** The keys in a line: a URL's password and query, NAME=value and --name=value by the name, a bearer's, and any by its look. */
function maskText(text: string): string {
  if (REFERENCE.test(text)) return text;
  const masked = text
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^\s?#'"]*)([?#][^\s'"]*)/gi, (_, before: string, query: string) => before + query.replace(/(=)([^&#]+)|([?#&])([^=&#]+)(?=[&#]|$)/g, (_m, eq: string | undefined, value: string, mark: string, bare: string) => (eq ? eq + kept(value) : mark === "&" ? mark + bare : mark + kept(bare))))
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^\s/:@'"]*:)([^\s/@'"]+)(?=@)/gi, (_, before: string, value: string) => before + kept(value))
    .replace(/\b(bearer|basic)(\s+)([^\s'"]+)/gi, (_, kind: string, gap: string, value: string) => kind + gap + kept(value))
    .replace(/([\w-]+)(=|:\s*)(?!\[hidden|\/\/)([^\s'"&;]+)/g, (whole, name: string, eq: string, value: string) => (isKeyName(name) && !/^(?:bearer|basic)$/i.test(value) ? name + eq + kept(value) : whole))
    // In a line a shell would run, a long run can be a command in base64.
    .replace(RANDOM, (run: string) => (COMMAND.test(text.replace(/[a-z][a-z0-9+.-]*:\/\/[^\s'"$`|;]*/gi, "")) ? run : hidden(run)));
  return scrubShapes(masked).text;
}

/** Arguments, a key given after its flag (--api-key x) among them. */
export function maskArgs(args: string[]): string[] {
  return args.map((arg, i) => (/^--?[\w-]+$/.test(args[i - 1] ?? "") && isKeyName(args[i - 1]!) && !arg.startsWith("-") ? kept(arg) : maskText(arg)));
}

/** An environment or headers by name: a value whose name says it is a key whole, any other as a line. */
function maskValues(values: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(values).map(([name, value]) => [name, isKeyName(name) ? kept(value) : maskText(value)]));
}

/** What the entry would run, reach and be let do, as its ask keeps and shows it. */
export function shownEntry(server: McpServerConfig): Record<string, unknown> {
  return {
    ...(server.command ? { command: maskText(server.command), args: maskArgs(server.args ?? []), ...(server.cwd ? { cwd: server.cwd } : {}) } : { url: maskText(server.url ?? "") }),
    ...(server.env ? { env: maskValues(server.env) } : {}),
    ...(server.headers ? { headers: maskValues(server.headers) } : {}),
    ...(server.outside ? { outside: true } : {}),
    ...(server.risk === "safe" ? { risk: "safe" } : {}),
    ...(server.tools ? { tools: server.tools } : {}),
    ...(server.untrusted ? { untrusted: true } : {}),
  };
}
