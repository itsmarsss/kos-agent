/**
 * A page as the model reads it.
 *
 * Chrome's own accessibility tree is the source: the role and name a screen
 * reader would announce, computed by the browser rather than guessed from
 * the markup. Each line that stands for an element carries a ref, and a ref
 * stays the same for the same element while its document lives, so a plan
 * made from one look still points at the right things three steps later.
 */

export interface AxValue {
  value?: unknown;
}

export interface AxProperty {
  name: string;
  value: AxValue;
}

/** A node of `Accessibility.getFullAXTree`, as much of it as is read here. */
export interface AxNode {
  nodeId: string;
  ignored?: boolean;
  role?: AxValue;
  name?: AxValue;
  value?: AxValue;
  properties?: AxProperty[];
  childIds?: string[];
  parentId?: string;
  backendDOMNodeId?: number;
}

/** Refs for one document: an element keeps its ref, a new one gets the next. */
export class Refs {
  private readonly byNode = new Map<string, string>();
  private readonly byRef = new Map<string, { node: number; via: string }>();
  private next = 1;

  /** The ref of an element by its backend node and the part of the tab that holds it ("" for the tab's own; see frames.ts). */
  refOf(node: number, via = ""): string {
    const key = `${via}/${node}`;
    const known = this.byNode.get(key);
    if (known) return known;
    const ref = `e${this.next++}`;
    this.byNode.set(key, ref);
    this.byRef.set(ref, { node, via });
    return ref;
  }

  nodeOf(ref: string): { node: number; via: string } | undefined {
    return this.byRef.get(ref);
  }

  /** A new document: its elements are new, and so are their refs. */
  clear(): void {
    this.byNode.clear();
    this.byRef.clear();
    this.next = 1;
  }
}

/** How many controls the index names before it says how many more there are. */
export const INDEX_MAX = 60;
/** How long the whole tree may run before it is cut. */
export const TREE_MAX = 24_000;

/** Roles a reader can act on. */
const CONTROLS = new Set([
  "button",
  "link",
  "textbox",
  "searchbox",
  "combobox",
  "listbox",
  "checkbox",
  "radio",
  "switch",
  "slider",
  "spinbutton",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "tab",
  "option",
  "treeitem",
]);

/** Roles that say nothing of their own: unnamed, their children stand in their place. */
const HOLLOW = new Set(["generic", "none", "presentation", "group", "LayoutTable", "LayoutTableRow", "LayoutTableCell", "Section", "paragraph"]);

/** Never shown: the page itself, and the pieces Chrome splits text into. */
const UNSEEN = new Set(["RootWebArea", "InlineTextBox", "LineBreak"]);

/** How much of a dialog's name heads its controls: a dialog named by its whole text says it all once. */
const DIALOG_NAME_MAX = 60;

/** Roles whose controls are what the page is waiting on, so they come first. */
const MODAL = new Set(["dialog", "alertdialog"]);

/** Roles that hold a value worth saying. */
const VALUED = new Set(["textbox", "searchbox", "combobox", "spinbutton", "slider"]);

/** What a secret field's value reads as: a password's, a card's, a one-time code's. */
export const HIDDEN_VALUE = "(hidden)";

/** Labels and names of fields that hold a secret. inpage.ts keeps its own copy, as page code cannot import. */
const SECRET_NAMED = /password|passcode|passphrase|card|cvc|cvv|csc|security.?code|social.?security|token|api.?key|secret|(^|[^a-z])(pin|otp|ssn)([^a-z]|$)/i;

/** Autocomplete tokens of fields that hold a secret. */
const SECRET_AUTOCOMPLETE = /^(cc-.*|current-password|new-password|one-time-code)$/;

/**
 * Whether a field holds a secret, by its markup: a password input, an
 * autocomplete that names a card, a password or a one-time code, or a name
 * or id that says so. The tree alone cannot tell a card number's box from a
 * search box, so the page is asked for these.
 */
export function secretField(attributes: Record<string, string>): boolean {
  if ((attributes["type"] ?? "").toLowerCase() === "password") return true;
  if ((attributes["autocomplete"] ?? "").toLowerCase().split(/\s+/).some((token) => SECRET_AUTOCOMPLETE.test(token))) return true;
  return SECRET_NAMED.test(`${attributes["name"] ?? ""} ${attributes["id"] ?? ""}`);
}

/** Whether a node's role holds a value, and it has one to say. */
export function holdsValue(node: AxNode): boolean {
  return VALUED.has(text(node.role, 40)) && text(node.value, 1) !== "";
}

