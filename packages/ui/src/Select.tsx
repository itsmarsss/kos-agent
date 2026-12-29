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

import { ChevronDown, MenuMore, ease, float, markChanged, pointerMoved, useDismiss, Leaves } from "@kos/kit";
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
}: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  label: string;
  disabled?: boolean;
  className?: string;
  /** What the button says, where that is shorter or truer than the chosen option's label. */
  shown?: string;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const valueId = useId();
  const [cursor, setCursor] = useState(0);
  const [at, setAt] = useState<Placement | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLUListElement>(null);
  /** Until a click on a row: the next of a run of clicks (`detail`) is still the one on the button. */
  const unclicked = useRef(true);
  /** Shut, the list is drawn a moment longer as it leaves, and takes no press then. */
  const shownNow = useRef(open);
  shownNow.current = open;

  const current = options.find((o) => o.value === value);

  const measure = useCallback(() => {
    const rect = button.current?.getBoundingClientRect();
    const el = menu.current;
    if (rect) setAt(place(rect, el ? el.scrollHeight + el.offsetHeight - el.clientHeight : 0));
  }, []);

  // Before paint, so the menu never appears in the wrong place first.
  useLayoutEffect(() => {
    if (open) measure();
  }, [open, measure]);
  // A menu wider than its button can still overrun the edge: kept inside once per placement, after `at` has it where its button is.
  // A resize places it again (measure, then a new `at`), and that placement is nudged in turn, never a stale one.
  // Drawn, it is placed once more by how tall it is, and opens at the choice.
  const drawn = open && at !== null;
  useLayoutEffect(() => {
    if (!drawn) return;
    measure();
    menu.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: "center" });
  }, [drawn, measure]);
  useLayoutEffect(() => {
    const el = menu.current;
    if (!open || !at || !el) return;
    nudgeInside(el, panelMargin());
  }, [open, at]);

  // A press away or a scroll closes it; it handles its own keys, and a resize places it again.
  useDismiss(open, () => setOpen(false), { inside: [root, menu], by: root, resize: false, escape: false });
  useEffect(() => {
    if (!open) return;
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [open, measure]);

  // On the choice as it opens, and where the choices become others; the same ones in a new array leave it where the keys had it.
  const chosen = Math.max(0, options.findIndex((o) => o.value === value));
  const values = JSON.stringify(options.map((o) => o.value));
  useEffect(() => {
    if (open) setCursor(chosen);
  }, [open, chosen, values]);

  // Closed from the keys, the focus goes back to the button, as a native select's does.
  const done = (): void => {
    setOpen(false);
    button.current?.focus();
  };
  const pick = (next: string): void => {
    onChange(next);
    markChanged(button.current);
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
        onClick={() => {
          unclicked.current = true;
          setOpen((v) => !v);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className="sel-value" id={valueId}>
          {current?.icon && <span className="sel-icon" aria-hidden="true">{current.icon}</span>}
          {shown ?? current?.label ?? value}
        </span>
        <span className="sel-caret"><ChevronDown size={10} title="" /></span>
      </button>

      {createPortal(
        <AnimatePresence>
          {open && at && (
            <Leaves back={false}>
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
                onClickCapture={(e) => {
                  if (shownNow.current) return;
                  e.preventDefault();
                  e.stopPropagation();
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
                  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    const next = (cursor + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length;
                    setCursor(next);
                    menu.current?.querySelectorAll<HTMLElement>("[role='option']")[next]?.scrollIntoView?.({ block: "nearest" });
                  }
                  if (e.key === "Enter") {
                    e.preventDefault();
                    const opt = options[cursor];
                    if (opt) pick(opt.value);
                  }
                }}
              >
                <MenuMore way="up" box={menu} />
                {options.map((opt, i) => (
                  <li key={opt.value}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={opt.value === value}
                      className={`sel-option ${i === cursor ? "is-cursor" : ""} ${
                        opt.value === value ? "is-on" : ""
                      }`}
                      // A pointer that is moved, not one the list came or scrolled under: the keys have the cursor then.
                      onPointerMove={() => pointerMoved() && setCursor(i)}
                      // The second click of two on the button, however slow, where the menu came over it, picks nothing.
                      onClick={(e) => {
                        if (e.detail > 1 && unclicked.current) return;
                        unclicked.current = false;
                        pick(opt.value);
                      }}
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
                <MenuMore way="down" box={menu} />
              </m.ul>
            </Leaves>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </div>
  );
}
