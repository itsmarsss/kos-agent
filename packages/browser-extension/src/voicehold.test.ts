import { describe, expect, it } from "vitest";

import { VoiceHold } from "./voicehold.js";

describe("the voice's pause of a session", () => {
  it("pauses a session at work for their voice, and hands it back unless their hand took it", () => {
    const hold = new VoiceHold();
    expect(hold.began(true)).toBe(true);
    expect(hold.ended()).toBe(true);
    // Nothing at work, or held already: nothing to pause, nothing to hand back.
    expect(hold.began(false)).toBe(false);
    expect(hold.ended()).toBe(false);
    hold.began(true);
    hold.ownerTookOver();
    expect(hold.ended()).toBe(false);
  });
});
