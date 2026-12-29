import type { AskBar, AskRule } from "./ask.js";
import type { AskSecret } from "./secrets.js";
import { withoutUnseen } from "./invisible.js";
import { toolWords } from "./toolwords.js";

/**
 * An ask's name in a list: a verb and what it acts on, in KOS's own words
 * from the tool and its arguments ("Delete invoices/2026-11", "Pay on
 * portal.example.com"), never the model's account of why. A model's purpose
 * may sit beside it as what KOS says; the name is what a yes is given for,
 * so a purpose that lies cannot rename the act.
 */
export interface AskLabelInput {
  tool: string;
  args: string | Record<string, unknown>;
  rule?: AskRule | null;
  secret?: AskSecret | null;
  barred?: AskBar | null;
}

/** A file tool's act as a verb. */
const FILE_VERBS: Readonly<Record<string, string>> = { delete: "Delete", rm: "Delete", remove: "Delete", trash: "Delete", write: "Write", edit: "Edit", move: "Move", mv: "Move", read: "Read", copy: "Copy", cp: "Copy", mkdir: "Make folder", ls: "List" };

/** The longest a name runs before it is cut. */
const MAX = 72;

function argsOf(args: string | Record<string, unknown>): Record<string, unknown> {
  if (typeof args !== "string") return args;
  try {
    const v = JSON.parse(args) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function hostOf(url: unknown): string | undefined {
  if (typeof url !== "string") return undefined;
  try {
    return new URL(url).hostname || undefined;
  } catch {
    return undefined;
  }
}

/** The site a call acts on: an address it opens, the site its rule names, the secret's page. */
function siteOf(a: Record<string, unknown>, rule: AskRule | null | undefined, secret: AskSecret | null | undefined): string | undefined {
  // The call's own address, else the first a step of it opens.
  const steps = [a, ...(Array.isArray(a.actions) ? a.actions : []), ...(Array.isArray(a.steps) ? a.steps : [])].filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object");
  for (const step of steps) {
    for (const key of ["url", "open", "goto", "visit", "href"]) {
      const host = hostOf(step[key]);
      if (host) return host;
    }
  }
  const scope = rule?.scope ?? "";
  const at = scope.indexOf(":");
  if (at > 0 && ["site", "your-chrome"].includes(scope.slice(0, at))) return scope.slice(at + 1) || undefined;
  return hostOf(secret?.origin);
}

/** A path by its last two parts: enough to know it, short enough for a row. */
function shortPath(path: string | undefined): string | undefined {
  if (typeof path !== "string" || !path.trim()) return undefined;
  const parts = path.replace(/\/+$/, "").split("/").filter(Boolean);
  return parts.slice(-2).join("/") || undefined;
}

/** What one browser step does, as a verb. */
function browserVerb(tool: string, step: Record<string, unknown>): string {
  const keys = Object.keys(step).map((k) => k.toLowerCase());
  const said = typeof step.action === "string" ? step.action.toLowerCase() : "";
  const has = (w: string): boolean => keys.includes(w) || said === w || tool.endsWith(`.${w}`);
  if (has("click")) return "Click";
  if (has("type") || has("fill")) return "Type";
  if (has("press") || has("key")) return "Press keys";
  if (has("scroll")) return "Scroll";
  if (has("open") || has("goto") || has("navigate")) return "Open";
  return "Act";
}

/** A tool's own name as words: publish_post reads "Publish post", createPayment "Create payment". */
function nameWords(name: string): string {
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function cut(text: string): string {
  const one = clean(text) ?? "";
  return one.length <= MAX ? one : `${one.slice(0, MAX - 1).trimEnd()}…`;
}

export function askLabel(input: AskLabelInput): string {
  const { tool, rule, secret, barred } = input;
  const a = argsOf(input.args);
  const site = clean(siteOf(a, rule, secret));
  const on = site ? ` on ${site}` : "";
  const [family, server, name] = tool.split(".").map((part) => clean(part));
  if (barred?.category === "money") return cut(`Pay${on || (family === "mcp" && server ? ` through ${server}` : " on a page")}`);
  if (tool === "browser.handoff") return cut(`Do a step by hand${on}`);
  if (tool === "secrets.request") return cut(`Add a secret${typeof a.label === "string" && clean(a.label) ? `: ${clean(a.label)}` : ""}`);
  if (tool === "secrets.allow_site") return cut(`Let a secret be used${on}`);
  if (family === "secrets") return cut(`Fill ${clean(secret?.label) || "a secret"}${on}`);
  if (tool === "clipboard.read") return "Read your clipboard";
  if (tool === "browser.eval") return cut(`Run code on ${site ?? "a page"}`);
  if (family === "browser") return cut(browserName(tool, a, site));
  if (family === "computer") return "Use your Mac";
  if (family === "http") {
    const method = String(a.method ?? "GET").toUpperCase();
    // A body goes out with any method: a GET that carries one sends.
    const sends = a.body !== undefined && a.body !== null && a.body !== "";
    const verb = sends && (method === "GET" || method === "HEAD") ? "Send to" : (HTTP_VERBS[method] ?? `${(clean(method) ?? "").toUpperCase()} to`);
    return cut(`${verb} ${site ?? "the web"}`);
  }
  if (family === "files") {
    const verb = FILE_VERBS[server ?? ""];
    const from = shortPath(clean(typeof a.from === "string" ? a.from : undefined));
    const to = shortPath(clean(typeof a.to === "string" ? a.to : undefined));
    // A move or a copy names both ends: where it goes is what it may replace.
    if (verb && from && to) return cut(`${verb} ${from} to ${to}`);
    const path = shortPath(clean(typeof a.path === "string" ? a.path : undefined)) ?? from ?? to;
    if (verb && path) return cut(`${verb} ${path}`);
  }
  if (tool === "shell.run" && typeof a.command === "string") {
    const named = commandName(a.command);
    if (named) return a.sockets === "outside" ? cut(named.replace(/^Run/, "Run outside the sandbox:")) : named;
  }
  if (tool === "python.run") return "Run Python";
  if (family === "mcp" && server && name) return cut(`${nameWords(name)} on ${server}`);
  return cut(toolWords(tool));
}

/**
 * Text with its unseen characters taken out (`withoutUnseen`: controls,
 * zero-width marks, bidi overrides) and its runs of space made one: every
 * part of a name, and the model's purpose.
 */
export function clean(text: string | undefined | null): string | undefined {
  if (text === undefined || text === null) return undefined;
  // A break between words is a space, not the two words run together; then what is unseen goes.
  return withoutUnseen(text.replace(/[\t\n\v\f\r\u0085\u2028\u2029]/g, " ")).replace(/\s+/g, " ").trim();
}

/** An http request's act by its method: a read, a delete, or something sent. */
const HTTP_VERBS: Readonly<Record<string, string>> = { GET: "Fetch from", HEAD: "Fetch from", DELETE: "Delete on", POST: "Send to", PUT: "Send to", PATCH: "Send to" };

/** How much a browser step weighs: one not named here (a drag, a choice, an upload) most, then typing, clicking and the rest. */
const VERB_WEIGHT: Readonly<Record<string, number>> = { Act: 6, Type: 5, Click: 4, "Press keys": 3, Open: 2, Scroll: 1 };

/** A browser call by its weightiest step, and how many it takes. */
function browserName(tool: string, a: Record<string, unknown>, site: string | undefined): string {
  const steps = (Array.isArray(a.actions) ? a.actions : Array.isArray(a.steps) ? a.steps : [a]).filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object");
  const verbs = steps.map((step) => browserVerb(tool, step));
  const verb = verbs.reduce((best, v) => ((VERB_WEIGHT[v] ?? 0) > (VERB_WEIGHT[best] ?? 0) ? v : best), verbs[0] ?? "Act");
  const where = site ?? "a page";
  const named = verb === "Open" ? `Open ${where}` : `${verb} on ${where}`;
  return steps.length > 1 ? `${named}, ${steps.length} steps` : named;
}

/** A shell command by itself when it is one short line; a script or a long line by what it is, so nothing hides past the cut. */
function commandName(command: string): string | undefined {
  const lines = command.split("\n").map((l) => clean(l) ?? "").filter(Boolean);
  if (lines.length === 0) return undefined;
  if (lines.length > 1) return `Run a ${lines.length}-line script`;
  const line = lines[0]!;
  return `Run ${line}`.length <= MAX ? `Run ${line}` : "Run a long command";
}
