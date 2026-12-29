/**
 * The listening bars (kit's ListeningBars, the devices' VoiceBars.swift): the
 * microphone's own level as it was over the last moments, a bar for each
 * step, the newest first. A bar's height is where its moment lies between
 * the room, followed as it changes, and the top of the voice in it, so a
 * quiet and a loud speaker's syllables both show. The numbers, what each
 * means and the cases both sides are held to are in
 * packages/shared/fixtures/composer.json, `bars`.
 */
export const VOICE_BARS = {
  count: 20, stepMs: 50, flat: 3, tall: 20, up: 0.8, down: 0.6,
  floorDb: -54, roomDb: -46, roomUp: 0.01, roomDown: 0.3, gateDb: 5, nearDb: 10, rangeDb: 24, headDb: 2, voiceUp: 0.5, voiceDown: 0.02,
} as const;

const B = VOICE_BARS;

/** The levels drawn, moved on as time passes: up at once with the voice, down nearly as fast after it. */
export class VoiceBars {
  private levels: number[] = Array<number>(B.count).fill(0);
  private at: number | undefined;
  /** How loud the room is with nobody speaking, in dB. */
  private room: number = B.roomDb;
  /** Where a bar is full, in dB: just over the loudest of the voice. */
  private top: number = B.roomDb + B.gateDb + B.nearDb;

  /**
   * The bars' heights at `now` (ms), the newest first, `rms` being the level now. With none to be had, a microphone
   * still opening, they are flat and nothing is learned: that is not silence.
   */
  heights(now: number, rms: number | undefined): number[] {
    if (rms === undefined) {
      this.levels.fill(0);
      this.at = undefined;
      return this.levels.map(() => B.flat);
    }
    // A clock set back: from there on.
    const from = Math.min(this.at ?? now - B.stepMs, now);
    let steps = Math.floor((now - from) / B.stepMs);
    this.at = from + steps * B.stepMs;
    // Longer than all of them unseen: nothing is known of what was missed.
    if (steps > B.count) {
      this.levels.fill(0);
      steps = 1;
    }
    for (; steps > 0; steps--) {
      const level = this.share(rms);
      const last = this.levels[0]!;
      this.levels = [last + (level - last) * (level > last ? B.up : B.down), ...this.levels.slice(0, -1)];
    }
    return this.levels.map((l) => B.flat + (B.tall - B.flat) * l);
  }

  /** How loud a step was, 0 to 1, from the root mean square of its samples; the room and the voice's top follow it. */
  private share(rms: number): number {
    const db = rms > 0 ? Math.max(B.floorDb, 20 * Math.log10(rms)) : B.floorDb;
    this.room += (db - this.room) * (db < this.room ? B.roomDown : B.roomUp);
    const gate = this.room + B.gateDb;
    if (db > gate) this.top += (db + B.headDb - this.top) * (db + B.headDb > this.top ? B.voiceUp : B.voiceDown);
    this.top = Math.max(this.top, gate + B.nearDb);
    const low = Math.max(gate, this.top - B.rangeDb);
    return Math.min(1, Math.max(0, (db - low) / (this.top - low)));
  }
}
