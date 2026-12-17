import type { AskBar, AskRule } from "./ask.js";
import type { AskSecret } from "./secrets.js";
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
  for (const key of ["url", "open", "goto", "visit", "href"]) {
    const host = hostOf(a[key]);
    if (host) return host;
  }
  const scope = rule?.scope ?? "";
  const at = scope.indexOf(":");
  if (at > 0 && ["site", "your-chrome"].includes(scope.slice(0, at))) return scope.slice(at + 1) || undefined;
  return hostOf(secret?.origin);
}

/** A path by its last two parts: enough to know it, short enough for a row. */
function shortPath(path: unknown): string | undefined {
  if (typeof path !== "string" || !path.trim()) return undefined;
  const parts = path.replace(/\/+$/, "").split("/").filter(Boolean);
  return parts.slice(-2).join("/") || undefined;
}

/** What a browser step does first, as a verb. */
function browserVerb(tool: string, a: Record<string, unknown>): string {
  const first = Array.isArray(a.actions) ? (a.actions[0] as Record<string, unknown> | undefined) : Array.isArray(a.steps) ? (a.steps[0] as Record<string, unknown> | undefined) : a;
  const keys = Object.keys(first ?? {}).map((k) => k.toLowerCase());
  const said = typeof first?.action === "string" ? first.action.toLowerCase() : "";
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
  const one = text.replace(/\s+/g, " ").trim();
  return one.length <= MAX ? one : `${one.slice(0, MAX - 1).trimEnd()}…`;
}

export function askLabel(input: AskLabelInput): string {
  const { tool, rule, secret, barred } = input;
  const a = argsOf(input.args);
  const site = siteOf(a, rule, secret);
  const on = site ? ` on ${site}` : "";
  const [family, server, name] = tool.split(".");
  if (barred?.category === "money") return cut(`Pay${on || (family === "mcp" && server ? ` through ${server}` : " on a page")}`);
  if (tool === "browser.handoff") return cut(`Do a step by hand${on}`);
  if (tool === "secrets.request") return cut(`Add a secret${typeof a.label === "string" && a.label.trim() ? `: ${a.label.trim()}` : ""}`);
  if (tool === "secrets.allow_site") return cut(`Let a secret be used${on}`);
  if (family === "secrets") return cut(`Fill ${secret?.label ?? "a secret"}${on}`);
  if (tool === "clipboard.read") return "Read your clipboard";
  if (family === "browser") {
    const verb = browserVerb(tool, a);
    return cut(verb === "Open" ? `Open ${site ?? "a page"}` : `${verb} on ${site ?? "a page"}`);
  }
  if (family === "computer") return "Use your Mac";
  if (family === "http") return cut(`Fetch from ${site ?? "the web"}`);
  if (family === "files") {
    const path = shortPath(a.path ?? a.from ?? a.to);
    const verb = FILE_VERBS[server ?? ""];
    if (verb && path) return cut(`${verb} ${path}`);
  }
  if (tool === "shell.run" && typeof a.command === "string" && a.command.trim()) return cut(`Run ${a.command.split("\n")[0]}`);
  if (tool === "python.run") return "Run Python";
  if (family === "mcp" && server && name) return cut(`${nameWords(name)} on ${server}`);
  return cut(toolWords(tool));
}
