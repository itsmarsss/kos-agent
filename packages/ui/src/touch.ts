/**
 * A finger and the keyboard on screen it types with (docs/design.md, Touch).
 * The sizes are touch.css's; this is what a stylesheet cannot do.
 */

/** A coarse pointer: a phone's or a tablet's finger. */
export const COARSE = "(pointer: coarse)";

/** Whether the pointer is a finger, false where the window cannot be asked. */
export function isCoarse(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(COARSE).matches;
}

/**
 * How much of the window, in px, the keyboard on screen covers: the layout
 * viewport's height less what is visible of it. iOS keeps the layout
 * viewport and shrinks only the visual one; Android shrinks both, and this
 * is then 0, the page already being the room left.
 */
export function keyboardInset(windowHeight: number, visibleHeight: number, visibleTop: number, scale = 1): number {
  // Pinched in, the visible viewport is smaller by the zoom and panned, not covered.
  const seen = scale === 1 ? visibleHeight + visibleTop : visibleHeight * scale;
  return Math.max(0, Math.round(windowHeight - seen));
}

/** How far, in px, a finger travels across before a drawer from the left edge shuts or opens. */
const SWIPE = 56;

/** How near the left edge, in px, a finger comes down for a swipe in to open the drawer from there. */
const EDGE = 24;

/** Whether a finger's travel (`dx` left is negative) is a swipe back to the left edge: far enough, and more across than down. */
export function swipedShut(dx: number, dy: number): boolean {
  return dx <= -SWIPE && Math.abs(dx) > 1.5 * Math.abs(dy);
}

/** Whether a finger that came down at `startX` and travelled `dx`, `dy` swiped in from the left edge, as a phone's drawer opens. */
export function swipedOpen(startX: number, dx: number, dy: number): boolean {
  return startX <= EDGE && dx >= SWIPE && Math.abs(dx) > 1.5 * Math.abs(dy);
}

const EDITABLE = "input, textarea, select, [contenteditable='true']";

/** What scrolls down the page under `el`: the nearest box that scrolls and has more than it shows, or the page itself. */
function scrollerOf(el: Element | null, win: Window): Element | null {
  for (let at = el; at && at !== win.document.documentElement; at = at.parentElement) {
    if (at.scrollHeight > at.clientHeight && /auto|scroll/.test(win.getComputedStyle(at).overflowY)) return at;
  }
  return win.document.scrollingElement;
}

/**
 * Take a phone's side edges from the system, for an installed app (main.tsx
 * asks; in a tab the edges stay the browser's): iOS reads a finger that comes
 * down there as its Back (or Forward) and slides the whole page away, over
 * and over, and no CSS stops it. A touch that begins within
 * EDGE of either side is prevented as it starts, which is the one thing that
 * does, and with that the browser gives the touch nothing of its own: so a
 * tap there is clicked here, and a drag down scrolls what is under it by the
 * finger's travel (no glide after it lifts). A drag across is the menu's
 * (watchEdgeSwipe), which hears the touch's moves as before.
 */
export function takeEdges(win: Window = window): () => void {
  let at: { x: number; y: number; target: Element | null; moved: boolean; scrolls: Element | null } | null = null;
  const down = (e: TouchEvent): void => {
    const t = e.touches[0];
    at = null;
    if (!t || e.touches.length !== 1 || !e.cancelable || !win.matchMedia(PHONE).matches) return;
    if (t.clientX > EDGE && t.clientX < win.innerWidth - EDGE) return;
    // preventDefault on the edge's touchstart blocks iOS's navigation swipe since 13.4: pqina.nl/blog/blocking-navigation-gestures-on-ios-13-4
    e.preventDefault();
    at = { x: t.clientX, y: t.clientY, target: e.target instanceof Element ? e.target : null, moved: false, scrolls: null };
  };
  const move = (e: TouchEvent): void => {
    const t = e.touches[0];
    if (!at || !t) return;
    const dx = t.clientX - at.x;
    const dy = t.clientY - at.y;
    if (!at.moved) {
      if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
      at.moved = true;
      // Down more than across, and no sheet holding the page still: it scrolls.
      if (Math.abs(dy) > Math.abs(dx)) at.scrolls = scrollerOf(at.target, win);
      if (at.scrolls === win.document.scrollingElement && win.document.documentElement.hasAttribute("data-scroll-lock")) at.scrolls = null;
    }
    if (!at.scrolls) return;
    at.scrolls.scrollTop -= dy;
    at.y = t.clientY;
  };
  const up = (e: TouchEvent): void => {
    const was = at;
    const t = e.changedTouches[0];
    at = null;
    if (!was || was.moved || !t) return;
    const under = win.document.elementFromPoint(t.clientX, t.clientY);
    if (!under) return;
    if (under instanceof HTMLElement && under.matches(EDITABLE)) under.focus();
    under.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, view: win, clientX: t.clientX, clientY: t.clientY }));
  };
  const drop = (): void => {
    at = null;
  };
  win.document.addEventListener("touchstart", down, { passive: false });
  win.document.addEventListener("touchmove", move, { passive: true });
  win.document.addEventListener("touchend", up, { passive: true });
  win.document.addEventListener("touchcancel", drop, { passive: true });
  return () => {
    win.document.removeEventListener("touchstart", down);
    win.document.removeEventListener("touchmove", move);
    win.document.removeEventListener("touchend", up);
    win.document.removeEventListener("touchcancel", drop);
  };
}

