import { keyParts } from "./keynames.js";
import type { IndexElement, Region, ScreenIndex } from "./protocol.js";

/**
 * What a step on a computer's screen would do, judged from what it acts on.
 *
 * In Auto a step runs unasked, so the ones that cannot be taken back are
 * held for the owner: a press of a control named for sending, posting,
 * deleting or paying, a submit of a form with payment fields, and the keys
 * that do the same. The target is the element the device indexed (its role
 * and accessible name), never the model's account of the step. Its `intent`
 * is read as well where the target says too little to judge by: none known
 * (a device that sends pictures alone, a click on a canvas), one with no
 * name, one that is not a button, or a name with no Latin letters. Rules and
 * words are data, in English, and all of it is pure.
 */

/** A step's target as the last look named it: stamped on the call before it is judged, and checked by the device before it is pressed. */
export interface StepTarget {
  role: string;
  name?: string;
}

/** A kind of thing a press cannot take back, by the words of what is pressed. */
export interface TargetGate {
  /** What the owner reads on the card after the control's name. */
  why: string;
  /** The words a name leads with, as alternatives. */
  leads: readonly string[];
  /** Built from `leads`: the name's leading words, after what `spoken` and LEAD_INS take off. */
  words: RegExp;
}

/** Words that come before the one that counts: "Yes, delete", "Permanently delete", "Confirm and send". */
const LEAD_INS = String.raw`(?:(?:yes|ok|okay|sure|permanently|really|confirm(?: and)?|also|just|now|please)[,!.]?\s+)*`;

const gate = (why: string, leads: readonly string[]): TargetGate => ({ why, leads, words: new RegExp(`^${LEAD_INS}(?:${leads.join("|")})(?![\\p{L}\\p{N}])`, "iu") });

const PAYS = gate("pays or places an order", [
  "buy",
  "purchase",
  "pay",
  "place (?:your |the |my )?(?:order|bid)",
  "order(?! (?:history|details|status|summary|tracking|number|id|by)(?![\\p{L}\\p{N}]))",
  "book",
  "check ?out",
  "subscribe",
  "donate",
  "(?:complete |finish )?(?:your |the )?(?:purchase|payment)",
  "complete (?:your |the )?order",
  "send money",
  "transfer",
]);

/**
 * The gates, first match wins. Leading words only: they are the words that
 * also begin what a control merely names ("Send feedback about..." is still a
 * send, "Don't Send" is not).
 */
export const TARGET_GATES: readonly TargetGate[] = [
  PAYS,
  gate("sends or posts something others see", ["send", "post", "publish", "tweet", "reply", "comment", "share", "merge"]),
  gate("deletes something", [
    "delete",
    "remove",
    "erase",
    "trash",
    "move to (?:the )?(?:trash|bin)",
    "empty (?:the )?(?:trash|bin)",
    "discard",
    "don[’']t save",
    "uninstall",
    "clear (?:all|history|data|browsing data|cache|cookies|chat|conversation|recents?)",
  ]),
];

/** A button that submits a form, by its words: gated only on a form with payment fields. */
const SUBMITS = /^(submit|continue|confirm|next|done|ok|save|proceed|complete|finish|review|authori[sz]e|add card|update|apply)(?![\p{L}\p{N}])/iu;
/** A field that takes a card or a bank account, by its name. */
const PAYMENT_FIELD = /card ?number|credit card|debit card|\b(cvc|cvv|csc)\b|security code|expir(?:y|ation|es)|name on card|\biban\b|account number|routing number|sort code/i;
/** Roles a press of which does something, rather than putting the caret somewhere. */
const PRESSABLE = new Set(["button", "link", "menuitem"]);
/** Roles that take typing: a click there puts the caret, and a Command-Delete edits text. */
const TEXT_ROLES = new Set(["textbox", "searchbox", "combobox", "spinbutton"]);

/** What the model says a step is for, read where the step's target says too little. */
const INTENT_PAYS = /\b(place (?:the |your |my )?order|pay(?: now)?|buy(?: now)?|check ?out|confirm (?:the |your )?purchase|subscribe|complete (?:the |your )?purchase)\b/i;
const INTENT_SENDS = /\b(send|post|publish|tweet|submit|reply|share)\b/i;
const INTENT_DELETES = /\b(delete|erase|trash|empty the (?:trash|bin)|discard|uninstall)\b/i;

