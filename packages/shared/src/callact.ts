import { KEY_SHAPES } from "./secretshapes.js";

/**
 * What a call does where one tool both looks and changes, read from its
 * arguments: an http.fetch sends as well as fetches, a statement given to
 * `sql` changes as well as reads. An ask is titled from here, since a tool's
 * name says one thing of both, and a yes is given for the title.
 */

type Args = Record<string, unknown>;

/** What a web request does at its address, and whether something goes out in its body. */
export interface HttpAct {
  does: "fetch" | "send" | "delete" | "other";
  method: string;
  carries: boolean;
}

const HTTP_DOES: Readonly<Record<string, HttpAct["does"]>> = { GET: "fetch", HEAD: "fetch", DELETE: "delete", POST: "send", PUT: "send", PATCH: "send" };

export function httpAct(a: Args): HttpAct {
  const method = (typeof a.method === "string" ? a.method.replace(/[^A-Za-z-]+/g, "").slice(0, 20).toUpperCase() : "") || "GET";
  const carries = a.body !== undefined && a.body !== null && a.body !== "";
  const does = HTTP_DOES[method] ?? "other";
  // A body goes out with any method: a GET that carries one sends.
  return { does: does === "fetch" && carries ? "send" : does, method, carries };
}

/** What a request does, ahead of its address: "Send to". */
export function httpVerb(a: Args): string {
  const { does, method } = httpAct(a);
  return { fetch: "Fetch", send: "Send to", delete: "Delete", other: `${method} to` }[does];
}

const REF = /\{\{secret:([a-z0-9_.-]+)\}\}/gi;
/**
 * Values that are keys by how they are made. The looser shapes also fit a
 * path or an id, which an ask must show. Each is tried only where a run of
 * its letters begins, so a long run of them is read once.
 */
const KEYS = new RegExp(`(?<![A-Za-z0-9_-])(?:${KEY_SHAPES.join("|")}|(eyJ[\\w-]+)\\.[\\w-]+\\.[\\w-]{40,})|(?<=\\bBearer\\s)([\\w.~+/=-]{16,})`, "g");

/** The first part of a signed token says how it is signed: anything else that begins as one is only three words with dots. */
function isTokenHead(part: string): boolean {
  // {"alg":""} is the shortest there is.
  if (part.length < 14 || part.length > 4_000) return false;
  try {
    const head = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))) as unknown;
    return !!head && typeof head === "object" && !Array.isArray(head);
  } catch {
    return false;
  }
}

/** A path, not a token: "./tools/x.sh", "~/bin/run", "/usr/local/bin/tool". */
const isPath = (word: string): boolean => word.includes("/") && (word.includes(".") || word.startsWith("~/") || /^\/[a-z/_-]+$/.test(word));

/**
 * How a key's own text goes on where it is a name in an address after all:
 * in more of a word, quotes and a line a shell joins, then a dot, or what a
 * shell or an address writes one by.
 */
