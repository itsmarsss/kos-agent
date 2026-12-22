import { keyParts } from "./keynames.js";
import type { IndexElement, ScreenIndex } from "./protocol.js";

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

/**
 * The gates, first match wins. Leading words only: they are the words that
 * also begin what a control merely names ("Send feedback about..." is still a
 * send, "Don't Send" is not).
 */
export const TARGET_GATES: readonly TargetGate[] = [
  gate("pays or places an order", [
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
  ]),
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
  /** A control on the screen a press of which would be held: what a click on something unread might be. */
  gated?: StepTarget;
  /** The same, in an open dialog or sheet: what a key there might answer. */
  dialogGated?: StepTarget;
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
    ...(gated[0] ? { gated: asTarget(gated[0]) } : {}),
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
function nameGate(target: StepTarget): TargetGate | undefined {
  if (!PRESSABLE.has(target.role)) return undefined;
  const name = spoken(target.name);
  return TARGET_GATES.find((g) => g.words.test(name));
}

/** Why a press of this control is held, or false: its name against the gates, and a submit where a payment is being entered. */
function pressGate(target: StepTarget, facts: ScreenFacts | undefined): string | false {
  const held = nameGate(target);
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

/** Why a click on something with no name to judge is held: a control that would be held is on the same screen, and this may be it. */
function nearGate(facts: ScreenFacts | undefined): string | false {
  return facts?.gated ? `clicks something KOS could not read, with ${quoted(facts.gated.name ?? "")} on the screen` : false;
}

/** Why a click is held by what it lands on. */
function clickGate(target: StepTarget | undefined, facts: ScreenFacts | undefined, intent: string | undefined): string | false {
  // Nothing listed there, or a control with no name: the intent, and what else is on the screen, are all there is.
  if (!target || (mute(target) && !TEXT_ROLES.has(target.role))) return intentGate(intent) || nearGate(facts);
  const held = pressGate(target, facts);
  if (held) return held;
  // A click in a field puts the caret. Any other control that is not a button (a row, a tick), and a name with no
  // Latin letters for the words to match, is judged by the intent too.
  if (TEXT_ROLES.has(target.role)) return false;
  return !PRESSABLE.has(target.role) || !/[a-z]/i.test(spoken(target.name)) ? intentGate(intent) : false;
}

/** The last name of a menu path: "File > Move to Trash" presses "Move to Trash". */
export function menuItemOf(path: unknown): string {
  return typeof path === "string" ? (path.split(">").at(-1) ?? "").trim() : "";
}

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
}

function keysIn(step: Record<string, unknown>): Keys {
  const action = String(step["action"] ?? "");
  const none = { unread: false, returns: false, command: false, space: false, deletes: false };
  if (action === "type" || action === "fill") return { ...none, returns: typeof step["text"] === "string" && /[\r\n]/.test(step["text"]) };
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
  if (!String(step["action"] ?? "").endsWith("_click")) return false;
  const target = readTarget(step["target"]);
  if (!target || mute(target)) return !target || !TEXT_ROLES.has(target.role);
  return PRESSABLE.has(target.role) && SUBMITS.test(spoken(target.name));
}

/** Whether a step is a click at a point rather than on a ref: judged by what the device says is there. */
export function clicksPoint(step: Record<string, unknown>): boolean {
  return String(step["action"] ?? "").endsWith("_click") && step["ref"] === undefined && Array.isArray(step["coordinate"]);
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
    if (action === "pick") return pressGate({ role: "menuitem", name: menuItemOf(step["text"]) }, facts);
    return clickGate(readTarget(step["target"]), facts, intent);
  }
  const keys = keysIn(step);
  if (keys.unread) return "presses keys KOS could not read, so it cannot tell what they do";
  if (keys.returns) {
    if (keys.command) return "presses Command-Return, which sends or submits in most apps";
    if (facts?.payment) return "presses Return on a form with payment fields";
    const pressed = facts?.focused && PRESSABLE.has(facts.focused.role) ? facts.focused : facts?.default;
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
