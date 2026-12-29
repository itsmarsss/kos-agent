import { BROWSE_GRANT_TOOL } from "./browsegrant.js";
import { httpAct, keysIn, secretsNamed } from "./callact.js";
import { showInvisible } from "./invisible.js";

/**
 * What a yes does that its title cannot hold, for the face of the card: code,
 * a command, a statement, a message, a request, a server's arguments. Every
 * argument of a call is in its title, its steps or here, whole: a surface
 * draws a block so it scrolls or opens in place, and one too small for it
 * says how much is left and where to read it.
 */
export interface AskBlock {
  /** What it is: "Python", "Command", "Message", or the argument's own name in words. */
  label: string;
  /** All of it, its line breaks kept, a character that hides or reorders text as its code point, a secret by its name. */
  text: string;
  /** How much there is, set where it is more than a line, and said only where part of it is out of sight: "12 lines, 340 characters". */
  size?: string;
  /** Set when a value in it is not shown, for the surface to say beside the label: "1 value hidden". */
  hidden?: string;
  /** Drawn in the code face. */
  code?: true;
}

/** The arguments that are a block of their own, however short, and what each is called. */
const NAMED: Readonly<Record<string, { label: string; code?: true }>> = {
  command: { label: "Command", code: true },
  code: { label: "Code", code: true },
  sql: { label: "SQL", code: true },
  body: { label: "Body", code: true },
  text: { label: "Message" },
  content: { label: "Content", code: true },
  find: { label: "Find", code: true },
  replace: { label: "Replace with", code: true },
};

/** What an argument is called where its tool gives it another name. */
const CALLED: Readonly<Record<string, string>> = { "python.run code": "Python", "browser.eval code": "Script", "cron.schedule schedule": "When", "notify post": "Post" };

/** Arguments a title says in full, when they are in it word for word; any other argument is always shown. */
const TITLED: Readonly<Record<string, readonly string[]>> = {
  "shell.run": ["command", "cwd"],
  "python.run": ["cwd"],
  "browser.eval": ["code"],
  "browser.visit": ["url", "urls"],
  "browser.handoff": ["reason"],
  sql: ["sql"],
  notify: ["text"],
  "http.fetch": ["url"],
  "files.write": ["path"],
  "files.edit": ["path"],
  "files.rm": ["path"],
  "files.mkdir": ["path"],
  "files.read": ["path"],
  "files.ls": ["path"],
  "files.mv": ["from", "to"],
  "files.cp": ["from", "to"],
  "cron.schedule": ["name"],
  "builds.run": ["dir", "task"],
  "blobs.create": ["name", "description"],
  "blobs.remove": ["name"],
  "chats.handoff": ["to", "brief"],
  "systems.project_delete": ["project"],
  "secrets.request": ["label"],
};

/** The tools whose steps, or whose secret's own block, already say all they are given. */
const STEPPED: ReadonlySet<string> = new Set(["browser.act", "computer.act", BROWSE_GRANT_TOOL, "mcp.trust", "clipboard.read", "secrets.fill", "secrets.type", "secrets.allow_site"]);

/** What KOS adds to a job's fixed post, and what the model said the call is for, which the card says elsewhere. */
const NOT_GIVEN: Readonly<Record<string, readonly string[]>> = { notify: ["template", "run", "heldRow"] };

/** Longer than this, or over a line, a value is a block of its own; else it is a line among the others. */
const LINE_MAX = 80;

const nameWords = (key: string): string => {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim();
  return showInvisible(words.charAt(0).toUpperCase() + words.slice(1));
};

const asText = (v: unknown): string => (typeof v === "string" ? v : typeof v === "object" ? JSON.stringify(v, null, 2) : String(v));
const shown = (v: unknown): string => showInvisible(secretsNamed(asText(v)));

/** "12 lines, 340 characters"; nothing for what is seen at a glance. */
function sizeOf(text: string): string | undefined {
  const lines = text.split(/\r\n|\r|\n/).length;
  if (lines === 1 && text.length <= LINE_MAX) return undefined;
  return `${lines > 1 ? `${lines.toLocaleString("en-US")} lines, ` : ""}${text.length.toLocaleString("en-US")} characters`;
}

