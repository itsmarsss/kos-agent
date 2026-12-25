import type { ScreenIndex } from "./protocol.js";
import { changeOf, type ChangePicture, type WatchParams } from "./screenwatch.js";

/**
 * The device's half of `screen.watch`, for the fake devices of the tests
 * and the bench: when to send, and what. KOS for Mac follows the same rules
 * in Swift (docs/computer.md, Watching the screen):
 *
 * - nothing while no watch is on, the owner has control, or the session is over;
 * - nothing sooner than `minIntervalMs` after the last event, and nothing
 *   while `window` events are unacknowledged: what changed meanwhile is
 *   folded into the next event, which is against the last one sent;
 * - nothing at all for a screen that reads as it did;
 * - the whole screen first, after a hand back, and when asked again.
 */

/** The screen as a device read it just now. */
export interface Seen {
  /** Its index, built by the rules a look follows; none from a device that sends pictures alone. */
  index?: ScreenIndex;
  /** A picture, where the watch's policy wants one. */
  picture?: ChangePicture;
  masked?: boolean;
}

export class WatchSource {
  private params: (WatchParams & { session: string }) | undefined;
  private sent: ScreenIndex | undefined;
  private sentPicture: string | undefined;
  private whole = true;
  private seq = 0;
  private acked = 0;
  private lastAt = -Infinity;
  private paused = false;
  /** Rules a test may break, to see KOS hold them itself: send too soon, and send while the owner has control. */
  rude = { early: false, whilePaused: false };

  constructor(
    private readonly send: (data: Record<string, unknown>) => void,
    private readonly now: () => number = Date.now,
  ) {}

  /** The watch that is on. */
  get on(): WatchParams | undefined {
    return this.params;
  }

  /** `screen.watch`: start, or for the watch already on, send the whole screen next. */
  watch(params: WatchParams & { session: string }): void {
    if (this.params?.watch !== params.watch) this.seq = 0;
    this.params = params;
    this.whole = true;
    this.acked = this.seq;
  }

  /** `screen.unwatch`, and the session ending: nothing more is sent. */
  unwatch(watch?: string): void {
    if (watch === undefined || this.params?.watch === watch) this.params = undefined;
  }

  ack(watch: string, seq: number): void {
    if (this.params?.watch === watch) this.acked = Math.max(this.acked, Math.min(seq, this.seq));
  }

  /** The owner took over; and handed back, after which the whole screen is sent first. */
  pause(): void {
    this.paused = true;
  }
  resume(): void {
    this.paused = false;
    this.whole = true;
    this.acked = this.seq;
  }

  /** Whether reading the screen now could send anything: asked before the screen is read at all. */
  due(): boolean {
    const p = this.params;
    if (!p || (this.paused && !this.rude.whilePaused)) return false;
    if (this.seq - this.acked >= p.window) return false;
    return this.rude.early || this.now() - this.lastAt >= p.minIntervalMs;
  }

  /** The screen as read just now: sent if it changed. True when an event went. */
  offer(seen: Seen): boolean {
    const p = this.params;
    if (!p || !this.due()) return false;
    // A screen with no index is told from the last by its picture.
    const same = !this.whole && seen.index === undefined && seen.picture?.image === this.sentPicture;
    const change = same ? undefined : changeOf(p, this.seq + 1, this.whole ? undefined : this.sent, seen.index, seen.picture, seen.masked);
    if (!change) return false;
    this.seq = change.seq;
    this.sent = seen.index;
    this.sentPicture = seen.picture?.image;
    this.whole = false;
    this.lastAt = this.now();
    this.send({ session: p.session, ...change });
    return true;
  }
}