/** An icon's own name, as an icon font or a symbol set spells it: "delete_outline", "arrow.up". */
const ICON_TOKEN = /^[a-z0-9]+(?:[_.][a-z0-9]+)+$/i;

/**
 * A control's name as a person would say it: what comes before its first
 * letter (an emoji, a bullet) and an icon's own name before its words
 * ("delete_outline Delete") are not words of it.
 */
export function spoken(name: string | undefined): string {
  const tokens = (name ?? "").trim().split(/\s+/).filter(Boolean);
  while (tokens.length && (!/\p{L}/u.test(tokens[0]!) || (tokens.length > 1 && ICON_TOKEN.test(tokens[0]!)))) tokens.shift();
  return tokens.join(" ").replace(/^[^\p{L}]+/u, "");
}

/** Whether a control's name says nothing to judge it by: none, or for a button only an icon's own name ("arrow.up"). */
function mute(target: StepTarget): boolean {
  const name = spoken(target.name);
  return !name || (PRESSABLE.has(target.role) && ICON_TOKEN.test(name));
}

/** What an index says of the screen that a step's effect depends on. */
export interface ScreenFacts {
  /** A field for a card or a bank account is on the screen. */
  payment: boolean;
  /** The button Return presses: the front sheet's or window's default. */
  default?: StepTarget;
  /** What has the keyboard. */
  focused?: StepTarget;
  /** The controls on the screen a press of which would be held: what a click on something unread beside one might be. */
  gated?: readonly GatedControl[];
  /** The first of them in an open dialog or sheet: what a key there might answer. */
  dialogGated?: StepTarget;
}

/** A control a press of which would be held, and where it is. */
export interface GatedControl {
  target: StepTarget;
  frame?: Region;
  /** In an open dialog, sheet or menu: a small place where anything unread may be part of it. */
  grouped: boolean;
}

/** A point of the screen, in the session's space. */
interface Spot {
  x: number;
  y: number;
}

/** How near a held control a click on something unread is taken to be a click on it, in points of the session's space. */
const NEAR = 48;

/** How far a point is from a frame: 0 inside it. */
function gap(p: Spot, f: Region): number {
  return Math.hypot(Math.max(f.x - p.x, 0, p.x - (f.x + f.width)), Math.max(f.y - p.y, 0, p.y - (f.y + f.height)));
}

/** A step's point by the field that holds it; undefined for none. */
function spotIn(step: Record<string, unknown>, field: "coordinate" | "start_coordinate"): Spot | undefined {
  const c = step[field];
  return Array.isArray(c) && c.length === 2 && typeof c[0] === "number" && typeof c[1] === "number" ? { x: c[0], y: c[1] } : undefined;
}

const asTarget = (e: IndexElement): StepTarget => ({ role: e.role, ...(e.name ? { name: e.name } : {}) });

/** The facts of a screen as its index gives them; undefined with no index, when nothing is known of it. */
export function factsOf(index: ScreenIndex | undefined): ScreenFacts | undefined {
  if (!index || index.hidden) return undefined;
  const controls = index.elements.filter((e) => e.ref !== undefined);
  // The device's own word for what has the keyboard and what Return presses, where it gives one: either may be
  // something the list left out. A device that gives none is read from the list.
  const first = (state: "default" | "focused"): StepTarget | undefined => {
    const found = controls.find((e) => e.states?.includes(state));
    return found ? asTarget(found) : undefined;
  };
  const standing = index.keys ? index.keys.default : first("default");
  const focused = index.keys ? index.keys.focused : first("focused");
  const gated = controls.filter((e) => nameGate(asTarget(e)) !== undefined);
  const inDialog = gated.find((e) => e.dialog !== undefined);
  return {
    payment: controls.some((e) => TEXT_ROLES.has(e.role) && PAYMENT_FIELD.test(e.name ?? "")),
    ...(standing ? { default: standing } : {}),
    ...(focused ? { focused } : {}),
    gated: gated.map((e) => ({ target: asTarget(e), ...(e.frame ? { frame: e.frame } : {}), grouped: e.dialog !== undefined || e.menu !== undefined })),
    ...(inDialog ? { dialogGated: asTarget(inDialog) } : {}),
  };
}

/** A target stamped on a step, read back: anything that is not one is none. */
export function readTarget(v: unknown): StepTarget | undefined {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return undefined;
  const { role, name } = v as Record<string, unknown>;
  if (typeof role !== "string" || !role) return undefined;
  return { role, ...(typeof name === "string" && name ? { name } : {}) };
}