/** A control's value as it is said: none for a role that holds none, and never a secret's. */
function valueOf(node: AxNode, role: string, name: string): string {
  if (!VALUED.has(role)) return "";
  const value = text(node.value, 60);
  // Chrome reads a password field out as bullets, one per character: a length is a secret's too.
  const masked = /^•+$/.test(String(node.value?.value ?? ""));
  return value && (masked || SECRET_NAMED.test(name)) ? HIDDEN_VALUE : value;
}

function text(v: AxValue | undefined, max: number): string {
  const raw = v?.value;
  if (typeof raw !== "string" && typeof raw !== "number") return "";
  const s = String(raw).replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function quoted(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function prop(node: AxNode, name: string): unknown {
  return node.properties?.find((p) => p.name === name)?.value.value;
}

/** What a control is like right now: checked, expanded, disabled. */
function states(node: AxNode): string[] {
  const out: string[] = [];
  const checked = prop(node, "checked");
  if (checked === "true" || checked === true) out.push("checked");
  else if (checked === "mixed") out.push("mixed");
  else if (checked === "false" || checked === false) out.push("unchecked");
  const pressed = prop(node, "pressed");
  if (pressed === "true" || pressed === true) out.push("pressed");
  const expanded = prop(node, "expanded");
  if (expanded === true) out.push("expanded");
  else if (expanded === false) out.push("collapsed");
  if (prop(node, "selected") === true) out.push("selected");
  if (prop(node, "disabled") === true) out.push("disabled");
  if (prop(node, "focused") === true) out.push("focused");
  const level = prop(node, "level");
  if (typeof level === "number") out.push(`level ${level}`);
  return out;
}

function clip(s: string, max: number): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/** One element as a line: role, name, state, value, and its ref. */
function describe(role: string, name: string, state: string[], value: string, ref: string): string {
  return `${role}${name ? ` ${quoted(clip(name, 100))}` : ""}${state.length ? ` [${state.join(", ")}]` : ""}${value ? ` = ${quoted(clip(value, 60))}` : ""}${ref ? ` @${ref}` : ""}`;
}

/** A node as one line, with its ref when it is an element, and the ref and name it gives. */
function lineOf(node: AxNode, role: string, refs: Refs): { line: string; ref: string; name: string } {
  const ref = node.backendDOMNodeId !== undefined ? refs.refOf(node.backendDOMNodeId) : "";
  const name = text(node.name, 100);
  return { line: describe(role, name, states(node), valueOf(node, role, name), ref), ref, name };
}

interface Walked {
  node: AxNode;
  role: string;
  depth: number;
  /** The dialog it sits in, by name, when it sits in one. */
  dialog?: string;
}

/** Every node in reading order, with how deep it is among the nodes shown and the dialog it is in. */
function walk(nodes: AxNode[]): Walked[] {
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const roots = nodes.filter((n) => !n.parentId || !byId.has(n.parentId));
  const out: Walked[] = [];
  const seen = new Set<string>();
  const visit = (node: AxNode, depth: number, dialog: string | undefined): void => {
    if (seen.has(node.nodeId)) return;
    seen.add(node.nodeId);
    const role = text(node.role, 40);
    const shown = !node.ignored && role !== "" && !UNSEEN.has(role) && !(HOLLOW.has(role) && !text(node.name, 1));
    const inside = !node.ignored && MODAL.has(role) ? text(node.name, DIALOG_NAME_MAX) || role : dialog;
    if (shown) out.push({ node, role, depth, ...(inside !== undefined ? { dialog: inside } : {}) });
    for (const id of node.childIds ?? []) {
      const child = byId.get(id);
      if (child) visit(child, shown ? depth + 1 : depth, inside);
    }
  };
  for (const root of roots) visit(root, 0, undefined);
  return out;
}

export interface PageIndex {
  /** One line per control, a dialog's first. */
  lines: string[];
  /** How many there were before the cap. */
  total: number;
  /** The element each listed ref stands for, as the lines name it. */
  refs: RefNames;
}

/** An element a look lists by ref: its role and name as a reader hears them, taken from the tree, never from the page's text. */
export interface RefName {
  role: string;
  name: string;
}

/** The elements a look lists, by ref. */
export type RefNames = Record<string, RefName>;

/** A control the index names: what it is, as a reader hears it, and its element. */
export interface Control {
  node: number;
  /** The part of the tab that holds it, for an element in a frame of another process (frames.ts): none for the tab's own. */
  via?: string;
  role: string;
  name: string;
  states: string[];
  value?: string;
  /** The dialog it sits in, by name. */
  dialog?: string;
  /** Links of the same label folded into this one. */
  more?: number;
}

/** The controls of a tree, in reading order, links of one label folded into the first and unlabeled ones left out. */
export function controlsOf(nodes: AxNode[]): { controls: Control[]; total: number } {
  const controls: Control[] = [];
  const links = new Map<string, Control>();
  for (const { node, role, dialog } of walk(nodes)) {
    if (!CONTROLS.has(role) || node.backendDOMNodeId === undefined) continue;
    const name = text(node.name, 100);
    if (!name && role === "link") continue;
    const control: Control = { node: node.backendDOMNodeId, role, name, states: states(node), ...(VALUED.has(role) ? { value: valueOf(node, role, name) } : {}), ...(dialog !== undefined ? { dialog } : {}) };
    if (role === "link") {
      const same = links.get(`${dialog ?? ""}|${name}`);
      if (same) {
        same.more = (same.more ?? 0) + 1;
        continue;
      }
      links.set(`${dialog ?? ""}|${name}`, control);
    }
    controls.push(control);
  }
  return { controls, total: controls.length };
}

/**
 * What can be acted on, one line each: role, label, state and ref. A dialog's
 * controls come first, under its name, since a page with a dialog open is
 * waiting on it (a cookie banner is the usual one). Links with the same label
 * are folded into one line that says how many more there are; buttons are
 * not, as the second "Add to cart" is a different thing to add. Refs are
 * given in reading order.
 */
export function indexOf(controls: Control[], total: number, refs: Refs, max = INDEX_MAX): PageIndex {
  const groups = new Map<string, Listed[]>();
  for (const c of controls) {
    const key = c.dialog ?? "";
    const lines = groups.get(key) ?? [];
    groups.set(key, lines);
    const ref = refs.refOf(c.node, c.via);
    const line = describe(c.role, c.name, c.states, VALUED.has(c.role) ? (c.value ?? "") : "", ref);
    // Named as the line names it: cut where the model's line is cut.
    lines.push({ line: c.more ? `${line} (+${c.more} more like it)` : line, ref, named: { role: c.role, name: clip(c.name, 100) } });
  }
  const ordered: Listed[] = [];
  for (const [dialog, lines] of groups) {
    if (!dialog) continue;
    ordered.push({ line: `In the dialog ${quoted(clip(dialog, DIALOG_NAME_MAX))}:` }, ...lines.map((l) => ({ ...l, line: `  ${l.line}` })));
  }
  const page = groups.get("") ?? [];
  if (ordered.length && page.length) ordered.push({ line: "On the page:" });
  ordered.push(...page);
  const kept = cap(ordered, max);
  const named: RefNames = {};
  for (const l of kept) if (l.ref && l.named) named[l.ref] = l.named;
  return { lines: kept.map((l) => l.line), total, refs: named };
}

/** A line of the index: a heading, or a control's line with its ref and what it is. */
interface Listed {
  line: string;
  ref?: string;
  named?: RefName;
}

/** The first `max` controls, the dialog headings around them kept. */
function cap(lines: Listed[], max: number): Listed[] {
  const out: Listed[] = [];
  let controls = 0;
  for (const item of lines) {
    const heading = item.ref === undefined;
    if (!heading && controls >= max) break;
    out.push(item);
    if (!heading) controls++;
  }
  // A heading with nothing under it says nothing.
  while (out.length && out[out.length - 1]!.ref === undefined) out.pop();
  return out;
}

/**
 * The whole page as an indented outline: headings, text, landmarks and
 * controls, each element with its ref. Text a control already says as its
 * name is not said again under it. Cut at `maxChars`.
 */
export function treeOf(nodes: AxNode[], refs: Refs, maxChars = TREE_MAX): { text: string; cut: boolean; refs: RefNames } {
  const out: string[] = [];
  const named: RefNames = {};
  let size = 0;
  const said: string[] = [];
  /** How deep the secret field being passed is: what it holds is drawn inside it too, as its text. */
  let secretAt: number | undefined;
  for (const { node, role, depth } of walk(nodes)) {
    if (secretAt !== undefined && depth > secretAt) continue;
    secretAt = valueOf(node, role, text(node.name, 100)) === HIDDEN_VALUE ? depth : undefined;
    said.length = depth;
    let line: string;
    let element: { ref: string; name: string } | undefined;
    if (role === "StaticText") {
      const words = text(node.name, 400);
      if (!words || said.some((s) => s === words)) continue;
      line = `text ${quoted(words)}`;
    } else {
      const drawn = lineOf(node, role, refs);
      line = drawn.line;
      element = drawn;
    }
    said[depth] = text(node.name, 400);
    const entry = `${"  ".repeat(depth)}- ${line}`;
    if (size + entry.length + 1 > maxChars) return { text: out.join("\n"), cut: true, refs: named };
    out.push(entry);
    if (element?.ref) named[element.ref] = { role, name: element.name };
    size += entry.length + 1;
  }
  return { text: out.join("\n"), cut: false, refs: named };
}
