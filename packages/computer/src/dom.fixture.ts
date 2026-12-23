import { INDEX_ROLES, type IndexElement, type IndexRole, type IndexState, type IndexTarget, type Point, type Region, type ScreenIndex, type Size } from "./protocol.js";

/**
 * A page as a stand-in Mac's screen, indexed as KOS for Mac indexes a
 * window: the fake devices (the tests' FakeDevice, the bench's and the
 * evals' Macs, whose screens are pages in a headless Chrome) answer a look
 * with it, so the ref path is exercised end to end without a Mac. The DOM
 * is mapped to the roles a Mac's index uses, trimmed and capped by the same
 * rules (docs/computer.md, The element index): what is off the screen or
 * says nothing is left out, words are cut, and a ref is never used twice.
 */

/** One element or run of words of a page, as scripts/lib/domscreen.mjs reads it there. */
export interface DomNode {
  /** The page's own number for the element: the same each time it is read while it is in the page. */
  key: number;
  /** The tag, lowercased; "#text" for words. */
  tag: string;
  type?: string;
  role?: string;
  /** What it is called: its label, its own words, a placeholder. */
  name?: string;
  value?: string;
  disabled?: boolean;
  focused?: boolean;
  checked?: boolean;
  selected?: boolean;
  expanded?: boolean;
  /** Says yes to a value set from outside and keeps what it held. */
  ignoresSet?: boolean;
  /** Takes no press of its own: the pointer presses it. */
  noPress?: boolean;
  /** A form's submit: what Return presses. */
  submits?: boolean;
  /** The open dialog it sits in, by name. */
  dialog?: string;
  /** Where it is drawn, in the page's pixels. */
  box: Region;
}

/** The budgets KOS for Mac keeps too (DeviceCore, IndexBudget). */
export const DOM_BUDGET = { controls: 80, name: 100, value: 60, text: 200, characters: 6_000, thinControls: 3, opaqueShare: 0.4 } as const;

const INPUT_ROLES: Readonly<Record<string, IndexRole>> = {
  button: "button",
  submit: "button",
  reset: "button",
  checkbox: "checkbox",
  radio: "radio",
  range: "slider",
  number: "spinbutton",
  search: "searchbox",
};

