import { BOX_SETTLE_MS, AUTO_NEVER_DOC, AUTO_SESSIONS, AUTO_SPANS, MODE_WORDS, spanOf, untilOf, type AutoSpan, type ChatMode } from "@kos/shared";
import { AnimatePresence, m } from "motion/react";
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactElement, type RefObject } from "react";
import { createPortal } from "react-dom";

import { CheckIcon } from "./icons.js";
import { Switch } from "./kit.js";
import { MenuMore } from "./MenuMore.js";
import { Leaves } from "./Leaves.js";
import { ease, float } from "./motion.js";
import { useDismiss } from "./useDismiss.js";

/** One set of choices in the menu: the models, or how hard the model thinks. */
export interface BoxChoices {
  /** Its name, for a screen reader, and over it where `short` draws it as chips or `every` says it. */
  label: string;
  value: string;
  options: { value: string; label: string; /** Said beside the name, muted, or on a chip in its tooltip and to a reader alone: what a default is now, or a short name in full. `tip` is what stands behind it (a model's id), in its tooltip. */ note?: string; tip?: string }[];
  onChange: (value: string) => void;
  /** Words of one or two, side by side rather than a row each. */
  short?: boolean;
  /** A pick here is for every chat, beside a mode that is this chat's alone: its label is drawn over the rows. */
  every?: boolean;
}

/** What a chat runs on, as its surface can choose it. */
export interface BoxModel {
  /** What answers the next message; none, and the chip says the mode alone. */
  name?: string;
  /** The same in fewer words, where the row has no room for all of them. */
  brief?: string;
  choices: BoxChoices[];
  /** The way to every model setting, where the surface has one. */
  settings?: { label: string; act: () => void; tip?: string };
}

const MARGIN = 8;
const GAP = 6;
const STOPS = "[role^='menuitem']:not(:disabled), [role='switch'], a, .box-menu-settings";

/** The span each time set on this page came from: a chat keeps when Auto ends, not what was picked. */
const picked = new Map<ChatMode["until"], AutoSpan["id"]>();

/** The mode with sessions on or off. */
function withSessions(mode: ChatMode, on: boolean): ChatMode {
  const { sessions: _was, ...rest } = mode;
  return on ? { ...rest, sessions: true } : rest;
}

/**
 * The message box's one menu: the mode, how long Auto lasts and whether it
 * starts sessions, then what answers. Labels and controls alone, with one
 * link to what Auto never covers.
 *
 * Going into Auto is a choice made here and nowhere else: no key does it and
 * no press on the box does. It leaves the menu up, where how long it lasts
 * now shows; anything else picked shuts it.
 */