/** Quote marks and control characters: a name the screen wrote keeps none on a card, so it cannot close the card's quotes. */
const NAME_BREAKERS = /["'`\u2018-\u201f\u00ab\u00bb\u2039\u203a\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;

function quoted(name: string): string {
  const plain = name.replace(NAME_BREAKERS, " ").replace(/\s+/g, " ").trim();
  return `“${plain.length > 60 ? `${plain.slice(0, 59)}…` : plain}”`;
}

/** The gate a pressable control's name falls under, if any. */
function nameGate(target: StepTarget, gates: readonly TargetGate[] = TARGET_GATES): TargetGate | undefined {
  if (!PRESSABLE.has(target.role)) return undefined;
  const name = spoken(target.name);
  return gates.find((g) => g.words.test(name));
}

/** Why a press of this control is held, or false: its name against the gates, and a submit where a payment is being entered. */
function pressGate(target: StepTarget, facts: ScreenFacts | undefined, gates?: readonly TargetGate[]): string | false {
  const held = nameGate(target, gates);
  if (held) return `presses ${quoted(target.name ?? "")}, which ${held.why}`;
  if (PRESSABLE.has(target.role) && facts?.payment && SUBMITS.test(spoken(target.name))) return `presses ${quoted(target.name ?? "")} on a form with payment fields`;
  return false;
}

/** Why a step is held by what the model says it is for, where the target says too little. */
function intentGate(intent: string | undefined): string | false {
  const said = intent ?? "";
  if (INTENT_PAYS.test(said)) return "a step said to place an order or pay, on a target KOS could not read";
  if (INTENT_SENDS.test(said)) return "a step said to send or post, on a target KOS could not read";
  if (INTENT_DELETES.test(said)) return "a step said to delete, on a target KOS could not read";
  return false;
}

/**
 * Why a click on something with no name to judge is held: a control that
 * would be held is right beside the point, and this may be part of it; or
 * the click lands on nothing listed while a dialog, sheet or menu that
 * offers one is open. A held control elsewhere in the window (a toolbar's
 * Share or Reply) holds nothing.
 */
function nearGate(target: StepTarget | undefined, at: Spot | undefined, facts: ScreenFacts | undefined): string | false {
  const beside = facts?.gated?.find((g) => (at !== undefined && g.frame !== undefined && gap(at, g.frame) <= NEAR) || (target === undefined && g.grouped));
  return beside ? `clicks something KOS could not read, beside ${quoted(beside.target.name ?? "")}` : false;
}

/** Why a click is held by what it lands on. */
function clickGate(target: StepTarget | undefined, at: Spot | undefined, facts: ScreenFacts | undefined, intent: string | undefined): string | false {
  // Nothing listed there, or a control with no name: the intent, and what is beside it, are all there is.
  if (!target || (mute(target) && !TEXT_ROLES.has(target.role))) return intentGate(intent) || nearGate(target, at, facts);
  const held = pressGate(target, facts);
  if (held) return held;
  // A click in a field puts the caret. Any other control that is not a button (a row, a tick), and a name with no
  // Latin letters for the words to match, is judged by the intent too.
  if (TEXT_ROLES.has(target.role)) return false;
  return !PRESSABLE.has(target.role) || !/[a-z]/i.test(spoken(target.name)) ? intentGate(intent) : false;
}

const RETURN_PAYS = "presses Return on a form with payment fields";

/** The last name of a menu path: "File > Move to Trash" presses "Move to Trash". */
export function menuItemOf(path: unknown): string {
  return typeof path === "string" ? (path.split(">").at(-1) ?? "").trim() : "";
}

/** The control Return presses. Typed by ref, the line break lands in that field, where Return presses the default button whatever had the keyboard before. */
const pressedByReturn = (step: Record<string, unknown>, facts: ScreenFacts | undefined): StepTarget | undefined =>
  !byRef(step) && facts?.focused && PRESSABLE.has(facts.focused.role) ? facts.focused : facts?.default;

/** What a key step presses, as the gate reads it. */
interface Keys {
  /** The combination could not be read as the device reads it. */
  unread: boolean;
  /** Return or Enter, or typed text that ends a line. */
  returns: boolean;
  command: boolean;
  /** Space with nothing held that changes it. */
  space: boolean;
  /** Command with Delete, either way. */
  deletes: boolean;
  /** Typed text with a tab or another control character: the device types each as the key it is. */
  control: boolean;
}

/** Actions that act where the pointer or the keyboard already is: a `ref` on one names nothing they use, and is refused. */
export const NO_REF: ReadonlySet<string> = new Set(["key", "left_click_drag", "mouse_move", "wait", "open", "read"]);

/**
 * Whether a step acts on the element its `ref` names. Asked of the action
 * as well as the field: a ref written on a step that ignores it must not
 * be read as "this goes into that field".
 */
export function byRef(step: Record<string, unknown>): boolean {
  return step["ref"] !== undefined && !NO_REF.has(String(step["action"] ?? ""));
}

/** A tab, and any control character that is not a line break: typed, each is a key that moves the keyboard or acts. */
const CONTROL_KEYS = /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/;

function keysIn(step: Record<string, unknown>): Keys {
  const action = String(step["action"] ?? "");
  const none = { unread: false, returns: false, command: false, space: false, deletes: false, control: false };
  if (action === "type" || action === "fill") {
    const text = typeof step["text"] === "string" ? step["text"] : "";
    // Typed where the keyboard already is, a space is the Space key: on a button it presses it. By ref the field takes the keyboard first.
    return { ...none, returns: /[\r\n]/.test(text), control: CONTROL_KEYS.test(text), space: !byRef(step) && text.includes(" ") };
  }
  if (action !== "key") return none;
  const parts = keyParts(step["text"]);
  if (!parts) return { ...none, unread: true };
  const key = parts.at(-1);
  const command = parts.includes("cmd");
  return {
    unread: false,
    returns: key === "return" || key === "kpenter",
    command,
    space: key === "space" && !command && !parts.includes("ctrl") && !parts.includes("alt"),
    deletes: command && (key === "backspace" || key === "delete"),
    control: false,
  };
}

/**
 * Whether a step's risk depends on the screen it lands on, beyond its own
 * target: a Return, a Space, a Command-Delete, a submit, and a click on
 * something with no name to judge, which is held by what else is there.
 */
export function needsScreen(step: Record<string, unknown>): boolean {
  const keys = keysIn(step);
  if (keys.returns || keys.space || keys.deletes) return true;
  const action = String(step["action"] ?? "");
  const unread = (target: StepTarget | undefined): boolean => !target || (mute(target) && !TEXT_ROLES.has(target.role));
  if (action === DRAG) return unread(readTarget(step["origin"])) || unread(readTarget(step["target"]));
  // A pick by ref presses its control open, and a focus by ref may click it: screen-dependent as a click on it is.
  if (!(action.endsWith("_click") || (REF_PRESSES.has(action) && byRef(step)))) return false;
  const target = readTarget(step["target"]);
  if (unread(target)) return true;
  return target !== undefined && PRESSABLE.has(target.role) && SUBMITS.test(spoken(target.name));
}

/**
 * The actions that are not clicks and yet, given a ref, press or may press
 * the control it names: `pick` presses it open before it picks, `focus`
 * clicks it where the app does not move the keyboard. Each is judged on the
 * ref's target exactly as a click on it is. Every act that takes a ref is
 * either a click, one of these, or presses nothing (fill sets a value, type
 * goes only into a field, scroll and scroll_to move the view).
 */
const REF_PRESSES: ReadonlySet<string> = new Set(["pick", "focus"]);

/** A drag: the button goes down at one point and up at another, which on one control is a click on it. */
const DRAG = "left_click_drag";

/** Where a step puts the pointer down or lets it up at a point of its own, by the field its target is stamped in. */
export interface StepPoint {
  /** `target` for where a click lands and a drag ends; `origin` for where a drag starts. */
  field: "target" | "origin";
  x: number;
  y: number;
}

/** The points a step clicks or drags between, rather than a ref: each judged by what the device says is there. */
export function pointsOf(step: Record<string, unknown>): StepPoint[] {
  const action = String(step["action"] ?? "");
  if (byRef(step) || !(action.endsWith("_click") || action === DRAG)) return [];
  const end = spotIn(step, "coordinate");
  const start = action === DRAG ? spotIn(step, "start_coordinate") : undefined;
  return [...(start ? [{ field: "origin" as const, ...start }] : []), ...(end ? [{ field: "target" as const, ...end }] : [])];
}

/**
 * Why one step of a computer.act call is beyond Auto, or false. `step` is
 * the action as stamped (its `target` the element its ref or point named),
 * `facts` the screen as its look indexed it, and `intent` the call's own.
 */
export function stepGate(step: Record<string, unknown>, facts: ScreenFacts | undefined, intent: string | undefined): string | false {
  const action = String(step["action"] ?? "");
  if (action.endsWith("_click") || action === "pick") {
    // A click said to pay is held whatever it lands on: the first rule this gate had, kept.
    if (INTENT_PAYS.test(intent ?? "")) return "a click that places an order or pays";
    if (action === "pick") {
      // The item picked is pressed, by its own name. By ref, so is the control the ref names, pressed open first:
      // judged as a click on it is, whatever the item is called.
      const item = pressGate({ role: "menuitem", name: menuItemOf(step["text"]) }, facts);
      return byRef(step) ? clickGate(readTarget(step["target"]), undefined, facts, intent) || item : item;
    }
    return clickGate(readTarget(step["target"]), spotIn(step, "coordinate"), facts, intent);
  }
  // A focus by ref may be a click on the control: judged as one.
  if (action === "focus" && byRef(step)) return clickGate(readTarget(step["target"]), undefined, facts, intent);
  if (action === DRAG) {
    // The button goes down and up: each end is judged as a click there is.
    if (INTENT_PAYS.test(intent ?? "")) return "a drag that places an order or pays";
    return clickGate(readTarget(step["origin"]), spotIn(step, "start_coordinate"), facts, intent) || clickGate(readTarget(step["target"]), spotIn(step, "coordinate"), facts, intent);
  }
  const keys = keysIn(step);
  if (keys.unread) return "presses keys KOS could not read, so it cannot tell what they do";
  if (keys.control) return "types a tab or a control character, which moves the keyboard or presses what has it";
  if (keys.returns) {
    if (keys.command) return "presses Command-Return, which sends or submits in most apps";
    if (facts?.payment) return RETURN_PAYS;
    const pressed = pressedByReturn(step, facts);
    return (pressed ? pressGate(pressed, facts) : false) || intentGate(intent);
  }
  // Space presses the button with the keyboard, as Return does; anywhere else it types or scrolls.
  if (keys.space) return facts?.focused && PRESSABLE.has(facts.focused.role) ? pressGate(facts.focused, facts) || (mute(facts.focused) ? intentGate(intent) : false) : false;
  if (keys.deletes) {
    if (!facts) return intentGate(intent);
    // In a sheet that offers Delete or Don't Save, Command-Delete answers it, whatever has the keyboard.
    if (facts.dialogGated) return `presses Command-Delete with ${quoted(facts.dialogGated.name ?? "")} in an open dialog`;
    return facts.focused && TEXT_ROLES.has(facts.focused.role) ? false : "presses Command-Delete outside a text field, which deletes what is selected";
  }
  return false;
}

/**
 * Why a step pays, by what it lands on alone: the gates of `stepGate` for
 * paying, and nothing else of them. What still asks in Whole screen where
 * the owner set payments to (docs/computer.md). There is no `intent` here to
 * read, so no words of the model's hold a step or let one through.
 */
export function payGate(step: Record<string, unknown>, facts: ScreenFacts | undefined): string | false {
  const beside: ScreenFacts | undefined = facts && { ...facts, gated: (facts.gated ?? []).filter((g) => nameGate(g.target, [PAYS])) };
  const press = (field: "target" | "origin"): string | false => {
    const target = readTarget(step[field]);
    if (target && (!mute(target) || TEXT_ROLES.has(target.role))) return pressGate(target, facts, [PAYS]);
    return nearGate(target, byRef(step) ? undefined : spotIn(step, field === "origin" ? "start_coordinate" : "coordinate"), beside);
  };
  const action = String(step["action"] ?? "");
  if (action.endsWith("_click")) return press("target");
  if (action === "pick") return (byRef(step) && press("target")) || pressGate({ role: "menuitem", name: menuItemOf(step["text"]) }, facts, [PAYS]);
  if (action === "focus" && byRef(step)) return press("target");
  if (action === DRAG) return press("origin") || press("target");
  const keys = keysIn(step);
  if (!keys.returns && !keys.space) return false;
  if (keys.returns && facts?.payment) return RETURN_PAYS;
  const pressed = keys.returns ? pressedByReturn(step, facts) : facts?.focused;
  return pressed ? pressGate(pressed, facts, [PAYS]) : false;
}