/** `hid`: the values its caller has hidden in it already. */
export function askBlock(label: string, value: unknown, code = false, hid = 0): AskBlock {
  const text = shown(value);
  const size = sizeOf(text);
  const hidden = hid + keysIn(asText(value));
  return { label, text, ...(size ? { size } : {}), ...(hidden ? { hidden: `${hidden} value${hidden === 1 ? "" : "s"} hidden` } : {}), ...(code ? { code: true as const } : {}) };
}

/** Whether a title holds a value word for word: as itself, not as part of a longer word. */
function holds(title: string, v: unknown): boolean {
  if (Array.isArray(v)) return v.every((x) => holds(title, x));
  if (typeof v !== "string" || !v || /[\r\n\t]| {2}/.test(v)) return false;
  const text = shown(v).trim();
  for (let at = title.indexOf(text); at !== -1; at = title.indexOf(text, at + 1)) {
    if (!/[\w@]/.test(title[at - 1] ?? "") && !/[\w@]/.test(title[at + text.length] ?? "")) return true;
  }
  return false;
}

/** A header that proves who asks: said to be there, and how long its value is. */
const PROVES = /auth|cookie|key|token|secret|pass|session|signature/i;

function headerLine(name: string, value: unknown): { line: string; hid: number } {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  // One whose secret is named, or whose key is seen for one, is read as any other text.
  if (!PROVES.test(name) || secretsNamed(text) !== text) return { line: `${name}: ${text}`, hid: 0 };
  return { line: `${name}: [hidden, ${text.length} characters]`, hid: 1 };
}

/** A web request as it goes out: its method and address, then its headers, a line each. Nothing for a plain read its title says. */
function requestBlock(a: Record<string, unknown>, title: string): AskBlock[] {
  const { does, method } = httpAct(a);
  const headers = a.headers && typeof a.headers === "object" && !Array.isArray(a.headers) ? Object.entries(a.headers) : [];
  if (does === "fetch" && !headers.length && holds(title, a.url)) return [];
  const url = typeof a.url === "string" ? a.url : JSON.stringify(a.url);
  const sent = headers.map(([name, value]) => headerLine(name, value));
  return [askBlock("Request", [`${method} ${url}`, ...sent.map((h) => h.line)].join("\n"), true, sent.reduce((n, h) => n + h.hid, 0))];
}

/** The blocks of a call: `said` is what its title and place already say. */
export function askBlocks(tool: string, args: Record<string, unknown>, said: string): AskBlock[] {
  if (STEPPED.has(tool)) return [];
  const left = new Set(["intent", ...(NOT_GIVEN[tool] ?? [])]);
  const first: AskBlock[] = [];
  if (tool === "http.fetch") {
    first.push(...requestBlock(args, said));
    for (const key of ["url", "method", "headers"]) left.add(key);
  }
  const own: AskBlock[] = [];
  const long: AskBlock[] = [];
  const lines: string[] = [];
  for (const [key, value] of Object.entries(args)) {
    if (left.has(key) || value === undefined || value === null) continue;
    if (TITLED[tool]?.includes(key) && holds(said, value)) continue;
    const called = CALLED[`${tool} ${key}`];
    // Only KOS's own tools mean these words by these names; a server's "text" is what the server says it is.
    const named = tool.startsWith("mcp.") ? undefined : NAMED[key];
    if (called !== undefined || named) own.push(askBlock(called ?? named!.label, value, named?.code === true || called === "Python"));
    else if (typeof value === "object" || shown(value).length > LINE_MAX || /[\r\n]/.test(String(value))) long.push(askBlock(nameWords(key), value, typeof value === "object"));
    else lines.push(`${showInvisible(key)}: ${shown(value)}`);
  }
  return [...first, ...own, ...(lines.length ? [askBlock("With", lines.join("\n"), true)] : []), ...long];
}