export function BoxMenu({ open, onClose, anchor, box, mode, onMode, model }: { open: boolean; onClose: () => void; anchor: RefObject<HTMLElement | null>; /** The whole message box, which it stands over. */ box: RefObject<HTMLElement | null>; mode: ChatMode; onMode: (mode: ChatMode) => void; model: BoxModel | undefined }): ReactElement {
  const menu = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<{ left: number; bottom: number; maxHeight: string } | null>(null);
  const shut = (): void => {
    onClose();
    // The focus goes back to what opened it when it is in the menu still, rather than to the top of the page.
    if (menu.current?.contains(document.activeElement)) anchor.current?.focus({ preventScroll: true });
  };
  // The box holds its place while a turn scrolls the thread over it, and moves as a keyboard comes or goes, when the menu is placed again.
  useDismiss(open, shut, { inside: [anchor, menu], scroll: false, resize: false });
  // From the box's left edge, and over the whole of it, so never over the draft or Stop, and no taller than the room there: past that it scrolls.
  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = (): void => {
      const at = box.current?.getBoundingClientRect();
      if (!at) return;
      const top = window.visualViewport?.offsetTop ?? 0;
      setSpot({
        left: Math.max(MARGIN, Math.min(at.left, window.innerWidth - (menu.current?.offsetWidth ?? 0) - MARGIN)),
        bottom: window.innerHeight - at.top + GAP,
        maxHeight: `calc(${Math.max(0, at.top - GAP - MARGIN - top)}px - var(--safe-top, 0px))`,
      });
    };
    place();
    const views = [window, window.visualViewport];
    for (const view of views) view?.addEventListener("resize", place);
    // What is heard meanwhile may make the box taller under it.
    const grows = typeof ResizeObserver === "function" && box.current ? new ResizeObserver(place) : undefined;
    if (box.current) grows?.observe(box.current);
    return () => {
      views.forEach((view) => view?.removeEventListener("resize", place));
      grows?.disconnect();
    };
  }, [open]);
  // Placed (hidden until then, and a hidden row takes no focus), the focus goes in, onto the mode in force: going into Auto is then a step and a press, never the first key.
  const placed = open && spot !== null;
  useLayoutEffect(() => {
    if (!placed) return;
    menu.current?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]')?.focus({ preventScroll: true });
    // The model in force is in sight as it opens, however far down the list.
    const chosen = menu.current?.querySelector<HTMLElement>('.box-menu-rows [aria-checked="true"]');
    chosen?.scrollIntoView?.({ block: "nearest" });
  }, [placed]);
  const walk = (e: KeyboardEvent<HTMLDivElement>): void => {
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (e.key === "Tab") return shut();
    const end = e.key === "Home" ? 0 : e.key === "End" ? -1 : undefined;
    if (!step && end === undefined) return;
    e.preventDefault();
    const stops = [...(menu.current?.querySelectorAll<HTMLElement>(STOPS) ?? [])];
    const at = stops.indexOf(document.activeElement as HTMLElement);
    stops.at(end ?? (at + step) % stops.length)?.focus();
  };
  const inAuto = mode.mode === "auto";
  // What Auto adds moves the rows under the finger, so the second press of two is no press of the menu's: not its
  // sessions switch, not another span. A key names what it presses.
  const grew = useRef({ inAuto, at: -Infinity });
  useLayoutEffect(() => {
    if (open && grew.current.inAuto !== inAuto) grew.current.at = performance.now();
    grew.current.inAuto = inAuto;
  }, [open, inAuto]);
  /** Shut, it is drawn a moment longer as it leaves, and takes no press then. */
  const shown = useRef(open);
  shown.current = open;
  const early = useRef(false);
  const settling = (): boolean => performance.now() - grew.current.at < BOX_SETTLE_MS;
  const unmeant = (e: MouseEvent): void => {
    const swallowed = !shown.current || (e.detail > 0 && (early.current || settling()));
    early.current = false;
    if (!swallowed) return;
    e.preventDefault();
    e.stopPropagation();
  };
  const span = picked.get(mode.until) ?? spanOf(mode, Date.now());
  const sessions = mode.sessions ? { sessions: true } : {};
  const pick = (act: () => void): void => {
    act();
    shut();
  };
  const row = (choices: BoxChoices, option: BoxChoices["options"][number]): ReactElement => (
    <button key={option.value} type="button" role="menuitemradio" aria-checked={choices.value === option.value} {...(option.tip || (choices.short && option.note) ? { title: [choices.short && option.note, option.tip].filter(Boolean).join(". ") } : {})} {...(choices.short && option.note ? { "aria-label": `${option.label}, ${option.note}` } : {})} onClick={() => pick(() => choices.onChange(option.value))}>
      <span>
        {option.label}
        {!choices.short && option.note && <small> {option.note}</small>}
      </span>
      {!choices.short && choices.value === option.value && <CheckIcon size={13} title="" />}
    </button>
  );
  return createPortal(
    <AnimatePresence>
      {open && (
        <Leaves back={false}>
          <m.div ref={menu} className="box-menu kos-pop" role="menu" aria-label="Mode and model" style={spot ? { ...spot, transformOrigin: "bottom left" } : { visibility: "hidden" }} variants={float} initial="hidden" animate="show" exit="hidden" transition={ease} onKeyDown={walk} onPointerDownCapture={() => (early.current = settling())} onClickCapture={unmeant}>
            <div className="box-menu-body" ref={body}>
              <MenuMore way="up" box={body} />
              <div className="box-menu-chips" role="group" aria-label="Mode">
                {(["ask", "auto"] as const).map((name) => (
                  <button key={name} type="button" role="menuitemradio" aria-checked={mode.mode === name} title={MODE_WORDS[name].does} onClick={() => (name === "ask" ? pick(() => onMode({ mode: "ask" })) : inAuto ? undefined : onMode({ mode: "auto" }))}>
                    {MODE_WORDS[name].label}
                  </button>
                ))}
              </div>
              {inAuto && (
                <>
                  <div className="box-menu-chips" data-four="" role="group" aria-label="Auto lasts">
                    {AUTO_SPANS.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        role="menuitemradio"
                        title={s.label}
                        aria-label={s.label}
                        aria-checked={span === s.id}
                        onClick={() =>
                          pick(() => {
                            const until = untilOf(s.id, Date.now());
                            if (typeof until === "number") picked.set(until, s.id);
                            onMode({ mode: "auto", ...(until !== undefined ? { until } : {}), ...sessions });
                          })
                        }
                      >
                        {s.short}
                      </button>
                    ))}
                  </div>
                  <label className="box-menu-switch" title={AUTO_SESSIONS.hint}>
                    <span>{AUTO_SESSIONS.label}</span>
                    <Switch label={AUTO_SESSIONS.label} on={mode.sessions === true} onChange={(on) => onMode(withSessions(mode, on))} />
                  </label>
                </>
              )}
              <a className="box-menu-link" href={AUTO_NEVER_DOC} target="_blank" rel="noreferrer">
                What Auto never covers
              </a>
              {model && (model.choices.length > 0 || model.settings) && <hr />}
              {model?.choices.map((choices) =>
                choices.short ? (
                  <div key={choices.label} className="box-menu-short">
                    <span aria-hidden="true">{choices.label}</span>
                    <div className="box-menu-chips" role="group" aria-label={choices.label}>
                      {choices.options.map((option) => row(choices, option))}
                    </div>
                  </div>
                ) : (
                  <div key={choices.label} className="box-menu-rows" role="group" aria-label={choices.label}>
                    {choices.every && <span aria-hidden="true">{choices.label}</span>}
                    {choices.options.map((option) => row(choices, option))}
                  </div>
                ),
              )}
              {model?.settings && (
                <button type="button" className="box-menu-link box-menu-settings" {...(model.settings.tip ? { title: model.settings.tip } : {})} onClick={() => pick(model.settings!.act)}>
                  {model.settings.label}
                </button>
              )}
              <MenuMore way="down" box={body} />
            </div>
          </m.div>
        </Leaves>
      )}
    </AnimatePresence>,
    document.body,
  );
}
