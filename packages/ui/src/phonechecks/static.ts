import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * The static ratchets (docs/phone-checks.md): what can be read off the
 * source with no browser. Each finding has a key a ratchet counts (the
 * file and what was written, never a line number, so an edit above it
 * changes nothing) and the place it was found, for the message.
 *
 * 1. Width checks: every place the dashboard or the kit asks how wide
 *    something is. There is to be one module that asks; until it exists
 *    every one is recorded, and a new one fails.
 * 2. Phone hides: a rule that takes something off the screen under a phone
 *    selector, a narrow query or a coarse pointer.
 * 3. Page scrollers: a vertical scroller written in the dashboard's own
 *    sheets or inline, where the rule is one scroller to a screen.
 */

export interface Finding {
  key: string;
  /** file:line */
  at: string;
}

const REPO = join(import.meta.dirname, "..", "..", "..", "..");
const ROOTS = ["packages/ui/src", "packages/kit/src"];

/**
 * The modules that may ask for a width: none yet. The one the architecture
 * plan adds (the kit's form factor) is named here when it lands, and its
 * checks leave the baseline.
 */
export const WIDTH_MODULES: readonly string[] = [];

/** Selectors that mean "on a phone" or "narrow" with no query round them: an attribute or class a script sets from a width. */
const PHONE_SELECTOR = /\[data-(phone|narrow)[\]=~|^$*]|--phone\b|\.is-narrow\b/;

function files(dir: string, keep: (name: string) => boolean): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && entry.name !== "dist" && entry.name !== "phonechecks") out.push(...files(path, keep));
    } else if (keep(entry.name)) out.push(path);
  }
  return out.sort();
}

const sheets = (roots = ROOTS): string[] => roots.flatMap((root) => files(join(REPO, root), (n) => n.endsWith(".css")));
const sources = (roots = ROOTS): string[] => roots.flatMap((root) => files(join(REPO, root), (n) => /\.tsx?$/.test(n) && !/\.(test|fixture)\.tsx?$/.test(n) && n !== "chrometest.ts"));
const named = (path: string): string => relative(REPO, path);
const squash = (s: string): string => s.replace(/\s+/g, " ").trim();

export interface Rule {
  /** The at-rules round it, outermost first. */
  within: string[];
  selector: string;
  declarations: Array<{ property: string; value: string; line: number }>;
  line: number;
}

export interface Sheet {
  rules: Rule[];
  /** Every at-rule with a block, where it opens. */
  atRules: Array<{ prelude: string; line: number }>;
}

/** A stylesheet as rules with the at-rules round each: enough of CSS for these checks (comments, strings, nesting). */
export function parseCss(text: string): Sheet {
  const rules: Rule[] = [], atRules: Sheet["atRules"] = [];
  const stack: Array<{ at?: string; rule?: Rule }> = [];
  let chunk = "", line = 1, chunkLine = 1;
  const declare = (): void => {
    const rule = [...stack].reverse().find((s) => s.rule)?.rule;
    const colon = chunk.indexOf(":");
    if (rule && stack.at(-1)?.rule === rule && colon > 0) rule.declarations.push({ property: squash(chunk.slice(0, colon)).toLowerCase(), value: squash(chunk.slice(colon + 1)).replace(/\s*!important$/i, ""), line: chunkLine });
    chunk = "";
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end < 0 ? text.length : end + 2;
      line += text.slice(i, stop).split("\n").length - 1;
      i = stop - 1;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== c) j += text[j] === "\\" ? 2 : 1;
      chunk += text.slice(i, j + 1);
      i = j;
      continue;
    }
    if (c === "\n") line++;
    if (c === "{") {
      const prelude = squash(chunk);
      if (prelude.startsWith("@")) {
        atRules.push({ prelude, line: chunkLine });
        stack.push({ at: prelude });
      } else {
        const rule: Rule = { within: stack.flatMap((s) => (s.at ? [s.at] : [])), selector: [...stack.flatMap((s) => (s.rule ? [s.rule.selector] : [])), prelude].join(" "), declarations: [], line: chunkLine };
        rules.push(rule);
        stack.push({ rule });
      }
      chunk = "";
    } else if (c === "}") {
      declare();
      stack.pop();
    } else if (c === ";") declare();
    else {
      if (!chunk.trim() && c.trim()) chunkLine = line;
      chunk += c;
    }
  }
  return { rules, atRules };
}