const TAG_ROLES: Readonly<Record<string, IndexRole>> = { button: "button", summary: "button", a: "link", textarea: "textbox", select: "combobox", option: "option", "#text": "text", h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading" };

/** Tags that draw what no index reads: a look at mostly these goes with its picture. */
const OPAQUE = new Set(["canvas", "video", "iframe", "embed", "object"]);

/** What a DOM element is in the index's words, or nothing for one it leaves out. */
export function domRole(node: Pick<DomNode, "tag" | "type" | "role">): IndexRole | undefined {
  const asked = node.role?.trim().toLowerCase();
  if (asked && asked !== "text" && asked !== "heading" && (INDEX_ROLES as readonly string[]).includes(asked)) return asked as IndexRole;
  if (node.tag === "input") return node.type === "hidden" ? undefined : (INPUT_ROLES[node.type ?? "text"] ?? "textbox");
  return TAG_ROLES[node.tag];
}

function cut(s: string | undefined, max: number): string {
  const one = (s ?? "").replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

function states(node: DomNode, role: IndexRole): IndexState[] {
  const out: IndexState[] = [];
  if (node.disabled) out.push("disabled");
  if (node.focused) out.push("focused");
  if (role === "checkbox" || role === "radio" || role === "switch") out.push(node.checked ? "checked" : "unchecked");
  if (node.selected) out.push("selected");
  if (node.expanded !== undefined) out.push(node.expanded ? "expanded" : "collapsed");
  if (node.type === "password") out.push("secure");
  if (node.submits) out.push("default");
  return out;
}

const VALUED = new Set<IndexRole>(["textbox", "searchbox", "combobox", "slider", "spinbutton"]);

/** A page's refs: an element keeps its ref while it is in the page, and a ref is never given to another. */
export class DomScreen {
  private readonly byKey = new Map<number, string>();
  private current = new Map<string, DomNode>();
  private next = 1;

  /** The index of a page read just now, in a screen of `space`; the refs it lists are the ones that hold until the next. */
  index(nodes: readonly DomNode[], space: Size): ScreenIndex {
    const elements: IndexElement[] = [];
    const listed = new Map<string, DomNode>();
    let total = 0;
    let characters = 0;
    let opaque = 0;
    let cutShort = false;
    const said = new Set<string>();
    for (const node of nodes) {
      const box = visible(node.box, space);
      if (!box) continue;
      if (OPAQUE.has(node.tag)) opaque += box.width * box.height;
      const role = domRole(node);
      if (!role) continue;
      const words = role === "text" || role === "heading";
      const name = cut(node.name, words ? DOM_BUDGET.text : DOM_BUDGET.name);
      // Words a control already said as its name are not said again, and a press with no name says nothing to press.
      if (words ? !name || said.has(name) : !name && (role === "button" || role === "link" || role === "menuitem")) continue;
      if (!words) total++;
      if (!words && listed.size >= DOM_BUDGET.controls) continue;
      const secure = node.type === "password";
      const value = !secure && VALUED.has(role) ? cut(node.value, DOM_BUDGET.value) : "";
      characters += name.length + value.length + 12;
      if (characters > DOM_BUDGET.characters) {
        cutShort = true;
        break;
      }
      said.add(name);
      const group = node.dialog ? { dialog: cut(node.dialog, 60) } : {};
      if (words) {
        elements.push({ role, name, ...group });
        continue;
      }
      const ref = this.byKey.get(node.key) ?? `e${this.next++}`;
      this.byKey.set(node.key, ref);
      listed.set(ref, node);
      const state = states(node, role);
      elements.push({ ref, role, ...(name ? { name } : {}), ...(value ? { value } : {}), ...(state.length ? { states: state } : {}), frame: box, ...group });
    }
    this.current = listed;
    const thin = listed.size < DOM_BUDGET.thinControls || opaque >= DOM_BUDGET.opaqueShare * space.width * space.height;
    return { elements, total, ...(cutShort ? { cut: true } : {}), ...(thin ? { thin: true } : {}), keys: standing(nodes) };
  }

  /** The element a ref of the last index names; undefined for one that no longer holds. */
  nodeOf(ref: string): DomNode | undefined {
    return this.current.get(ref);
  }
}

/** A page's node as a control by role and name, named or not; undefined for words and what the index leaves out. */
function controlOf(node: DomNode): IndexTarget | undefined {
  const role = domRole(node);
  if (!role || role === "text" || role === "heading") return undefined;
  const name = cut(node.name, DOM_BUDGET.name);
  return { role, ...(name ? { name } : {}) };
}

/** What has the keyboard on a page, and the button Return presses: what a key is judged by, and checked against as it is pressed. */
export function standing(nodes: readonly DomNode[]): { focused?: IndexTarget; default?: IndexTarget } {
  const focused = nodes.map((n) => (n.focused ? controlOf(n) : undefined)).find(Boolean);
  const submits = nodes.map((n) => (n.submits ? controlOf(n) : undefined)).find(Boolean);
  return { ...(focused ? { focused } : {}), ...(submits ? { default: submits } : {}) };
}

/** The control a page draws at a point: the last drawn there, whatever words it holds; undefined for none. */
export function controlAt(nodes: readonly DomNode[], p: Point): IndexTarget | undefined {
  const under = nodes.filter((n) => p.x >= n.box.x && p.y >= n.box.y && p.x < n.box.x + n.box.width && p.y < n.box.y + n.box.height);
  return under.map(controlOf).filter(Boolean).at(-1);
}

/** Whether two accounts of a control agree; `none` is the account of nothing being there. */
export function sameControl(a: IndexTarget | undefined, expect: unknown): boolean {
  if (typeof expect !== "object" || expect === null) return true;
  const { role, name } = expect as { role?: unknown; name?: unknown };
  return (a?.role ?? "none") === role && (a?.name ?? "") === (typeof name === "string" ? name : "");
}

/** The part of a box that is on the screen, or nothing when too little of it is to press. */
function visible(box: Region, space: Size): Region | undefined {
  const x = Math.max(0, box.x);
  const y = Math.max(0, box.y);
  const right = Math.min(space.width, box.x + box.width);
  const bottom = Math.min(space.height, box.y + box.height);
  return right - x >= 4 && bottom - y >= 4 ? { x, y, width: right - x, height: bottom - y } : undefined;
}

/**
 * Whether an element is still what a call was judged to press: the same
 * role, and the same name where one was expected. A device checks this
 * before it acts on a ref, so what was approved is what is pressed.
 */
export function stillIs(node: DomNode, expect: unknown): boolean {
  if (typeof expect !== "object" || expect === null) return true;
  const { role, name } = expect as { role?: unknown; name?: unknown };
  return domRole(node) === role && (typeof name !== "string" || cut(node.name, DOM_BUDGET.name) === name);
}
