/**
 * A finger and the keyboard on screen it types with (docs/design.md, Touch).
 * The sizes are touch.css's; this is what a stylesheet cannot do.
 */
import { followTop } from "@kos/kit";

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

/** How near the left edge, in px, a finger comes down for a swipe in to open the drawer from there; the strip an installed app takes from the system (takeEdges). */
const EDGE = 24;

/** Whether a finger's travel (`dx` left is negative) is a swipe back to the left edge: far enough, and more across than down. */
export function swipedShut(dx: number, dy: number): boolean {
  return dx <= -SWIPE && Math.abs(dx) > 1.5 * Math.abs(dy);
}

/** Whether a finger that came down at `startX` and travelled `dx`, `dy` swiped in from the left edge, as a phone's drawer opens. */
export function swipedOpen(startX: number, dx: number, dy: number): boolean {
  return startX <= EDGE && dx >= SWIPE && Math.abs(dx) > 1.5 * Math.abs(dy);
}

/** The width under which the shell is a phone's: a bar at the top and the nav a drawer (styles.css, 860px). */
export const PHONE = "(max-width: 860px)";

/** How far, in px, a finger moves before its swipe is read as across or as down. */
const SLOP = 8;

const EDITABLE = "input, textarea, select, [contenteditable='true']";

/**
 * Keep what is being typed into in sight while the keyboard comes and goes:
 * `--kb-inset` on the root says how much it covers, so a sheet can end above
 * it, and the focused field is scrolled into its scroller's view each time
 * the room changes; `data-keyboard`, that there is one. A sheet whose foot is pinned under its body hid a field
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
      root.toggleAttribute("data-keyboard", inset > 0);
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

/** Say on the root that the page is pinched in (`data-zoomed`): a finger then pans it every way, not up and down alone (touch.css). */
export function watchZoom(win: Window = window): () => void {
  const vv = win.visualViewport;
  const say = (): void => void win.document.documentElement.toggleAttribute("data-zoomed", (vv?.scale ?? 1) > 1.01);
  say();
  vv?.addEventListener("resize", say);
  return () => vv?.removeEventListener("resize", say);
}

/** Whether the page itself is held still: a sheet's lock (scrollLock.ts), a deck presented over it, or a page that fills the window. */
function pageHeld(doc: Document): boolean {
  const root = doc.documentElement;
  // Held by name, or by its own overflow (a page the window's height, touch.css): a hidden root still scrolls when told to.
  return root.hasAttribute("data-scroll-lock") || root.classList.contains("has-presenter") || /hidden|clip/.test(doc.defaultView?.getComputedStyle(root).overflowY ?? "");
}

/** Whether `el` can still scroll down the page (`by` over 0) or up it: the page's own scroller always scrolls, a box only when its overflow says so. */
function scrollsOn(el: Element, by: number, win: Window): boolean {
  const room = el.scrollHeight - el.clientHeight;
  if (room <= 1 || (by > 0 ? el.scrollTop >= room - 1 : el.scrollTop <= 0)) return false;
  return el === win.document.scrollingElement || /auto|scroll/.test(win.getComputedStyle(el).overflowY);
}

/** Scroll what is under `from` by `by` px: the nearest box that has that way left to go, on to the page at a box's end, unless the page is held. How far it went. */
function scrollUnder(from: Element | null, by: number, win: Window): number {
  const page = win.document.scrollingElement;
  for (let el = from; el; el = el.parentElement) {
    if (el === win.document.documentElement || el === win.document.body || !scrollsOn(el, by, win)) continue;
    const was = el.scrollTop;
    el.scrollTop = was + by;
    return el.scrollTop - was;
  }
  if (!page || pageHeld(win.document) || !scrollsOn(page, by, win)) return 0;
  const was = page.scrollTop;
  page.scrollTop = was + by;
  return page.scrollTop - was;
}

/**
 * Take a phone's left edge from the system, for an app on an iPhone's Home
 * Screen (main.tsx asks; in a tab the edge stays the browser's): iOS reads a
 * finger that comes down there as its Back and slides the whole page away,
 * over and over, and no CSS stops it. A touch that begins within EDGE of the
 * left side is prevented as it starts, which is the one thing that does, and
 * with that the browser gives the touch nothing of its own: so a tap there
 * is clicked here, on what was pressed, and a drag down scrolls what is
 * under it by the finger's travel (no glide after it lifts). A drag across
 * is the menu's (watchEdgeSwipe) or a pushed page's (kit, PagePush), which
 * hear the touch's moves as before. `wanted` says whether there is anything
 * for iOS to slide to: with nothing (keepOneEntry), the edge is the page's
 * like any other of it. Heard as the touch is captured: a pushed
 * page keeps its edge's touchstart from going further up.
 */
export function takeEdges(wanted: () => boolean, win: Window = window): () => void {
  const doc = win.document;
  let at: { x: number; y: number; target: Element | null; moved: boolean; down: boolean; went: number } | null = null;
  const down = (e: TouchEvent): void => {
    const t = e.touches[0];
    at = null;
    if (!t || e.touches.length !== 1 || !e.cancelable || t.clientX > EDGE || !win.matchMedia(PHONE).matches || !wanted()) return;
    // preventDefault on the edge's touchstart blocks iOS's navigation swipe since 13.4: pqina.nl/blog/blocking-navigation-gestures-on-ios-13-4
    e.preventDefault();
    at = { x: t.clientX, y: t.clientY, target: e.target instanceof Element ? e.target : null, moved: false, down: false, went: 0 };
  };
  const move = (e: TouchEvent): void => {
    const t = e.touches[0];
    if (!at || !t) return;
    const dx = t.clientX - at.x;
    const dy = t.clientY - at.y;
    if (!at.moved) {
      if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
      at.moved = true;
      at.down = Math.abs(dy) > Math.abs(dx);
    }
    if (!at.down) return;
    // By what is left of the finger's whole travel: what a box at its end did not take goes to the next move, what nothing took is spent.
    const by = -dy - at.went;
    at.went += scrollUnder(at.target, by, win) || by;
  };
  const up = (e: TouchEvent): void => {
    const was = at;
    const t = e.changedTouches[0];
    at = null;
    if (!was || was.moved || !was.target || !t) return;
    // Only what was pressed is clicked: a menu a long press opened under the finger is not.
    const under = doc.elementFromPoint(t.clientX, t.clientY);
    if (!under || !(under === was.target || under.contains(was.target) || was.target.contains(under))) return;
    if (under instanceof HTMLElement && under.matches(EDITABLE)) under.focus();
    // A finger's click, as the browser's own says it (pointerType): a calendar's cell asks.
    under.dispatchEvent(new PointerEvent("click", { bubbles: true, cancelable: true, composed: true, clientX: t.clientX, clientY: t.clientY, pointerType: "touch", isPrimary: true }));
  };
  const drop = (): void => {
    at = null;
  };
  doc.addEventListener("touchstart", down, { capture: true, passive: false });
  doc.addEventListener("touchmove", move, { capture: true, passive: true });
  doc.addEventListener("touchend", up, { capture: true, passive: true });
  doc.addEventListener("touchcancel", drop, { capture: true, passive: true });
  return () => {
    doc.removeEventListener("touchstart", down, { capture: true });
    doc.removeEventListener("touchmove", move, { capture: true });
    doc.removeEventListener("touchend", up, { capture: true });
    doc.removeEventListener("touchcancel", drop, { capture: true });
  };
}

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
  followTop(panel);
}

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
