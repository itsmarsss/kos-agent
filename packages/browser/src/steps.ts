import { PRESS_TIMES_MAX } from "@kos/shared";

import { parseKeys } from "./keys.js";

/**
 * The gestures a run of browser steps is made of, checked before any runs.
 *
 * A target is a ref from the last look ("@e12") or a CSS selector. A step
 * is an object with exactly one key; anything else is refused with where it
 * went wrong, so a malformed run never half-happens.
 */

export type Step =
  | { open: string }
  | { go: "back" | "forward" | "reload" }
  | { click: string }
  | { dblclick: string }
  | { rightclick: string }
  | { drag: { from: DragEnd; to: DragEnd } }
  | { hover: string }
  | { fill: Words }
  | { type: Words }
  | { press: string | { key: string; times: number } }
  | { set: { target: string; value: string } }
  | { select: { target: string; values: string[] } }
  | { check: string }
  | { uncheck: string }
  | { scroll: string }
  | { wait: number | WaitFor | { sleep: number } }
  | { read: { scope?: string } }
  | { dialog: { accept: boolean; text?: string } };

/**
 * What a fill or a type puts in a field: the text given, or, with `after`,
 * what the page shows after that label when the step runs, to the end of
 * its line (a code to copy, a reference). `text` is empty until then.
 */
export interface Words {
  target: string;
  text: string;
  after?: string;
}

/** The longest label a copy is found by, and the most it copies. */
export const AFTER_MAX = 80;
export const COPIED_MAX = 500;

/**
 * The words after a label in a page's text, to the end of their line, or
 * the next line with words when the label ends its own. Nothing when the
 * label is not there or nothing follows it.
 */
export function wordsAfter(text: string, label: string): string | undefined {
  const at = text.indexOf(label);
  if (at < 0) return undefined;
  const [same = "", ...below] = text.slice(at + label.length).split("\n");
  const found = [same, ...below].map((l) => l.trim()).find((l, i) => l !== "" || i > 1);
  return found ? found.slice(0, COPIED_MAX) : undefined;
}

/**
 * Where a drag begins or ends: an element's middle, or a place on it given
 * as fractions of its box (x 0 at its left edge and 1 at its right, y 0 at
 * its top and 1 at its bottom), as a slider's track or a canvas needs.
 */
export type DragEnd = string | { target: string; x: number; y: number };

/**
 * A wait for something on the page: words to appear, an element, or words to
 * go. `ms` is the most it may take, handed down from the call's one budget;
 * the page's own limit when absent. Never read from the model's input.
 */
export type WaitFor = ({ text: string } | { selector: string } | { gone: string }) & { ms?: number };

/** The longest one wait for something on the page takes. */
export const WAIT_FOR_MS = 15_000;

export const STEP_KEYS = ["open", "go", "click", "dblclick", "rightclick", "drag", "hover", "fill", "type", "press", "set", "select", "check", "uncheck", "scroll", "wait", "read", "dialog"] as const;

/** Steps that only look or move about: they run without asking. The rest act on the page. */
const READING_STEPS: ReadonlySet<string> = new Set(["open", "go", "hover", "scroll", "wait", "read", "dialog"]);

/** Whether a step does anything to the page, as touchesPage counts a call's: all but the ones that only look or move about. */
export function actsOnPage(step: Step): boolean {
  return !READING_STEPS.has(Object.keys(step)[0] ?? "");
}

/** The longest a step may wait. */
export const WAIT_MAX_MS = 30_000;

/**
 * Whether a run of steps does anything to the page. Decided on the raw
 * input, before the steps are parsed, so a shape the parser would refuse
 * counts as touching: an unreadable step never runs unasked. The steps are
 * `actions`, or `steps` by their older name; a call giving both is refused
 * when it runs, and counts as touching here.
 */
export function touchesPage(input: Record<string, unknown>): boolean {
  if (input["actions"] !== undefined && input["steps"] !== undefined) return true;
  const steps = input["actions"] ?? input["steps"];
  if (!Array.isArray(steps) || steps.length === 0) return true;
  return steps.some((s) => {
    if (!s || typeof s !== "object" || Array.isArray(s)) return true;
    const keys = Object.keys(s as object);
    return keys.length !== 1 || !READING_STEPS.has(keys[0]!);
  });
}

/**
 * Whether a key activates something by itself: Enter, Return or Space, alone
 * or with others held, which press whatever has the keyboard; or a letter or
 * digit with Alt, Control or Meta, which a page's accesskey or shortcut
 * answers wherever the keyboard is. One that cannot be read is no such key;
 * the press says so when it runs.
 */
function activates(keys: string): boolean {
  try {
    const { key, modifiers } = parseKeys(keys);
    return key === "Enter" || key === " " || ((modifiers & 7) !== 0 && /^[a-z0-9]$/i.test(key));
  } catch {
    return false;
  }
}

