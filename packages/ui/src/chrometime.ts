/**
 * A page's time, moved on by the test (`*.chrome.test.ts`). The timeouts and
 * intervals the dashboard sets, and what its Date says, go by this clock,
 * which runs as the real one does and can be put forward: `__pass(ms)` lets
 * at least `ms` go by at once, each timer due by then going off at its own
 * time and in order, and then waits until the page is at rest, what is on its
 * way there run on to its end. At least: before and after, each frame in which
 * something still moves takes the clock 100 ms further. So it is right for
 * "has ended" and for "never comes", and wrong for what is done soon after
 * something, within a limit or while it moves, and for what the browser times
 * itself (its long press, its own Back): those wait in real time. Outside of it transitions and frames come as they really
 * do, so a test that watches a move sees it as it is.
 * Test-only: nothing in the dashboard imports it.
 */

/** Run in the page before any script of its, so it is whole in itself. */
function standInTime(at: number | null, alive: string): void {
  const REST_WITHIN_MS = 10_000;
  /** How far a frame on the way to rest takes what moves. */
  const STEP_MS = 100;
  const Real = Date;
  const real = { set: setTimeout.bind(window), clear: clearTimeout.bind(window), now: performance.now.bind(performance), frame: requestAnimationFrame.bind(window) };
  const opened = (at ?? Real.now()) - real.now();
  let ahead = 0;
  const now = (): number => opened + real.now() + ahead;
  class Moved extends Real {
    constructor(...args: []) {
      if (args.length) super(...args);
      else super(now());
    }
    static override now(): number {
      return Math.floor(now());
    }
  }
  const waiting = new Map<number, { due: number; run: () => void; timer: number }>();
  let ids = 1_000_000_000;
  const arm = (id: number, due: number, run: () => void): void => {
    waiting.set(id, { due, run, timer: Number(real.set(() => (waiting.delete(id), run()), Math.max(0, due - now()))) });
  };
  const clear = (id?: number): void => {
    real.clear(waiting.get(Number(id))?.timer ?? id);
    waiting.delete(Number(id));
  };
  const set = (run: (...a: unknown[]) => void, ms = 0, ...args: unknown[]): number => {
    const id = ids++;
    arm(id, now() + Number(ms), () => run(...args));
    return id;
  };
  const every = (run: (...a: unknown[]) => void, ms = 0, ...args: unknown[]): number => {
    const id = ids++;
    const each = Math.max(4, Number(ms));
    const go = (due: number): void =>
      arm(id, due, () => {
        go(Math.max(due + each, now()));
        run(...args);
      });
    go(now() + each);
    return id;
  };

  // What moved: anything drawn anew, scrolled or resized.
  let moved = "";
  const root = (n: Node | null): string => (n instanceof Element ? `${n.tagName}.${n.getAttribute("class") ?? ""}` : (n?.nodeName ?? ""));
  const lives = (n: Node | null): boolean => !!(n instanceof Element ? n : n?.parentElement)?.closest(alive);
  new MutationObserver((all) => {
    const one = all.find((m) => !lives(m.target));
    if (one) moved = `${one.type} ${one.attributeName ?? ""} on ${root(one.target)}`;
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  for (const name of ["scroll", "resize"]) addEventListener(name, (e) => (moved = `${name} of ${root(e.target as Node)}`), { capture: true, passive: true });
  /** The animations under way that end, each run on by as much as the page's clock is. */
  const animated = (): string => {
    const all = document.getAnimations().filter((a) => (a.playState === "running" || a.pending) && a.effect?.getComputedTiming().endTime !== Infinity && !lives((a.effect as KeyframeEffect).target));
    for (const a of all) if (a.currentTime !== null) a.currentTime = Number(a.currentTime) + STEP_MS;
    return all[0] ? `an animation on ${root((all[0].effect as KeyframeEffect).target)}` : "";
  };
  /** Until nothing has moved for this many frames running. */
  const rest = async (frames: number): Promise<void> => {
    const end = real.now() + REST_WITHIN_MS;
    for (let still = 0; still < frames; ) {
      moved = "";
      await new Promise((r) => real.frame(() => real.set(() => r(undefined), 0)));
      const why = moved || animated() || (document.readyState === "complete" ? "" : "the page loading");
      still = why ? 0 : still + 1;
      if (why) ahead += STEP_MS;
      if (real.now() > end) throw new Error(`the page did not come to rest: ${why}`);
    }
  };
  const forward = async (ms: number): Promise<void> => {
    const to = now() + ms;
    for (;;) {
      const [next] = [...waiting].filter(([, w]) => w.due <= to).sort(([, a], [, b]) => a.due - b.due);
      if (!next) break;
      const [id, { due, run }] = next;
      clear(id);
      ahead += Math.max(0, due - now());
      run();
      // What it leads to is done, and drawn, before the next.
      await new Promise((r) => real.set(() => r(undefined), 0));
    }
    ahead += Math.max(0, to - now());
  };
  performance.now = () => real.now() + ahead;
  // An animation is started at a time of performance.now's, and runs by the browser's own.
  const start = Object.getOwnPropertyDescriptor(Animation.prototype, "startTime")!;
  Object.defineProperty(Animation.prototype, "startTime", {
    ...start,
    get(this: Animation) {
      const t = start.get!.call(this) as number | null;
      return t === null ? null : t + ahead;
    },
    set(this: Animation, t: number | null) {
      start.set!.call(this, t === null ? null : t - ahead);
    },
  });
  Object.assign(window, {
    requestAnimationFrame: (run: FrameRequestCallback) => real.frame((t) => run(t + ahead)),
    Date: Moved,
    setTimeout: set,
    clearTimeout: clear,
    setInterval: every,
    clearInterval: clear,
    __pass: async (ms: number): Promise<boolean> => {
      // At rest first: what is still on its way sets timers of its own.
      await rest(2);
      await forward(ms);
      await rest(3);
      // What waits still goes off by the clock as it is now.
      for (const [id, w] of [...waiting]) {
        real.clear(w.timer);
        arm(id, w.due, w.run);
      }
      return true;
    },
  });
}

export interface PageTime {
  /** The time the page is opened at; the real one unless said. */
  at?: string;
  /** What never rests beside a face (bars that follow a voice), by selector: the page is at rest whatever it does. */
  alive?: string;
}

/** The page's clock (a face blinks and breathes for ever, so none is waited for), as a script for Page.addScriptToEvaluateOnNewDocument. */
export const pageTime = ({ at, alive }: PageTime = {}): string => `(${standInTime.toString()})(${at === undefined ? "null" : Date.parse(at)}, ${JSON.stringify([".blob", ...(alive ? [alive] : [])].join())})`;

/** For the Chrome these run in: it draws the next frame once the last is drawn, not at a screen's pace. */
export const FREE_FRAMES = ["--disable-frame-rate-limit", "--disable-gpu-vsync"];
