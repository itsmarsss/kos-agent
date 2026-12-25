import { describe, expect, it } from "vitest";

import { CHORD_MS, ChordHand, chordHas } from "./talkchord.js";

describe("the talk shortcut's own keys", () => {
  it("are read from the shortcut as Chrome gives it, on a Mac too", () => {
    for (const shortcut of ["Alt+Shift+Space", "⌥⇧Space"]) {
      for (const code of ["AltLeft", "AltRight", "ShiftLeft", "Space"]) expect(chordHas(shortcut, code), `${shortcut} ${code}`).toBe(true);
      for (const code of ["ControlLeft", "MetaLeft", "KeyK", "Enter", ""]) expect(chordHas(shortcut, code), `${shortcut} ${code}`).toBe(false);
    }
    expect(chordHas("Ctrl+Shift+K", "KeyK")).toBe(true);
    expect(chordHas("Ctrl+Shift+K", "ControlRight")).toBe(true);
    expect(chordHas("⌘⇧9", "Digit9")).toBe(true);
    expect(chordHas("⌘⇧9", "MetaLeft")).toBe(true);
    expect(chordHas("Alt+Up", "ArrowUp")).toBe(true);
    // No shortcut set: no key is its own.
    expect(chordHas("", "ShiftLeft")).toBe(false);
  });

  it("give back what they took only when they were all the owner pressed, just before the command", () => {
    const hand = new ChordHand();
    hand.began("pause", "AltLeft", 1_000);
    hand.more("ShiftLeft");
    hand.more("Space");
    expect(hand.undo("Alt+Shift+Space", 1_400)).toBe("pause");
    // Given back once.
    expect(hand.undo("Alt+Shift+Space", 1_400)).toBeUndefined();
    hand.began("hold", "ShiftLeft", 1_000);
    expect(hand.undo("Alt+Shift+Space", 1_200)).toBe("hold");
  });

  it("leave a lone Shift, another key, a click or an old press as the owner's hand", () => {
    const hand = new ChordHand();
    // A lone Shift, and no talk command: nothing asks, nothing is undone. Under another shortcut it is not a key of it.
    hand.began("pause", "ShiftLeft", 1_000);
    expect(hand.undo("Ctrl+Space", 1_100)).toBeUndefined();
    // The chord with another key among it.
    hand.began("pause", "AltLeft", 1_000);
    hand.more("KeyA");
    hand.more("ShiftLeft");
    expect(hand.undo("Alt+Shift+Space", 1_100)).toBeUndefined();
    // A click took the tab: no key at all.
    hand.began("pause", undefined, 1_000);
    expect(hand.undo("Alt+Shift+Space", 1_100)).toBeUndefined();
    // Keys, then a click while they hold it.
    hand.began("pause", "AltLeft", 1_000);
    hand.more(undefined);
    expect(hand.undo("Alt+Shift+Space", 1_100)).toBeUndefined();
    // Pressed long before the command.
    hand.began("pause", "AltLeft", 1_000);
    expect(hand.undo("Alt+Shift+Space", 1_001 + CHORD_MS)).toBeUndefined();
    // Take over, pressed: theirs.
    hand.began("pause", "AltLeft", 1_000);
    hand.clear();
    expect(hand.undo("Alt+Shift+Space", 1_100)).toBeUndefined();
  });
});
