import { createHash } from "node:crypto";

import type { Tool } from "@modelcontextprotocol/sdk/types.js";

/** An object's text with its keys in order, so two spellings of one entry are one. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value !== "object" || value === null) return JSON.stringify(value) ?? "null";
  return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
}

/** Two entries, or two tools, are the same when these are. */
export const hash = (value: unknown): string => createHash("sha256").update(canonical(value)).digest("hex");

/** A tool as the owner marks it: what it says it does, and what it takes. */
export const toolHash = (tool: Tool): string => hash([tool.description ?? "", tool.inputSchema]);