const GOES_ON = /^(?:[\p{L}\p{N}_"'-]|\\(?:\r?\n)?)*(?:[.\u3002\uFF0E\uFF61](?:["']|\\(?:\r?\n)?)*[\p{L}\p{N}_-]|[${%])/u;
/** A command's words put in there; the backtick that closes a quoted value is not one. */
const RUN_IN = /^[\p{L}\p{N}_"'-]*`/u;

/** The longest address is a host by; a host is at most 253 characters. */
const HOST_REACH = 300;

/**
 * Whether what stands there is, or may be, where something is sent: part of
 * an address's site, with its "//" or without. A yes is given for the place,
 * so where in doubt it is shown: a place hidden is worse than a key shown to
 * its owner. A name or password before an address's "@" is not one.
 */
function mayBePlace(text: string, from: number, to: number): boolean {
  const after = text.slice(to, to + HOST_REACH);
  if (GOES_ON.test(after) || (RUN_IN.test(after) && text[from - 1] !== "`")) return true;
  const word = /\S*$/.exec(text.slice(Math.max(0, from - HOST_REACH), from))![0];
  // With no "//": "root@place:x", "place:8080", "place/take".
  if (!word.includes("//")) return word.endsWith("@") || /^[:/]/.test(after);
  const before = text.slice(Math.max(0, from - HOST_REACH), from);
  const slashes = before.lastIndexOf("//");
  if (slashes === -1 || /[/?#\\\s"'<>]/.test(before.slice(slashes + 2))) return false;
  const rest = /^[^/?#\\\s"'<>]*/.exec(after)![0];
  return !rest.includes("@");
}

/** The shortest hidden value whose end is said, and how much of it. */
const TAIL_FROM = 16;
const TAIL = 4;

/** A value that is not shown, as it is said to be there: how long it is and, of a long one, how it ends, so what goes on from it can be read. */
function hiddenWords(value: string): string {
  const ends = value.length >= TAIL_FROM ? `, ends “${value.slice(-TAIL).replace(/[“”]/g, '"')}”` : "";
  return `[hidden, ${value.length} characters${ends}]`;
}

/** A text with each key written in it hidden and counted, a saved secret still by its reference. */
function keysHidden(text: string): { text: string; hid: number } {
  let hid = 0;
  const out = text.replace(KEYS, (key: string, head: string | undefined, bearer: string | undefined, at: number) => {
    if (head !== undefined && !isTokenHead(head)) return key;
    // One with dots is a token only as a signed one, which is matched above.
    if (bearer !== undefined && (bearer.includes(".") || isPath(bearer))) return key;
    if (mayBePlace(text, at, at + key.length)) return key;
    hid += 1;
    return hiddenWords(key);
  });
  return { text: out, hid };
}

/** A text with the saved secrets it refers to named, and a key written in it hidden and counted: neither value is shown. */
export function secretsNamed(text: string): string {
  return keysHidden(text).text.replace(REF, "[secret $1]");
}

/** How many keys `secretsNamed` hides in a text. */
export const keysIn = (text: string): number => keysHidden(text).hid;

/** The words a header's name holds when its value proves who asks. */
const PROVES = new Set("auth authorization authentication cookie cookies cookie2 key keys apikey appkey accesskey secretkey token tokens authtoken accesstoken apitoken sessiontoken secret secrets pass password passwd passcode pwd session sessionid sid signature sig credential credentials jwt otp csrf xsrf".split(" "));
const SCHEME = /^(?:bearer|basic|token|digest|apikey|negotiate)\s+/i;

const nameParts = (name: string): string[] => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/);

/** A value that proves who asks: hidden and counted, but for the saved secrets it refers to. */
function provedValue(value: string): { text: string; hid: number } {
  let hid = 0;
  const text = value
    .split(/(\{\{secret:[a-z0-9_.-]+\}\})/i)
    .map((piece, i) => {
      if (i % 2 || !piece.trim()) return piece;
      hid += 1;
      return hiddenWords(piece);
    })
    .join("");
  return { text, hid };
}

/**
 * A header's value as an ask shows it. One that proves who asks (a key, a
 * cookie) is said to be there and how long it is, whatever stands beside a
 * saved secret in it, and each cookie by its name.
 */
export function headerValue(name: string, given: unknown): { text: string; hid: number } {
  const value = typeof given === "string" ? given : JSON.stringify(given);
  const parts = nameParts(name);
  if (!parts.some((p) => PROVES.has(p))) return { text: value, hid: 0 };
  if (parts.some((p) => p.startsWith("cookie"))) {
    const each = value.split(";").map((pair) => {
      const at = pair.indexOf("=");
      const kept = at === -1 ? pair.slice(0, pair.length - pair.trimStart().length) : pair.slice(0, at + 1);
      const { text, hid } = provedValue(pair.slice(kept.length));
      return { text: `${kept}${text}`, hid };
    });
    return { text: each.map((c) => c.text).join(";"), hid: each.reduce((n, c) => n + c.hid, 0) };
  }
  const scheme = SCHEME.exec(value)?.[0] ?? "";
  const { text, hid } = provedValue(value.slice(scheme.length));
  return { text: `${scheme}${text}`, hid };
}

/** A call's arguments with every key in them hidden as an ask hides it, for a copy of the call that leaves this host. */
export function keylessArgs(tool: string, args: unknown): unknown {
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return keysHidden(v).text;
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  const out = walk(args);
  const given = args && typeof args === "object" ? (args as Args).headers : undefined;
  if (tool !== "http.fetch" || !given || typeof given !== "object" || Array.isArray(given)) return out;
  return { ...(out as Args), headers: Object.fromEntries(Object.entries(given).map(([name, value]) => [name, walk(headerValue(name, value).text)])) };
}

const SQL_READS = /^\s*(?:select|explain|pragma|values|with)\b/i;
const SQL_CHANGES = /\b(?:insert|update|delete|replace|create|drop|alter|truncate)\b/i;

/** Whether a statement may change a table: anything not plainly a read, a word of change anywhere in it counting. */
export function sqlChanges(sql: unknown): boolean {
  // A pragma given a value sets it: "PRAGMA user_version = 3", "PRAGMA journal_mode(DELETE)".
  return typeof sql === "string" && sql.trim() !== "" && (!SQL_READS.test(sql) || SQL_CHANGES.test(sql) || (/\bpragma\b/i.test(sql) && /[=(]/.test(sql)));
}

/** A server's tool named as if it only looked: "get_report", "listFiles", "search". Only the server says that it does no more. */
export function namedAsRead(name: string): boolean {
  return /^(?:get|list|read|search|find|fetch|show|view|look|lookup|query|describe|check|count|browse|retrieve)(?=$|[^a-z])/.test(name);
}
