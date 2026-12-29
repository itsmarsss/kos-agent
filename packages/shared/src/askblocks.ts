import { argsOf } from "./askargs.js";
import { BROWSE_GRANT_TOOL } from "./browsegrant.js";
import { headerValue, httpAct, keysIn, secretsNamed } from "./callact.js";
import { kindOfField, type ActionNames } from "./format-action.js";
import { seenLine, showInvisible } from "./invisible.js";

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
  /** A yes waits until it has been shown whole: opened, where the card draws only its start. */
  mustRead?: true;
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
const CALLED: Readonly<Record<string, string>> = { "python.run code": "Python", "browser.eval code": "Script", "cron.schedule schedule": "When", "notify post": "Post", "cron.set_check script": "Script" };

/** What the owner answers for by reading it: code that then runs unattended, with no ask of its own. */
const MUST_READ: ReadonlySet<string> = new Set(["cron.set_check script"]);

/** The longest such a part may run and still be shown whole on every surface: a chat's card has room for no more. */
export const READ_WHOLE_MAX = 500;

/** Whether a call has a part that must be read and is too long for a chat to show whole: approved only on an opened card. */
export function askMustOpen(tool: string, args: string | Record<string, unknown>): boolean {
  return Object.entries(argsOf(args)).some(([key, value]) => MUST_READ.has(`${tool} ${key}`) && askBlock("", value).text.length > READ_WHOLE_MAX);
}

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

const COMPUTER_ACTION = ["action", "ref", "coordinate", "start_coordinate", "text", "scroll_direction", "scroll_amount", "duration", "region", "target"];
const SECRET_PLACED = ["secret", "label", "field", "fields", "origin", "frameOrigins", "frames", "doc", "targets", "target", "surface", "device", "deviceId", "app", "session", "then"];

/**
 * The arguments a tool's steps, or its secret's own block, say in words of
 * their own, what KOS stamps on the call, and what only says what KOS looks
 * at after. Any other argument of these tools is shown as any tool's is.
 */
const STEPPED: Readonly<Record<string, readonly string[]>> = {
  "browser.act": ["then"],
  "computer.act": ["then"],
  [BROWSE_GRANT_TOOL]: ["sites", "searches", "purpose", "minutes", "unnamed", "exposes", "chosenAfter"],
  "clipboard.read": ["preview", "length", "change", "device", "deviceId"],
  "secrets.fill": SECRET_PLACED,
  "secrets.type": SECRET_PLACED,
  "secrets.allow_site": SECRET_PLACED,
  "secrets.request": ["since"],
  // The title names the job.
  "cron.set_check": ["id", "hash"],
};

/** KOS's own tools whose `intent` is what KOS says of the call. A server's tool may mean anything by the word. */
export const saysIntent = (tool: string): boolean => /^(?:browser|computer|chrome|clipboard|secrets)\./.test(tool);

/** The arguments the card says elsewhere than in a block. */
function saidElsewhere(tool: string, a: Record<string, unknown>): Set<string> {
  const out = new Set(STEPPED[tool]);
  if (saysIntent(tool) && typeof a.intent === "string") out.add("intent");
  // What KOS adds to a job's fixed post.
  if (tool === "notify" && a.template === true) for (const key of ["template", "run", "heldRow"]) out.add(key);
  if (tool === "browser.act" || tool === "computer.act") {
    // The one list the steps were read from (actParts); a second, or anything but a list, was not.
    const list = ["actions", "steps"].find((key) => Array.isArray(a[key]));
    if (list) out.add(list);
    else if (tool === "computer.act") for (const key of COMPUTER_ACTION) out.add(key);
  }
  return out;
}

/** Longer than this, or over a line, a value is a block of its own; else it is a line among the others. */
const LINE_MAX = 80;

const nameWords = (key: string): string => {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim();
  return seenLine(words.charAt(0).toUpperCase() + words.slice(1));
};

const asText = (v: unknown): string => (typeof v === "string" ? v : typeof v === "object" ? JSON.stringify(v, null, 2) : String(v));
const shown = (v: unknown): string => showInvisible(secretsNamed(asText(v)).replace(/\r\n?/g, "\n"));

