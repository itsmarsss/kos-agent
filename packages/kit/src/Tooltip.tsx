import {
  cloneElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import { createPortal } from "react-dom";

import { overlap, tipFallback, tipPlace, type Box, type TipRoom, type TipSide, type TipSpot } from "./tipPlace.js";
import { useDismiss } from "./useDismiss.js";

/** Space kept between the card and the window's edge, and between the card and what it points at; how near its corner the arrow may go. */
const ROOM: TipRoom = { gap: 8, edge: 8, inset: 12 };
/** Above, below when there is no room above. */
const ABOVE: readonly TipSide[] = ["top", "bottom"];
/** Beside, clear of a block in a grid: right, left, then below or above. */
const BESIDE: readonly TipSide[] = ["right", "left", "bottom", "top"];
/** Clear of a band the element sits in: below it, above it, then beside. */
const CLEAR: readonly TipSide[] = ["bottom", "top", "right", "left"];

/** The card's class for the side it is on: the arrow's edge and the way it settles in. */
const SIDE_CLASS: Record<TipSide, string> = { top: "", bottom: " kos-tip--below", left: " kos-tip--left", right: " kos-tip--right" };

/** Closes the card open now, so a second one opening closes the first. */
let shown: (() => void) | null = null;

const boxOf = (r: DOMRect): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });

/** The nearest ancestor that scrolls, which clips what it holds: a calendar's hours, a list. */
function scroller(el: HTMLElement): HTMLElement | null {
  for (let at = el.parentElement; at && at !== document.body; at = at.parentElement) {
    const style = getComputedStyle(at);
    if (/(auto|scroll)/.test(`${style.overflowX} ${style.overflowY}`)) return at;
  }
  return null;
}

/** What the card hands the element it points at. */
export interface TooltipAnchorProps {
  ref: Ref<HTMLElement>;
  /** Out of the tab order, so a long chat is not a tab stop per time; absent inside a link or button. */
  tabIndex: number | undefined;
  "aria-describedby": string | undefined;
  onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
  onPointerLeave: (event: PointerEvent<HTMLElement>) => void;
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onClick: () => void;
  onFocus: () => void;
  onBlur: () => void;
}

export interface TooltipProps {
  /** What the card says. */
  tip: ReactNode;
  /**
   * What the card says in words, for a screen reader whether or not it is
   * open: the element's description, or its link's or button's when it sits
   * in one.
   */
  describe?: string;
  /** The one element it points at, which takes the anchor's props: a ref, focus and the pointer. Its own handlers still run. */
  children: ReactElement<TooltipAnchorProps>;
  /** How long the pointer rests before it opens, in ms: a card over a busy grid should not flash as the pointer crosses it. */
  delay?: number;
  /** A larger card of facts, its words to the left: a calendar item's. */
  card?: boolean;
  /**
   * The element is itself a control (a calendar block): it keeps its tab
   * stop and its press, the card opens on hover and on keyboard focus, and
   * never on a tap, which is the control's.
   */
  control?: boolean;
  /**
   * Beside its element rather than above it, never over it: right, left, then
   * below or above, inside the element's scrolling box as well as the window.
   * For a block in a grid, whose neighbours a card above would cover.
   */
  beside?: boolean;
  /**
   * With `beside`, a selector for a band around the element the card keeps
   * clear of as well (a week's all-day lane): below the band, else above
   * it, beside the element only when neither holds; its arrow still on the
   * element.
   */
  clear?: string;
}

/**
 * A small card over what it explains, as Discord shows a time.
 *
 * It opens at once under the pointer, and a tap toggles it where there is no
 * pointer to hover (not inside a link or button, whose tap opens what it
 * opens). It is no tab stop of its own, since a long chat would be one per
 * time, but focus that lands on it another way (a screen reader, a script)
 * opens it, as does keyboard focus on a link or button it sits inside, which
 * it then leaves the only focusable one; a press that focuses the row does
 * not. It never points at an element hidden in its place. A press away or
 * Escape closes it;
 * a scroll or resize carries it along with its element, and closes it only
 * when the element leaves the window (with `beside`, the box it scrolls in).
 * One is open at a time. It sits above its element, below when there is no
 * room above, or with `beside` to its right, left, below or above, the first
 * that holds it whole; slid along that side to stay inside, its arrow on the
 * element's middle, placed again when its content grows (`tipPlace`). It is
 * drawn at the body, so a bubble that clips its overflow does not cut it off.
 */
