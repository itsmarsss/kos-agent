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
/** Values that are keys by how they are made. The looser shapes also fit a path or an id, which an ask must show. */
const KEYS = new RegExp(`(?<![A-Za-z0-9_-])(?:${KEY_SHAPES.join("|")})|\\beyJ[\\w-]+\\.[\\w-]+\\.[\\w-]+|(?<=\\bBearer\\s)[\\w.~+/=-]{16,}`, "g");

/** A text with the saved secrets it refers to named, and a key written in it hidden and counted: neither value is shown. */
export function secretsNamed(text: string): string {
  return text.replace(KEYS, (key) => `[hidden, ${key.length} characters]`).replace(REF, "[secret $1]");
}

/** How many keys `secretsNamed` hides in a text. */
export const keysIn = (text: string): number => text.match(KEYS)?.length ?? 0;

const SQL_READS = /^\s*(?:select|explain|pragma|values|with)\b/i;
const SQL_CHANGES = /\b(?:insert|update|delete|replace|create|drop|alter|truncate)\b/i;

/** Whether a statement may change a table: anything not plainly a read, a word of change anywhere in it counting. */
export function sqlChanges(sql: unknown): boolean {
  return typeof sql === "string" && sql.trim() !== "" && (!SQL_READS.test(sql) || SQL_CHANGES.test(sql));
}

/** A server's tool named as if it only looked: "get_report", "listFiles", "search". Only the server says that it does no more. */
export function namedAsRead(name: string): boolean {
  return /^(?:get|list|read|search|find|fetch|show|view|look|lookup|query|describe|check|count|browse|retrieve)(?=$|[^a-z])/.test(name);
}
