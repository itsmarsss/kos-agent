/**
 * The listening bars (kit's ListeningBars, the devices' VoiceBars.swift): the
 * microphone's own level as it was over the last moments, a bar for each
 * step, the newest first. The numbers and the cases both sides are held to
 * are in packages/shared/fixtures/composer.json, `bars`.
 */
export const VOICE_BARS = { count: 20, stepMs: 60, flat: 3, tall: 20, quietDb: -52, loudDb: -18, up: 0.7, down: 0.25 } as const;

/** How loud a moment was, 0 to 1, from the root mean square of its samples. */
export function voiceLevel(rms: number): number {
  if (!(rms > 0)) return 0;
  const { quietDb, loudDb } = VOICE_BARS;
  return Math.min(1, Math.max(0, (20 * Math.log10(rms) - quietDb) / (loudDb - quietDb)));
}

/** The levels drawn, moved on as time passes: up at once with the voice, down more slowly after it. */
export class VoiceBars {
  private levels: number[] = Array<number>(VOICE_BARS.count).fill(0);
  private at: number | undefined;

  /** The bars' heights at `now` (ms), the newest first, `rms` being the level now. */
  heights(now: number, rms: number): number[] {
    const { count, stepMs, flat, tall, up, down } = VOICE_BARS;
    this.at ??= now - stepMs;
    let steps = Math.floor((now - this.at) / stepMs);
    this.at += Math.max(0, steps) * stepMs;
    const level = voiceLevel(rms);
    // Longer than all of them unseen: nothing is known of what was missed.
    if (steps > count) {
      this.levels.fill(0);
      steps = 1;
    }
    for (; steps > 0; steps--) {
      const last = this.levels[0]!;
      this.levels = [last + (level - last) * (level > last ? up : down), ...this.levels.slice(0, -1)];
    }
    return this.levels.map((l) => flat + (tall - flat) * l);
  }
}
