/**
 * One session in the owner's Chrome: what the owner allowed, which tabs are
 * its, and whether the owner has taken over.
 *
 * KOS's own clicks and keys reach a page as real input, as the owner's do,
 * so the page cannot tell them apart. The extension can: it remembers each
 * of KOS's for a moment, and input the page reports that is not one of
 * them is the owner's hand, which takes the tab over.
 */

/** Why a session ended: `restarted` is a worker Chrome started again, which held it in memory alone. */
export type EndReason = "owner" | "expired" | "idle" | "detached" | "host" | "restarted";

export interface SessionInfo {
  id: string;
  task: string;
  requester: string;
  conversation?: string;
  /** When it ends, epoch ms. */
  until: number;
}

/** Input as the page saw it. */
export interface PageInput {
  type: "pointerdown" | "keydown" | "wheel";
  x?: number;
  y?: number;
  key?: string;
}

interface Dispatched {
  at: number;
  type: PageInput["type"];
  x?: number;
  y?: number;
  key?: string;
}

/**
 * How long after the owner allows a session, or hands it back, a scroll of
 * theirs is not taken for a takeover: their hand is still leaving the
 * trackpad. A click or a key is never let pass, as on the Mac.
 */
export const GRACE_MS = 3_000;
/** The longest one movement of the owner's pointer is counted over: past it the count begins again with the last step, and after a rest this long from nothing. */
const TRAVEL_MS = 500;
/** How long a point KOS's pointer went to is known for its own: longer than a click, as a busy page reports moves late. */
const AIMED_MS = 5_000;
/** How long KOS's own input is remembered, to be told from the owner's. */
const ECHO_MS = 1_500;
/** How far, in CSS pixels, the page's report of a click may be from where KOS aimed it. */
const ECHO_SLACK = 2;

export class Session {
  /** Tabs that are the session's: the ones it opened, and the ones the owner handed it. */
  readonly tabs = new Set<number>();
  private held = false;
  private lastCall: number;
  /** Until when the owner's hand is theirs alone: just after they allowed it or handed it back. */
  private graceUntil: number;
  private readonly echoes: Dispatched[] = [];
  /** Where KOS put the pointer lately. The last is kept however old: the browser reports it again as the page changes under it. */
  private aimed: { at: number; x: number; y: number }[] = [];
  /** The owner's pointer as last seen, and how far its movement has gone. */
  private hand: { at: number; began: number; x: number; y: number; far: number } | undefined;

  constructor(
    readonly info: SessionInfo,
    now: number,
  ) {
    this.lastCall = now;
    this.graceUntil = now + GRACE_MS;
  }

  /** Whether the owner has taken it over. */
  get paused(): boolean {
    return this.held;
  }

  /** The owner takes it over: its idle clock stops, since KOS is waiting on them, not idle. */
  pause(): void {
    this.held = true;
  }

  /**
   * The owner hands it back: the idle clock starts again from now, and their hand is not a takeover for a moment.
   * Handed back by their voice there was no press for a hand to be leaving: it takes over again at once.
   */
  resume(now: number, byVoice = false): void {
    this.held = false;
    this.lastCall = now;
    this.graceUntil = byVoice ? now : now + GRACE_MS;
  }

  touch(now: number): void {
    this.lastCall = now;
  }

  /** Whether the page's report of input now is the owner taking over: theirs, not KOS's, and not a scroll in the grace after they allowed it or handed it back. */
  takesOver(input: PageInput, now: number): boolean {
    if (!this.isOwners(input, now)) return false;
    return input.type !== "wheel" || now >= this.graceUntil;
  }

  /** Why the session is over at `now`, if it is. Paused, it is never idle. */
  over(now: number, idleMs: number): EndReason | undefined {
    if (now >= this.info.until) return "expired";
    if (!this.held && now - this.lastCall >= idleMs) return "idle";
    return undefined;
  }

  /** A command KOS sent a tab: its input remembered, so the page's report of it is known for KOS's. */
  dispatching(method: string, params: Record<string, unknown>, now: number): void {
    this.prune(now);
    const num = (k: string): number | undefined => (typeof params[k] === "number" ? (params[k] as number) : undefined);
    if (method === "Input.dispatchMouseEvent") {
      const type = params["type"] === "mousePressed" ? "pointerdown" : params["type"] === "mouseWheel" ? "wheel" : undefined;
      const [x, y] = [num("x"), num("y")];
      if (x !== undefined && y !== undefined) this.aimed.push({ at: now, x, y });
      if (type) this.echoes.push({ at: now, type, ...(num("x") !== undefined ? { x: num("x")! } : {}), ...(num("y") !== undefined ? { y: num("y")! } : {}) });
    } else if (method === "Input.dispatchKeyEvent" && (params["type"] === "keyDown" || params["type"] === "rawKeyDown") && typeof params["key"] === "string") {
      this.echoes.push({ at: now, type: "keydown", key: params["key"] });
    }
  }

  /**
   * Whether input the page saw was the owner's: none of KOS's own matches it.
   * KOS's input comes through the debugger as the browser's own, trusted as
   * the owner's is, so it is told apart by where and when, not by the page's
   * word. A click or scroll from a frame that could not be placed in the tab
   * has no point, and is KOS's when KOS did one of that kind a moment before.
   */
  isOwners(input: PageInput, now: number): boolean {
    this.prune(now);
    const unplaced = input.type !== "keydown" && (input.x === undefined || input.y === undefined);
    const i = this.echoes.findIndex(
      (e) =>
        e.type === input.type &&
        (input.type === "keydown"
          ? e.key === input.key
          : unplaced || (e.x !== undefined && e.y !== undefined && Math.abs(e.x - input.x!) <= ECHO_SLACK && Math.abs(e.y - input.y!) <= ECHO_SLACK)),
    );
    if (i < 0) return true;
    this.echoes.splice(i, 1);
    return false;
  }

  /**
   * Whether the owner's pointer, at these points one after another, has moved
   * them into taking over: `travel` px in one movement, not counting where
   * KOS's own went, nor in the moment after they allowed it or handed it back.
   */
  moved(points: readonly { x: number; y: number }[], now: number, travel: number): boolean {
    this.aimed = this.aimed.filter((a, i) => i === this.aimed.length - 1 || now - a.at <= AIMED_MS);
    for (const p of points) {
      if (this.aimed.some((a) => Math.abs(a.x - p.x) <= ECHO_SLACK && Math.abs(a.y - p.y) <= ECHO_SLACK)) continue;
      const was = this.hand;
      const step = was && now - was.at <= TRAVEL_MS ? Math.hypot(p.x - was.x, p.y - was.y) : 0;
      const goesOn = was !== undefined && now - was.began <= TRAVEL_MS;
      this.hand = { at: now, began: goesOn ? was.began : now, ...p, far: now < this.graceUntil ? 0 : (goesOn ? was.far : 0) + step };
      if (this.hand.far >= travel) {
        this.hand = undefined;
        return true;
      }
    }
    return false;
  }

  private prune(now: number): void {
    while (this.echoes.length && now - this.echoes[0]!.at > ECHO_MS) this.echoes.shift();
  }
}
