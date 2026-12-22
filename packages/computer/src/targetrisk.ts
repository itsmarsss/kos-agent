import type { IndexElement, ScreenIndex } from "./protocol.js";

/**
 * What a step on a computer's screen would do, judged from what it acts on.
 *
 * In Auto a step runs unasked, so the ones that cannot be taken back are
 * held for the owner: a press of a control named for sending, posting,
 * deleting or paying, a submit of a form with payment fields, and the keys
 * that do the same. The target is the element the device indexed (its role
 * and accessible name), never the model's account of the step: its `intent`
 * is read only where no target is known (a device that sends pictures alone,
 * a click on a canvas). Rules and words are data, and all of it is pure.
 */

/** A step's target as the last look named it: stamped on the call before it is judged, and checked by the device before it is pressed. */
export interface StepTarget {
  role: string;
  name?: string;
}

/** A kind of thing a press cannot take back, by the leading words of what is pressed. */
export interface TargetGate {
  /** What the owner reads on the card after the control's name. */
  why: string;
  words: RegExp;
}

/**
 * The gates, first match wins. Leading words only: they are the words that
 * also begin what a control merely names ("Send feedback about..." is still a
 * send, "Don't Send" is not).
 */
export const TARGET_GATES: readonly TargetGate[] = [
  {
    why: "pays or places an order",
    words: /^(buy|purchase|pay|place (?:your |the |my )?(?:order|bid)|order now|check ?out|subscribe|donate|confirm (?:and pay|purchase|order|payment)|complete (?:your |the )?(?:purchase|order|payment)|send money|transfer)\b/i,
  },
  { why: "sends or posts something others see", words: /^(send|post|publish|tweet)\b/i },
  { why: "deletes something", words: /^(delete|remove|erase|trash|move to (?:the )?(?:trash|bin)|empty (?:the )?(?:trash|bin)|discard|don[’']t save|uninstall)\b/i },
];

/** A button that submits a form, by its words: gated only on a form with payment fields. */
const SUBMITS = /^(submit|continue|confirm|next|done|ok|save|proceed|complete|finish|review|authori[sz]e|add card|update|apply)\b/i;

/** A field that takes a card or a bank account, by its name. */
const PAYMENT_FIELD = /card ?number|credit card|debit card|\b(cvc|cvv|csc)\b|security code|expir(?:y|ation|es)|name on card|\biban\b|account number|routing number|sort code/i;

/** Roles a press of which does something, rather than putting the caret somewhere. */
const PRESSABLE = new Set(["button", "link", "menuitem"]);
/** Roles that take typing: a Command-Delete there edits text. */
const TEXT_ROLES = new Set(["textbox", "searchbox", "combobox", "spinbutton"]);

/** What the model says a step is for, read only where the step's target is not known. */
const INTENT_PAYS = /\b(place (?:the |your |my )?order|pay(?: now)?|buy(?: now)?|check ?out|confirm (?:the |your )?purchase|subscribe|complete (?:the |your )?purchase)\b/i;
const INTENT_SENDS = /\b(send|post|publish|tweet|submit)\b/i;
const INTENT_DELETES = /\b(delete|erase|trash|empty the (?:trash|bin)|discard|uninstall)\b/i;

/** What an index says of the screen that a key's effect depends on. */
export interface ScreenFacts {
  /** A field for a card or a bank account is on the screen. */
  payment: boolean;
  /** The button Return presses: the front dialog's or window's default. */
  default?: StepTarget;
  /** What has the keyboard. */
  focused?: StepTarget;
}

const asTarget = (e: IndexElement): StepTarget => ({ role: e.role, ...(e.name ? { name: e.name } : {}) });

/** The facts of a screen as its index gives them; undefined with no index, when nothing is known of it. */
export function factsOf(index: ScreenIndex | undefined): ScreenFacts | undefined {
  if (!index || index.hidden) return undefined;
  const controls = index.elements.filter((e) => e.ref !== undefined);
  const first = (state: "default" | "focused"): IndexElement | undefined => controls.find((e) => e.states?.includes(state));
  const standing = first("default");
  const focused = first("focused");
  return {
    payment: controls.some((e) => TEXT_ROLES.has(e.role) && PAYMENT_FIELD.test(e.name ?? "")),
    ...(standing ? { default: asTarget(standing) } : {}),
    ...(focused ? { focused: asTarget(focused) } : {}),
  };
}

/** A target stamped on a step, read back: anything that is not one is none. */
export function readTarget(v: unknown): StepTarget | undefined {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return undefined;
  const { role, name } = v as Record<string, unknown>;
  if (typeof role !== "string" || !role) return undefined;
  return { role, ...(typeof name === "string" && name ? { name } : {}) };
}

const quoted = (name: string): string => `“${name.length > 60 ? `${name.slice(0, 59)}…` : name}”`;

/** Why a press of this control is held, or false: its name against the gates, and a submit where a payment is being entered. */
function pressGate(target: StepTarget, facts: ScreenFacts | undefined): string | false {
  if (!PRESSABLE.has(target.role)) return false;
  const name = (target.name ?? "").trim();
  for (const gate of TARGET_GATES) if (gate.words.test(name)) return `presses ${quoted(name)}, which ${gate.why}`;
  if (facts?.payment && SUBMITS.test(name)) return `presses ${quoted(name)} on a form with payment fields`;
  return false;
}

/** Why a step is held by what the model says it is for, where nothing better is known. */
function intentGate(intent: string | undefined): string | false {
  const said = intent ?? "";
  if (INTENT_PAYS.test(said)) return "a step said to place an order or pay, on a target KOS could not read";
  if (INTENT_SENDS.test(said)) return "a step said to send or post, on a target KOS could not read";
  if (INTENT_DELETES.test(said)) return "a step said to delete, on a target KOS could not read";
  return false;
}

/** A key combination as its parts, lowercased: "cmd+Return" is ["cmd", "return"]. */
function keysOf(text: unknown): string[] {
  return typeof text === "string" ? text.toLowerCase().split(/[+\s]+/).filter(Boolean).map((k) => (k === "command" || k === "meta" || k === "super" ? "cmd" : k === "enter" || k === "kp_enter" ? "return" : k === "delete" ? "backspace" : k)) : [];
}

/** The last name of a menu path: "File > Move to Trash" presses "Move to Trash". */
export function menuItemOf(path: unknown): string {
  return typeof path === "string" ? (path.split(">").at(-1) ?? "").trim() : "";
}

/** Whether a step's risk depends on the screen it lands on, beyond its own target: a Return, a Command-Delete, a submit. */
export function needsScreen(step: Record<string, unknown>): boolean {
  const action = String(step["action"] ?? "");
  const keys = action === "key" ? keysOf(step["text"]) : [];
  if (keys.includes("return") || (keys.includes("cmd") && keys.includes("backspace"))) return true;
  if ((action === "type" || action === "fill") && typeof step["text"] === "string" && /[\r\n]/.test(step["text"])) return true;
  const target = readTarget(step["target"]);
  return action.endsWith("_click") && target !== undefined && PRESSABLE.has(target.role) && SUBMITS.test((target.name ?? "").trim());
}

/**
 * Why one step of a computer.act call is beyond Auto, or false. `step` is
 * the action as stamped (its `target` the element its ref or point named in
 * the last look), `facts` the screen as that look indexed it, and `intent`
 * the call's own.
 */
export function stepGate(step: Record<string, unknown>, facts: ScreenFacts | undefined, intent: string | undefined): string | false {
  const action = String(step["action"] ?? "");
  const target = readTarget(step["target"]);
  if (action.endsWith("_click") || action === "pick") {
    // A click said to pay is held whatever it lands on: the first rule this gate had, kept.
    if (INTENT_PAYS.test(intent ?? "")) return "a click that places an order or pays";
    const pressed = action === "pick" ? { role: "menuitem", name: menuItemOf(step["text"]) } : target;
    return pressed ? pressGate(pressed, facts) : intentGate(intent);
  }
  const keys = action === "key" ? keysOf(step["text"]) : [];
  const returns = keys.includes("return") || ((action === "type" || action === "fill") && typeof step["text"] === "string" && /[\r\n]/.test(step["text"]));
  if (returns) {
    if (keys.includes("cmd")) return "presses Command-Return, which sends or submits in most apps";
    if (facts?.payment) return "presses Return on a form with payment fields";
    const pressed = facts?.focused && PRESSABLE.has(facts.focused.role) ? facts.focused : facts?.default;
    return (pressed ? pressGate(pressed, facts) : false) || intentGate(intent);
  }
  if (keys.includes("cmd") && keys.includes("backspace")) {
    if (!facts) return intentGate(intent);
    return facts.focused && TEXT_ROLES.has(facts.focused.role) ? false : "presses Command-Delete outside a text field, which deletes what is selected";
  }
  return false;
}
