import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, m } from "motion/react";

import { ChevronDown, ease, float, useDismiss } from "@kos/kit";
import { middleEllipsis, measure } from "./finder/names.js";
import { nudgeInside, panelMargin, place, type Placement } from "./popover.js";

/**
 * A dropdown that belongs to this surface.
 *
 * A native select renders with the operating system's own chrome, which is the
 * one control on the page that ignores everything else about how the app
 * looks. Keyboard behaviour is kept: arrows move, Enter picks, Escape closes.
 *
 * The menu is rendered into the document body rather than beside its button.
 * Absolutely positioned inside a card it was clipped by any ancestor that
 * scrolls and stacked below anything with a higher z-index further up the
 * tree, so a long list like the timezone picker came out cut off or covered.
 * Being taken out of the flow it also has to be told where to go, and to
 * close when the page moves underneath it.
 */

export interface SelectOption {
  value: string;
  label: string;
  hint?: string;
  /** A mark before the label: a project's tile, a blob's face. */
  icon?: ReactNode;
}

export function Select({
  value,
  options,
  onChange,
  label,
  disabled,
  className = "",
  shown,
  brief,
}: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  label: string;
  disabled?: boolean;
  className?: string;
  /** What the button says, where that is shorter or truer than the chosen option's label. */
  shown?: string;
  /** A shorter word still, for a row with no room for `shown` (the composer's, styles.css); the full one stays its description. */
  brief?: string;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const valueId = useId();
  const [cursor, setCursor] = useState(0);
  const [at, setAt] = useState<Placement | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLUListElement>(null);

  const current = options.find((o) => o.value === value);

  const measure = useCallback(() => {
    const rect = button.current?.getBoundingClientRect();
    if (rect) setAt(place(rect));
  }, []);

  // Before paint, so the menu never appears in the wrong place first.
  useLayoutEffect(() => {
    if (open) measure();
  }, [open, measure]);
  // A menu wider than its button can still overrun the edge: kept inside once it is drawn, and again when the window changes.
  const placed = open && at !== null;
  useLayoutEffect(() => {
    const el = menu.current;
    if (!placed || !el) return undefined;
    const fit = (): void => nudgeInside(el, panelMargin());
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [placed]);

  // A press away or a scroll closes it; it handles its own keys, and a resize places it again.
  useDismiss(open, () => setOpen(false), { inside: [root, menu], resize: false, escape: false });
  useEffect(() => {
    if (!open) return;
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [open, measure]);

  useEffect(() => {
    if (open)
      setCursor(
        Math.max(
          0,
          options.findIndex((o) => o.value === value),
        ),
      );
  }, [open, options, value]);

  // Closed from the keys, the focus goes back to the button, as a native select's does.
  const done = (): void => {
    setOpen(false);
    button.current?.focus();
  };
  const pick = (next: string): void => {
    onChange(next);
    done();
  };

  return (
    <div className={`sel ${className}`} ref={root}>
      <button
        type="button"
        ref={button}
        className="sel-button"
        aria-label={label}
        // What it holds, said after its name: the label alone hid the choice from a screen reader.
        aria-describedby={valueId}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className="sel-value" id={valueId}>
          {current?.icon && <span className="sel-icon" aria-hidden="true">{current.icon}</span>}
          {brief ? (
            <>
              <span className="sel-full">{shown ?? current?.label ?? value}</span>
              <MiddleCut className="sel-brief" text={brief} />
            </>
          ) : (
            (shown ?? current?.label ?? value)
          )}
        </span>
        <span className="sel-caret"><ChevronDown size={10} title="" /></span>
      </button>

      {createPortal(
        <AnimatePresence>
          {open && at && (
            <m.ul
              className="sel-menu"
              role="listbox"
              style={{
                left: at.left,
                ...(at.top !== undefined ? { top: at.top } : {}),
                ...(at.bottom !== undefined ? { bottom: at.bottom } : {}),
                minWidth: at.minWidth,
                maxHeight: at.maxHeight,
                transformOrigin: at.top !== undefined ? "top left" : "bottom left",
              }}
              variants={float}
              initial="hidden"
              animate="show"
              exit="hidden"
              transition={ease}
              tabIndex={-1}
              // Focused on mount so the keys work without a second click.
              ref={(el) => {
                menu.current = el;
                if (el) {
                  el.focus();
                }
              }}
              onKeyDown={(e) => {
                // Its own Escape, not the drawer's or dialog's it sits in as well.
                if (e.key === "Escape") {
                  e.stopPropagation();
                  e.preventDefault();
                  done();
                }
                // Tab leaves it as a native select is left: shut, the focus back on its button, and on from there.
                if (e.key === "Tab") done();
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setCursor((c) => (c + 1) % options.length);
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setCursor((c) => (c - 1 + options.length) % options.length);
                }
                if (e.key === "Enter") {
                  e.preventDefault();
                  const opt = options[cursor];
                  if (opt) pick(opt.value);
                }
              }}
            >
              {options.map((opt, i) => (
                <li key={opt.value}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={opt.value === value}
                    className={`sel-option ${i === cursor ? "is-cursor" : ""} ${
                      opt.value === value ? "is-on" : ""
                    }`}
                    onMouseEnter={() => setCursor(i)}
                    onClick={() => pick(opt.value)}
                  >
                    <span className="sel-option-label">
                      {opt.icon && <span className="sel-icon" aria-hidden="true">{opt.icon}</span>}
                      {opt.label}
                    </span>
                    {opt.hint && (
                      <span className="sel-option-hint">{opt.hint}</span>
                    )}
                  </button>
                </li>
              ))}
            </m.ul>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </div>
  );
}

/**
 * The short word for a narrow row, cut in its middle when it still does not
 * fit, so a model's version stays ("claude…-4-8", not "claude-o…"). Its
 * whole text sits under the cut one, unseen, so the box keeps asking for
 * the room the whole text needs and the cut follows the room it is given.
 */
function MiddleCut({ className, text }: { className: string; text: string }): ReactElement {
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(text);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const fit = (): void => {
      const font = getComputedStyle(el).font;
      const room = el.clientWidth - 1;
      if (room <= 0 || measure(text, font) === undefined) return setShown(text);
      setShown(middleEllipsis(text, (t) => (measure(t, font) ?? 0) <= room, false));
    };
    fit();
    if (typeof ResizeObserver !== "function") return undefined;
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, [text]);
  return (
    <span className={className} aria-hidden="true">
      <span className="sel-brief-room">{text}</span>
      <span ref={ref} className="sel-brief-shown">
        {shown}
      </span>
    </span>
  );
}

