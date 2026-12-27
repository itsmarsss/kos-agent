import { existsSync, readFileSync, statSync } from "node:fs";
import * as nodeModule from "node:module";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { parse, type Node } from "acorn";

import { isKernelTable } from "../tools/fence.js";
import { fold } from "./tableswork.js";

/**
 * What a script skill's own code says outright, read without running it:
 * what it loads from outside its folder, and which tables it names. Only
 * ahead of time, so the owner and the model hear of it before a run: what
 * holds the skill as it runs is Node's loader (imports.ts) and the copy of
 * the tables it is given (tables.ts).
 */
export interface SkillCode {
  /** The first thing outside the folder that it loads by name. */
  outside?: string;
  /** Its strings, a template's changing parts as `?`. */
  strings: string[];
  /** Every word in it that could be a table's name, folded. */
  words: Set<string>;
}

/** Most of a skill's own code that is parsed: this takes the host most of a second. */
export const MOST_PARSED = 4_000_000;

/** Where a path or a file: address leads from a folder; nothing for an address that names no file here. */
function pathOf(name: string, from: string): string | undefined {
  try {
    return name.startsWith("file:") ? fileURLToPath(name) : resolve(from, name.replace(/[?#].*$/, ""));
  } catch {
    return undefined;
  }
}

/** A skill's own code, from its entry on; its packages' code is not read. Throws past the most that is parsed. */
export function readCode(dir: string, entry: string): SkillCode {
  const out: SkillCode = { strings: [], words: new Set() };
  const seen = new Set<string>();
  const next = [entry];
  let bytes = 0;
  for (let file = next.pop(); file !== undefined; file = next.pop()) {
    if (seen.has(file) || !/\.(c|m)?js$/.test(file)) continue;
    seen.add(file);
    bytes += statSync(file).size;
    if (bytes > MOST_PARSED) throw new Error(`its own code is over ${MOST_PARSED / 1_000_000} MB, too much to look through before it is kept: make it smaller, or have its packages in its node_modules, which are not looked through`);
    const text = readFileSync(file, "utf8");
    for (const word of fold(text).match(/[a-z0-9_$\u0080-\uffff]+/g) ?? []) out.words.add(word);
    const { loads, strings } = saidIn(text);
    for (const s of strings) out.strings.push(s);
    for (const name of loads) {
      if (nodeModule.isBuiltin(name)) continue;
      if (/^(\.{0,2}\/|\.{1,2}$|file:)/.test(name)) {
        const path = pathOf(name, dirname(file));
        if (path !== dir && !path?.startsWith(dir + sep)) {
          out.outside ??= name;
          continue;
        }
        // As require finds it too, which leaves the ending off; one that is nowhere fails when it runs.
        const at = [path, `${path}.js`, `${path}.cjs`, join(path, "index.js")].find((p) => /\.(c|m)?js$/.test(p) && statSync(p, { throwIfNoEntry: false })?.isFile());
        if (at) next.push(at);
      } else if (!inFolder(dir, dirname(file), name)) out.outside ??= name;
    }
  }
  return out;
}

/** Whether a bare name can be found without leaving the folder: a package in it, or its own package.json's business. */
function inFolder(dir: string, from: string, name: string): boolean {
  const pkg = name.split("/").slice(0, name.startsWith("@") ? 2 : 1).join("/");
  for (let at = from; at === dir || at.startsWith(dir + sep); at = dirname(at)) {
    if (existsSync(join(at, "node_modules", pkg)) || existsSync(join(at, "package.json")) && (name.startsWith("#") || ownName(at) === pkg)) return true;
  }
  return false;
}

function ownName(at: string): unknown {
  try {
    return (JSON.parse(readFileSync(join(at, "package.json"), "utf8")) as { name?: unknown }).name;
  } catch {
    return undefined;
  }
}

/** The names a file loads by a plain string, and all its strings; none for one that does not parse, which its run says. */
function saidIn(code: string): { loads: string[]; strings: string[] } {
  const loads: string[] = [];
  const strings: string[] = [];
  const text = (node: unknown): void => {
    const n = node as { type?: string; value?: unknown; quasis?: { value: { cooked?: string } }[] } | null | undefined;
    if (n?.type === "Literal" && typeof n.value === "string") loads.push(n.value);
    else if (n?.type === "TemplateLiteral" && n.quasis?.length === 1) loads.push(n.quasis[0]!.value.cooked ?? "");
  };
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (typeof value !== "object" || value === null || typeof (value as Node).type !== "string") return;
    const node = value as Node & { source?: unknown; callee?: { type: string; name?: string }; arguments?: unknown[]; value?: unknown; quasis?: { value: { cooked?: string } }[] };
    if (node.type === "Literal" && typeof node.value === "string") strings.push(node.value);
    else if (node.type === "TemplateLiteral") strings.push((node.quasis ?? []).map((q) => q.value.cooked ?? "").join("?"));
    if (/^(Import|ExportNamed|ExportAll)(Declaration|Expression)$/.test(node.type)) text(node.source);
    else if (node.type === "CallExpression" && node.callee?.type === "Identifier" && node.callee.name === "require") text(node.arguments?.[0]);
    Object.values(node).forEach(visit);
  };
  for (const sourceType of ["module", "script"] as const) {
    try {
      visit(parse(code, { ecmaVersion: "latest", sourceType, allowReturnOutsideFunction: sourceType === "script", allowHashBang: true }));
      return { loads, strings };
    } catch {
      // Read the other way, or not at all.
    }
  }
  return { loads, strings };
}

/** A string that is a statement of SQL, by its first word. */
const STATEMENT = /^[\s(]*(?:(?:--[^\n]*\n|\/\*[\s\S]*?\*\/)\s*)*(?:select|with|insert|update|delete|replace|create|drop|alter|begin|explain|pragma)\b/i;
/** Where SQL names a table. */
const NAMED = /\b(?:from|join|into|replace\s+into|update(?:\s+or\s+[a-z]+)?(?=\s+["`[]?(?:main["`\]]?\s*\.\s*["`[]?)?[a-z_\u0080-\uffff][\w\u0080-\uffff]*["`\]]?\s+set\b)|table(?:\s+if\s+(?:not\s+)?exists)?|table_x?info\s*\()\s*["`'[]?(?:main["`\]]?\s*\.\s*["`[]?)?([a-z_\u0080-\uffff][\w\u0080-\uffff]*)/gi;

/** The tables the SQL among these strings names, folded. */
export function tablesIn(strings: readonly string[]): string[] {
  const out = new Set<string>();
  for (const s of strings) {
    if (!STATEMENT.test(s)) continue;
    // A name the statement gives its own subquery is no table's.
    const own = new Set([...s.matchAll(/\b([a-z_\u0080-\uffff][\w\u0080-\uffff]*)\s*(?:\([^()]*\)\s*)?as\s+(?:(?:not\s+)?materialized\s+)?\(/gi)].map((m) => fold(m[1]!)));
    for (const [, name] of s.matchAll(NAMED)) if (!own.has(fold(name!))) out.add(fold(name!));
    // Looked for in SQLite's own list, by name: not there, it would read as a table there is none of.
    if (/\bsqlite_(?:master|schema)\b/i.test(s)) for (const [, name] of s.matchAll(/'([a-z_]\w*)'/gi)) if (isKernelTable(name!)) out.add(name!.toLowerCase());
  }
  return [...out];
}

const escaped = (name: string): string => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Ways to be told the id a new row got. */
const ASKED = ["lastinsertrowid", "last_insert_rowid", "returning"];

/**
 * Whether this code puts rows in a table without giving their id, and never
 * learns it: only then may a row take another id than its copy gave it, as
 * the code can have stored that id nowhere. Read strictly, so what cannot be
 * told is no: every INSERT it has lists its columns, without the id; no
 * other SQL of its own names the table with its id, or all of its columns,
 * and none leaves a table's name to be filled in; and none is in a file.
 */
export function unnamedIn({ strings, words }: Pick<SkillCode, "strings" | "words">, table: string, key: string): boolean {
  if (ASKED.some((w) => words.has(w))) return false;
  const [name, id] = [fold(table), fold(key)];
  const inserts = new RegExp(`\\binto\\s+["\`[]?(?:main["\`\\]]?\\s*\\.\\s*["\`[]?)?${escaped(name)}(?![\\w$\\u0080-\\uffff])["\`\\]]?\\s*(\\([^()?*]*\\))?`, "g");
  let some = false;
  for (const raw of strings) {
    const s = fold(raw);
    if (/\.sql$/.test(s.trim()) || s.trim() === name) return false;
    const sql = STATEMENT.test(s);
    const words = new Set(s.match(/[a-z0-9_$\u0080-\uffff]+/g));
    if (!sql && !words.has(name)) continue;
    if (sql && /\b(?:from|join|into|update|table)\s*["`[]?\s*(?:\?|$)/.test(s)) return false;
    const mine = words.has(name);
    const elsewhere = !mine && tablesIn([s]).length > 0;
    if (elsewhere) continue;
    // Its id, by any name, or every column: of this table, or of one the string leaves open.
    const rest = s.replace(/\bcount\s*\(\s*\*\s*\)/g, "");
    if ([id, "rowid", "_rowid_", "oid"].some((w) => words.has(w)) || rest.includes("*") || /\bselect\b[^;]*\?[^;]*\bfrom\b/.test(rest)) return false;
    for (const [, columns] of s.matchAll(inserts)) {
      if (!columns) return false;
      some = true;
    }
  }
  return some;
}

/** KOS's own tables the SQL among these strings names: a skill has its copy of SQLite's list, so that one is not among them. */
export function kosTablesIn(strings: readonly string[]): string[] {
  return tablesIn(strings).filter((t) => isKernelTable(t) && !t.startsWith("sqlite_")).sort();
}

/** Why a skill has none of these, as its row, its run and SQLite itself say it. */
export function ownTables(names: readonly string[]): string {
  return isKernelTable(names[0]!) ? `${names.join(", ")}: ${names.length === 1 ? "KOS's own table" : "KOS's own tables"}, which no skill reads or writes` : `${names.join(", ")}: another project's, which this skill's code does not name`;
}