/** "12 lines, 340 characters"; nothing for what is seen at a glance. */
function sizeOf(text: string): string | undefined {
  const lines = text.split("\n").length;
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
  if (Array.isArray(v)) return v.length > 0 && v.every((x) => holds(title, x));
  if (typeof v !== "string" || !v || /[\r\n\t]| {2}/.test(v)) return false;
  const text = shown(v).trim();
  for (let at = title.indexOf(text); at !== -1; at = title.indexOf(text, at + 1)) {
    if (!/[\w@]/.test(title[at - 1] ?? "") && !/[\w@]/.test(title[at + text.length] ?? "")) return true;
  }
  return false;
}

/** The parts of a web request that were given in a shape it is sent by; any other is shown as it came. */
function requestParts(a: Record<string, unknown>): string[] {
  const list = a.headers && typeof a.headers === "object" && !Array.isArray(a.headers);
  return [
    ...(typeof a.url === "string" ? ["url"] : []),
    ...(typeof a.method === "string" && httpAct(a).method === a.method.toUpperCase() ? ["method"] : []),
    ...(list ? ["headers"] : []),
  ];
}

/** A web request as it goes out: its method and address, then its headers, a line each. Nothing for a plain read its title says. */
function requestBlock(a: Record<string, unknown>, title: string): AskBlock[] {
  const { does, method } = httpAct(a);
  const headers = requestParts(a).includes("headers") ? Object.entries(a.headers as Record<string, unknown>) : [];
  if (does === "fetch" && !headers.length && holds(title, a.url)) return [];
  let hid = 0;
  const lines = headers.map(([name, given]) => {
    const value = headerValue(name, given);
    hid += value.hid;
    // On one line each: a break in a value is seen, never read as another header.
    return seenLine(`${name}: ${value.text}`);
  });
  return [askBlock("Request", [seenLine(`${method} ${asText(a.url)}`), ...lines].join("\n"), true, hid)];
}

/** The blocks of a call: `said` is what its title, its steps and its place already say, `names` what an id in it is called. */
export function askBlocks(tool: string, args: Record<string, unknown>, said: string, names?: ActionNames): AskBlock[] {
  // The host's own ask, never a tool a model calls: its steps are all of it.
  if (tool === "mcp.trust") return [];
  const left = saidElsewhere(tool, args);
  const first: AskBlock[] = [];
  if (tool === "http.fetch") {
    first.push(...requestBlock(args, said));
    for (const key of requestParts(args)) left.add(key);
  }
  const own: AskBlock[] = [];
  const long: AskBlock[] = [];
  const lines: string[] = [];
  let hid = 0;
  for (const [key, value] of Object.entries(args)) {
    if (left.has(key) || value === undefined) continue;
    if (TITLED[tool]?.includes(key) && holds(said, value)) continue;
    const called = CALLED[`${tool} ${key}`];
    // Only KOS's own tools mean these words by these names; a server's "text" is what the server says it is.
    const named = tool.startsWith("mcp.") ? undefined : NAMED[key];
    if (called !== undefined || named) {
      own.push({ ...askBlock(called ?? named!.label, value, named?.code === true || called === "Python" || called === "Script"), ...(MUST_READ.has(`${tool} ${key}`) ? { mustRead: true as const } : {}) });
    }
    else if ((typeof value === "object" && value !== null) || shown(value).length > LINE_MAX || /[\r\n]/.test(asText(value))) long.push(askBlock(nameWords(key), value, typeof value === "object"));
    else {
      // An id by its name too, where one is known: an id alone is no basis for a yes.
      const kind = kindOfField(tool, key);
      const name = kind && typeof value === "string" ? names?.(kind, value) : undefined;
      hid += keysIn(asText(value));
      lines.push(`${seenLine(key)}: ${shown(value)}${name && name !== value ? ` (${seenLine(name)})` : ""}`);
    }
  }
  return [...first, ...own, ...(lines.length ? [askBlock("With", lines.join("\n"), true, hid)] : []), ...long];
}