/**
 * Keep what is being typed into in sight while the keyboard comes and goes:
 * `--kb-inset` on the root says how much it covers, so a sheet can end above
 * it, and the focused field is scrolled into its scroller's view each time
 * the room changes. A sheet whose foot is pinned under its body hid a field
 * near the bottom behind the foot, the body having shrunk under it.
 */
export function watchKeyboard(win: Window = window): () => void {
  const root = win.document.documentElement;
  const vv = win.visualViewport;
  let frame = 0;
  const settle = (): void => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const inset = vv ? keyboardInset(win.innerHeight, vv.height, vv.offsetTop, vv.scale) : 0;
      root.style.setProperty("--kb-inset", `${inset}px`);
      const field = win.document.activeElement;
      if (isCoarse() && field instanceof HTMLElement && field.matches(EDITABLE)) field.scrollIntoView({ block: "nearest" });
    });
  };
  const onFocus = (e: FocusEvent): void => {
    if (e.target instanceof HTMLElement && e.target.matches(EDITABLE) && isCoarse()) settle();
  };
  vv?.addEventListener("resize", settle);
  win.addEventListener("resize", settle);
  win.document.addEventListener("focusin", onFocus);
  return () => {
    cancelAnimationFrame(frame);
    vv?.removeEventListener("resize", settle);
    win.removeEventListener("resize", settle);
    win.document.removeEventListener("focusin", onFocus);
  };
}

/** The width under which the shell is a phone's: a bar at the top and the nav a drawer (styles.css, 860px). */
export const PHONE = "(max-width: 860px)";

/** The width under which the page takes a phone's density (the tokens in styles.css's 640px block): its gutter, its composer row. */
export const PHONE_DENSITY = "(max-width: 640px)";

/** Where a drawer `width` px wide stands for a finger `offset` px from where it rests open: never past open (0), never past shut (its own width off the edge). */
export function acrossAt(offset: number, width: number): number {
  return Math.max(-width, Math.min(0, Math.round(offset)));
}

/**
 * Hold a drawer at the left edge where a finger has it, `offset` px from
 * where it rests open (0, or less: toward the edge), stopped dead at open
 * and at shut however far the finger goes on; `null` lets it go, to slide
 * on its own transition to wherever its class puts it.
 */
export function holdAcross(panel: HTMLElement, offset: number | null): void {
  if (offset === null) {
    panel.style.transition = "";
    panel.style.transform = "";
    return;
  }
  panel.style.transition = "none";
  panel.style.transform = `translateX(${acrossAt(offset, panel.offsetWidth)}px)`;
}

/** How far, in px, a finger moves before its swipe is read as across or as down. */
const SLOP = 8;

/**
 * Open the menu drawer when a finger swipes in from the window's left edge,
 * on a phone's frame only. The drawer (`panel`, when given) comes out with
 * the finger as it moves, and is let go as it lifts: `onOpen` is called
 * once per swipe that went far enough, and one that did not goes back.
 */
export function watchEdgeSwipe(onOpen: () => void, panel?: () => HTMLElement | null, win: Window = window): () => void {
  let from: { x: number; y: number } | null = null;
  let held: HTMLElement | null = null;
  const down = (e: TouchEvent): void => {
    const t = e.touches[0];
    from = e.touches.length === 1 && t && t.clientX <= EDGE && win.matchMedia(PHONE).matches ? { x: t.clientX, y: t.clientY } : null;
  };
  const move = (e: TouchEvent): void => {
    const t = e.touches[0];
    if (!from || !t || !panel) return;
    const dx = t.clientX - from.x;
    const dy = t.clientY - from.y;
    if (!held) {
      if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
      if (dx <= 0 || Math.abs(dx) <= 1.5 * Math.abs(dy)) {
        from = null;
        return;
      }
      held = panel();
    }
    if (held) holdAcross(held, dx - held.offsetWidth);
  };
  const up = (e: TouchEvent): void => {
    const t = e.changedTouches[0];
    const opens = Boolean(from && t && swipedOpen(from.x, t.clientX - from.x, t.clientY - from.y));
    if (opens) onOpen();
    const was = held;
    from = null;
    held = null;
    // Let go once the drawer's class says open (React draws it a frame on), so it slides on from the finger.
    if (was) win.requestAnimationFrame(() => win.requestAnimationFrame(() => holdAcross(was, null)));
  };
  // The browser took the touch for a gesture of its own (iOS's Back from the same edge): the swipe was not the drawer's, so it opens nothing and the drawer is let go at once, never out over a page that is sliding away.
  const taken = (): void => {
    const was = held;
    from = null;
    held = null;
    if (was) holdAcross(was, null);
  };
  win.document.addEventListener("touchstart", down, { passive: true });
  win.document.addEventListener("touchmove", move, { passive: true });
  win.document.addEventListener("touchend", up, { passive: true });
  win.document.addEventListener("touchcancel", taken, { passive: true });
  return () => {
    win.document.removeEventListener("touchstart", down);
    win.document.removeEventListener("touchmove", move);
    win.document.removeEventListener("touchend", up);
    win.document.removeEventListener("touchcancel", taken);
  };
}
