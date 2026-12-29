/**
 * The owner's voice while KOS works this Chrome: speaking pauses the step in
 * flight as their hand would, and once their words have gone the session is
 * handed back, unless their hand took it meanwhile, which holds it as ever.
 */
export class VoiceHold {
  /** Whether the pause now on the session is the voice's own. */
  holding = false;

  /** The owner began to speak. True when the session should be paused for it: one is at work, and not held already. */
  began(working: boolean): boolean {
    this.holding = working;
    return working;
  }

  /** The owner's hand took the session over: the pause is theirs now, and theirs to hand back. */
  ownerTookOver(): void {
    this.holding = false;
  }

  /** Their words went, or were dropped. True when the session should be handed back. */
  ended(): boolean {
    const was = this.holding;
    this.holding = false;
    return was;
  }
}