const asksWidth = (prelude: string): boolean => /^@container\b/.test(prelude) || (/^@media\b/.test(prelude) && /\b(width|inline-size)\b/.test(prelude));
/** Whether an at-rule holds only under some width: a maximum, `width <= n` or `n >= width`, or a minimum turned round by `not`. */
export function narrow(prelude: string): boolean {
  if (!/^@(media|container)\b/.test(prelude)) return false;
  return prelude.replace(/^@\w+/, "").split(",").some((query) => {
    const under = /max-(width|inline-size)/.test(query) || /\b(width|inline-size)\s*<=?/.test(query) || />=?\s*(width|inline-size)\b/.test(query);
    const over = /min-(width|inline-size)/.test(query) || /\b(width|inline-size)\s*>=?/.test(query) || /<=?\s*(width|inline-size)\b/.test(query);
    return /\bnot\b/.test(query) ? over : under;
  });
}
const touch = (prelude: string): boolean => /^@media\b/.test(prelude) && /(pointer:\s*coarse|hover:\s*none)/.test(prelude);

/** What a source line asks of a width, if anything. */
const ASKS: Array<[kind: string, RegExp]> = [
  ["matchMedia", /\bmatchMedia\s*\(/],
  ["a width query in a string", /\((max|min)-(width|inline-size)\s*:/],
  ["innerWidth", /\binnerWidth\b/],
];

export function widthChecks(): Finding[] {
  const out: Finding[] = [];
  for (const path of sheets()) {
    if (WIDTH_MODULES.includes(named(path))) continue;
    for (const at of parseCss(readFileSync(path, "utf8")).atRules) if (asksWidth(at.prelude)) out.push({ key: `${named(path)} | ${at.prelude}`, at: `${named(path)}:${at.line}` });
  }
  for (const path of sources()) {
    if (WIDTH_MODULES.includes(named(path))) continue;
    readFileSync(path, "utf8").split("\n").forEach((text, i) => {
      // A line of a comment says what the code does; it asks nothing.
      if (/^\s*(\/\/|\*|\/\*)/.test(text)) return;
      for (const [kind, pattern] of ASKS) if (pattern.test(text)) out.push({ key: `${named(path)} | ${kind}`, at: `${named(path)}:${i + 1}` });
    });
  }
  return out;
}

/** A declaration that takes what it is on off the screen. */
export function hides(property: string, value: string): boolean {
  if (property === "display") return value === "none";
  if (property === "visibility") return value === "hidden" || value === "collapse";
  if (property === "content-visibility") return value === "hidden";
  if (property === "opacity") return /^0(\.0+)?%?$/.test(value);
  if (/^(max-)?(height|width|block-size|inline-size)$/.test(property) || property === "font-size") return /^0(px|rem|em|%)?$/.test(value);
  return false;
}

export function phoneHides(): Finding[] {
  const out: Finding[] = [];
  for (const path of sheets()) {
    for (const rule of parseCss(readFileSync(path, "utf8")).rules) {
      const queries = rule.within.filter((at) => narrow(at) || touch(at));
      if (!queries.length && !PHONE_SELECTOR.test(rule.selector)) continue;
      const context = queries.length ? queries.join(" ") : "a phone selector";
      for (const d of rule.declarations) if (hides(d.property, d.value)) out.push({ key: `${named(path)} | ${context} | ${rule.selector.slice(0, 200)} | ${d.property}: ${d.value}`, at: `${named(path)}:${d.line}` });
    }
  }
  return out;
}

/** `overflow-y`, or the `overflow` shorthand's second (or only) word, when it scrolls. */
export function scrollsDown(property: string, value: string): boolean {
  const words = value.split(/\s+/);
  const y = property === "overflow-y" ? words[0] : property === "overflow" ? (words[1] ?? words[0]) : undefined;
  return y === "auto" || y === "scroll" || y === "overlay";
}

export function pageScrollers(): Finding[] {
  const out: Finding[] = [];
  const page = ["packages/ui/src"];
  for (const path of sheets(page)) {
    for (const rule of parseCss(readFileSync(path, "utf8")).rules) {
      for (const d of rule.declarations) if (scrollsDown(d.property, d.value)) out.push({ key: `${named(path)} | ${rule.selector.slice(0, 200)} | ${d.property}: ${d.value}`, at: `${named(path)}:${d.line}` });
    }
  }
  for (const path of sources(page)) {
    readFileSync(path, "utf8").split("\n").forEach((text, i) => {
      if (/\boverflow(Y)?\s*:\s*["'](auto|scroll)["']/.test(text)) out.push({ key: `${named(path)} | an inline style that scrolls`, at: `${named(path)}:${i + 1}` });
    });
  }
  return out;
}

export const STATIC_CHECKS = { widthChecks, phoneHides, pageScrollers } as const;