export function Tooltip({ tip, describe, children, delay = 0, card: large = false, control = false, beside = false, clear }: TooltipProps): ReactElement {
  const id = useId();
  const describedBy = useId();
  const [open, setOpen] = useState(false);
  const [spot, setSpot] = useState<TipSpot | null>(null);
  const anchor = useRef<HTMLElement>(null);
  const card = useRef<HTMLDivElement>(null);
  // A tap focuses before it clicks; the click alone decides, so the focus is not taken as a keyboard's.
  const tapping = useRef(false);
  // The link or button the element sits inside, which takes focus in its place.
  const [host, setHost] = useState<HTMLElement | null>(null);
  // A hover waiting out `delay`.
  const waiting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const later = (): void => {
    clearTimeout(waiting.current);
    if (delay <= 0) setOpen(true);
    else waiting.current = setTimeout(() => setOpen(true), delay);
  };
  const shut = (): void => {
    clearTimeout(waiting.current);
    setOpen(false);
  };
  useEffect(() => () => clearTimeout(waiting.current), []);

  useLayoutEffect(() => {
    setHost(anchor.current?.parentElement?.closest<HTMLElement>("a[href], button") ?? null);
  }, []);

  useEffect(() => {
    if (!host) return undefined;
    // A press focuses the link or button it lands on; only focus the keys moved there opens the card.
    const show = (): void => {
      if (host.matches(":focus-visible")) setOpen(true);
    };
    const hide = (): void => setOpen(false);
    host.addEventListener("focus", show);
    host.addEventListener("blur", hide);
    return () => {
      host.removeEventListener("focus", show);
      host.removeEventListener("blur", hide);
    };
  }, [host]);

  // Open inside a link or button, the card describes that, where a screen reader is; the element inside it is not reached.
  useEffect(() => {
    // A `describe` already describes it, whether or not the card is open: once is enough.
    if (!host || !open || describe) return undefined;
    const before = host.getAttribute("aria-describedby");
    host.setAttribute("aria-describedby", [before, id].filter(Boolean).join(" "));
    return () => {
      if (before === null) host.removeAttribute("aria-describedby");
      else host.setAttribute("aria-describedby", before);
    };
  }, [host, open, id, describe]);

  // The row is what a screen reader lands on, so the words describe it.
  useEffect(() => {
    if (!host || !describe) return undefined;
    const before = host.getAttribute("aria-describedby");
    host.setAttribute("aria-describedby", [before, describedBy].filter(Boolean).join(" "));
    return () => {
      if (before === null) host.removeAttribute("aria-describedby");
      else host.setAttribute("aria-describedby", before);
    };
  }, [host, describe, describedBy]);

  // Escape is heard last and passed on: a card the pointer merely rests on must not
  // swallow the Escape meant for the preview, drawer or dialog it sits in. A scroll
  // or resize moves the card with its element rather than closing it (below).
  useDismiss(open, () => setOpen(false), { inside: [anchor, card], escape: "dialog", scroll: false, resize: false });

  // One card at a time: opening this one closes whichever was open.
  useEffect(() => {
    if (!open) return undefined;
    const close = (): void => setOpen(false);
    shown?.();
    shown = close;
    return () => {
      if (shown === close) shown = null;
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) {
      setSpot(null);
      return undefined;
    }
    const place = (): void => {
      const at = anchor.current?.getBoundingClientRect();
      const box = card.current?.getBoundingClientRect();
      if (!at || !box) return;
      // An element hidden in its place (a rail's time under the row's ⋯) has no card to point at.
      if (getComputedStyle(anchor.current!).visibility === "hidden") {
        setOpen(false);
        return;
      }
      const view: Box = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
      // Beside a block, the box it scrolls in bounds the card too, and the block's part out of it is not pointed at.
      const clip = beside ? scroller(anchor.current!) : null;
      const inner = clip ? overlap(view, boxOf(clip.getBoundingClientRect())) : null;
      const bounds = inner ?? view;
      if (at.bottom < bounds.top || at.top > bounds.bottom || at.right < bounds.left || at.left > bounds.right) {
        setOpen(false);
        return;
      }
      // Clear of a band: the element as tall as the band, so the card goes under or over all of it.
      const band = beside && clear ? anchor.current!.closest(clear)?.getBoundingClientRect() : undefined;
      const from: Box = band ? { left: at.left, right: at.right, top: Math.min(at.top, band.top), bottom: Math.max(at.bottom, band.bottom) } : boxOf(at);
      const sides = band ? CLEAR : beside ? BESIDE : ABOVE;
      const size = { width: box.width, height: box.height };
      // The arrow points at the element, whatever the card keeps clear of.
      const aim = boxOf(at);
      setSpot(tipPlace(from, size, bounds, sides, ROOM, aim) ?? (inner ? tipPlace(from, size, view, sides, ROOM, aim) : null) ?? tipFallback(from, size, view, sides, ROOM, aim));
    };
    place();
    // A chat that streams scrolls itself under a resting pointer; the card follows, once a frame.
    let frame = 0;
    const moved = (): void => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        place();
      });
    };
    window.addEventListener("scroll", moved, true);
    window.addEventListener("resize", moved);
    // A card whose facts arrive after it opens grows; it is placed again at its new size.
    const grew = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(moved);
    if (card.current) grew?.observe(card.current);
    return () => {
      grew?.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", moved, true);
      window.removeEventListener("resize", moved);
    };
  }, [open, beside, clear]);

  const touch = (event: PointerEvent<HTMLElement>): boolean => event.pointerType === "touch" || event.pointerType === "pen";

  const mine: TooltipAnchorProps = {
    ref: anchor,
    tabIndex: host || control ? undefined : -1,
    "aria-describedby": host ? undefined : describe ? describedBy : open ? id : undefined,
    onPointerEnter: (event) => {
      if (!touch(event)) later();
    },
    onPointerLeave: (event) => {
      if (!touch(event)) shut();
    },
    onPointerDown: (event) => {
      tapping.current = touch(event);
      // A press on a control is the control's: a drag, or what it opens.
      if (control) shut();
    },
    onClick: () => {
      // Inside a row, a tap opens the row; the card would only flash before the page changes.
      if (tapping.current && !host && !control) setOpen((was) => !was);
      tapping.current = false;
    },
    onFocus: () => {
      if (control ? anchor.current?.matches(":focus-visible") : !tapping.current) setOpen(true);
    },
    onBlur: shut,
  };
  // The element's own handlers run first, then the card's.
  type Handler = (event?: unknown) => void;
  const own = children.props as unknown as Record<string, unknown>;
  const anchorProps: Record<string, unknown> = { ...mine };
  for (const key of ["onPointerEnter", "onPointerLeave", "onPointerDown", "onClick", "onFocus", "onBlur"] as const) {
    const theirs = own[key] as Handler | undefined;
    const ours = mine[key] as Handler;
    if (theirs) anchorProps[key] = (event: unknown) => (theirs(event), ours(event));
  }
  if (control && own.tabIndex !== undefined) anchorProps.tabIndex = own.tabIndex;

  return (
    <>
      {cloneElement(children, anchorProps)}
      {/* Kept at the body, out of the row's own words. */}
      {describe &&
        createPortal(
          <span id={describedBy} hidden>
            {describe}
          </span>,
          document.body,
        )}
      {open &&
        createPortal(
          <div
            ref={card}
            id={id}
            role="tooltip"
            className={`kos-tip${large ? " kos-tip--card" : ""}${spot ? SIDE_CLASS[spot.side] : ""}`}
            style={spot ? { left: spot.left, top: spot.top, ["--tip-arrow" as string]: `${spot.arrow}px` } : { left: 0, top: 0, visibility: "hidden" }}
          >
            {tip}
          </div>,
          document.body,
        )}
    </>
  );
}