/** One step, checked: exactly one known key with the right shape of value. */
export function parseStep(raw: unknown, at: number): Step {
  const where = `step ${at + 1}`;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`${where}: must be an object with one of ${STEP_KEYS.join(", ")}`);
  const keys = Object.keys(raw as object);
  const key = keys.find((k) => (STEP_KEYS as readonly string[]).includes(k));
  if (!key || keys.length !== 1) throw new Error(`${where}: must have exactly one of ${STEP_KEYS.join(", ")}`);
  const value = (raw as Record<string, unknown>)[key];
  const str = (what: string): string => {
    if (typeof value !== "string" || !value.trim()) throw new Error(`${where}: ${key} wants ${what}`);
    return value.trim();
  };
  const record = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  // `selector` is the older name for a target, still taken.
  const target = (): string => {
    const t = record?.["target"] ?? record?.["selector"];
    if (typeof t !== "string" || !t.trim()) throw new Error(`${where}: ${key} wants {target, ...} with a @ref or CSS selector`);
    return t.trim();
  };
  switch (key) {
    case "open":
      return { open: str("a url") };
    case "go":
      if (value !== "back" && value !== "forward" && value !== "reload") throw new Error(`${where}: go wants "back", "forward" or "reload"`);
      return { go: value };
    case "drag": {
      const end = (v: unknown): DragEnd | undefined => {
        if (typeof v === "string") return v.trim() || undefined;
        const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
        const t = o?.["target"];
        const [x, y] = [o?.["x"] ?? 0.5, o?.["y"] ?? 0.5];
        const within = (n: unknown): n is number => typeof n === "number" && n >= 0 && n <= 1;
        return typeof t === "string" && t.trim() && within(x) && within(y) ? { target: t.trim(), x, y } : undefined;
      };
      const [from, to] = [end(record?.["from"]), end(record?.["to"])];
      if (from === undefined || to === undefined) throw new Error(`${where}: drag wants {from, to}, each a @ref or CSS selector, or {target, x, y} for a place on it (x and y from 0 to 1)`);
      return { drag: { from, to } };
    }
    case "set": {
      const v = record?.["value"];
      if (typeof v !== "string" && typeof v !== "number") throw new Error(`${where}: set wants {target, value}`);
      return { set: { target: target(), value: String(v).trim() } };
    }
    case "click":
    case "dblclick":
    case "rightclick":
    case "hover":
    case "check":
    case "uncheck": {
      const t = str("a @ref or CSS selector");
      return { [key]: t } as Step;
    }
    case "fill":
    case "type": {
      const words = record?.["text"];
      const after = record?.["after"];
      if (after !== undefined) {
        if (words !== undefined && words !== "") throw new Error(`${where}: ${key} wants text, or after (a label on the page whose words to copy), not both`);
        if (typeof after !== "string" || !after.trim() || after.length > AFTER_MAX) throw new Error(`${where}: ${key} wants after as the label on the page the words follow, like "Code:", at most ${AFTER_MAX} characters`);
        return { [key]: { target: target(), text: "", after } } as Step;
      }
      if (typeof words !== "string") throw new Error(`${where}: ${key} wants {target, text}, or {target, after} to copy what the page shows after a label`);
      return { [key]: { target: target(), text: words } } as Step;
    }
    case "press": {
      if (!record) return { press: str("a key, like Enter or Meta+a") };
      const [key, times] = [record["key"], record["times"] ?? 1];
      if (typeof key !== "string" || !key.trim() || typeof times !== "number" || !Number.isInteger(times) || times < 1 || times > PRESS_TIMES_MAX) throw new Error(`${where}: press wants a key, like Enter or Meta+a, or {key, times} with times from 1 to ${PRESS_TIMES_MAX}`);
      if (times > 1 && activates(key)) throw new Error(`${where}: Enter, Space and a shortcut (Alt, Control or Meta with a letter) act on whatever answers them, which the first press may change, so they are pressed once a step`);
      return { press: times === 1 ? key.trim() : { key: key.trim(), times } };
    }
    case "select": {
      const many = Array.isArray(record?.["values"]) ? (record!["values"] as unknown[]).filter((x): x is string => typeof x === "string") : [];
      const one = typeof record?.["value"] === "string" ? [record["value"] as string] : [];
      const values = [...many, ...one];
      if (values.length === 0) throw new Error(`${where}: select wants {target, values}`);
      return { select: { target: target(), values } };
    }
    case "scroll":
      return { scroll: str(`"up", "down", "top", "bottom", or a @ref to bring into view`) };
    case "wait": {
      if (typeof value === "number") {
        if (!Number.isFinite(value) || value < 0 || value > WAIT_MAX_MS) throw new Error(`${where}: wait wants milliseconds, up to ${WAIT_MAX_MS}`);
        return { wait: value };
      }
      // A plain pause, for when the time itself is the point: nothing the page does ends it.
      const sleep = record?.["sleep"];
      if (sleep !== undefined) {
        if (typeof sleep !== "number" || !Number.isFinite(sleep) || sleep < 0 || sleep > WAIT_MAX_MS) throw new Error(`${where}: wait wants {sleep: milliseconds}, up to ${WAIT_MAX_MS}`);
        return { wait: { sleep } };
      }
      for (const kind of ["text", "selector", "gone"] as const) {
        const v = record?.[kind];
        if (typeof v === "string" && v.trim()) return { wait: { [kind]: v.trim() } as { text: string } };
      }
      throw new Error(`${where}: wait wants milliseconds, {sleep: milliseconds}, {text}, {selector} or {gone}`);
    }
    case "read": {
      // A step is checked when the call is and again as the run takes it: one already checked reads the same.
      if (value === true || (record && record["scope"] === undefined)) return { read: {} };
      const scope = typeof value === "string" ? value : record?.["scope"];
      if (typeof scope !== "string" || !scope.trim()) throw new Error(`${where}: read wants true for the page's text, or a CSS selector for one part of it`);
      return { read: { scope: scope.trim() } };
    }
    case "dialog": {
      if (value === "accept" || value === "dismiss") return { dialog: { accept: value === "accept" } };
      if (record && typeof record["accept"] === "boolean") {
        return { dialog: { accept: record["accept"], ...(typeof record["text"] === "string" ? { text: record["text"] } : {}) } };
      }
      throw new Error(`${where}: dialog wants "accept", "dismiss" or {accept, text}`);
    }
    default:
      throw new Error(`${where}: unknown step`);
  }
}
