/**
 * The owner's own key on a tab KOS works in takes the tab over, the talk
 * shortcut's keys with it: its modifiers reach the page before Chrome says
 * the shortcut was pressed. So nothing is let through. Once the talk command
 * does fire, what the owner's hand did just before is undone if, and only
 * if, every key of it was that shortcut's own: a lone Shift, or the chord
 * with any other key or a click among it, stays the owner's hand.
 */

/** How long before the talk command its keys may have gone down. */
export const CHORD_MS = 2_000;
/** How long after the talk command a key of it may still reach the page, should Chrome pass it on. */
export const LATE_MS = 300;

const MODIFIERS: Record<string, string> = { Ctrl: "Control", MacCtrl: "Control", Alt: "Alt", Option: "Alt", Shift: "Shift", Command: "Meta", Search: "Meta", "⌃": "Control", "⌥": "Alt", "⇧": "Shift", "⌘": "Meta" };
const NAMED: Record<string, string> = { Up: "ArrowUp", Down: "ArrowDown", Left: "ArrowLeft", Right: "ArrowRight" };

/** A shortcut as chrome.commands gives it ("Alt+Shift+Space", or a Mac's "⌥⇧Space"), as the `KeyboardEvent.code`s that make it. */
function codesOf(shortcut: string): { modifiers: string[]; key: string | undefined } {
  const parts = shortcut.replace(/[⌃⌥⇧⌘]/g, (sign) => `${sign}+`).split("+").map((p) => p.trim()).filter(Boolean);
  const modifiers = parts.map((p) => MODIFIERS[p]).filter((m): m is string => m !== undefined);
  const last = parts.find((p) => MODIFIERS[p] === undefined);
  const key = last === undefined ? undefined : /^[A-Za-z]$/.test(last) ? `Key${last.toUpperCase()}` : /^[0-9]$/.test(last) ? `Digit${last}` : (NAMED[last] ?? last);
  return { modifiers, key };
}

/** Whether a key, by its `code`, is one of a shortcut's own. No shortcut has none. */
export function chordHas(shortcut: string, code: string): boolean {
  const { modifiers, key } = codesOf(shortcut);
  return code !== "" && (code === key || modifiers.some((m) => code === `${m}Left` || code === `${m}Right`));
}

/** What the owner's hand took: the session, paused; or the pause their voice held, made theirs. */
export type Took = "pause" | "hold";

export class ChordHand {
  private took: Took | undefined;
  private codes: string[] = [];
  private at = 0;

  /** The owner's input took something. `code` is the key's, or nothing for a click or a scroll, which no shortcut is made of. */
  began(took: Took, code: string | undefined, now: number): void {
    this.clear();
    if (code === undefined) return;
    this.took = took;
    this.codes = [code];
    this.at = now;
  }

  /** More of the owner's input while they hold it. */
  more(code: string | undefined): void {
    if (this.took === undefined) return;
    if (code === undefined) return this.clear();
    this.codes.push(code);
  }

  /** Their hand is plainly theirs (Take over, Hand back): nothing of it is a shortcut's. */
  clear(): void {
    this.took = undefined;
    this.codes = [];
  }

  /** The talk command fired at `now`, for this shortcut: what to give back, when all the owner's hand did just before was press it. */
  undo(shortcut: string, now: number): Took | undefined {
    const took = this.took;
    const chord = took !== undefined && now - this.at <= CHORD_MS && this.codes.every((code) => chordHas(shortcut, code));
    this.clear();
    return chord ? took : undefined;
  }
}
