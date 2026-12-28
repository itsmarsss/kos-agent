import { AnimatePresence, m, useReducedMotionConfig, type HTMLMotionProps, type Transition } from "motion/react";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactElement, type ReactNode } from "react";

import { type ChatLink, formatDuration, STATE_WORDS, VOICE_BARS, VoiceBars, type State } from "@kos/shared";

import { ChevronDown, CloseIcon, QuoteIcon } from "./icons.js";
import { hover, inPlace, listItem, spring } from "./motion.js";
import { markChanged } from "./sheetDrag.js";
import { Tooltip } from "./Tooltip.js";
import { useUnconfirmed } from "./unconfirmed.js";

/**
 * The small pieces the dashboard and KOS for Chrome are both made of, in
 * KOS's design language (docs/design.md), drawn by kit.css on the shared
 * tokens so a pill, a switch or a drawer is the same thing on either.
 */

export type Tone = "ok" | "warn" | "danger" | "accent" | "muted";

/** A state in a word: on, paused, failed. Coloured by what it means. */
export function Pill({ tone = "muted", title, children }: { tone?: Tone; title?: string; children: ReactNode }): ReactElement {
  return (
    <span className={`pill pill--${tone}`} title={title}>
      {children}
    </span>
  );
}

/**
 * A state as a Pill, in its one word and tone from `STATE_WORDS`: a run's
 * Done or Failed, a schedule's On or Off, a blob's Quiet. Every surface draws
 * a state this way, so one state never reads four ways.
 */
export function StatusPill({ state, title }: { state: State; title?: string }): ReactElement {
  const { word, tone } = STATE_WORDS[state];
  return (
    <Pill tone={tone} {...(title ? { title } : {})}>
      {word}
    </Pill>
  );
}

/**
 * A fact in a word or two: a tool family, a model class, a value. Not a
 * button, and not a state (that is a Pill). With `remove`, it ends in a
 * small × that takes it away: a hidden site, a hidden app.
 */
export function Tag({ mono = false, tone, title, remove, children }: { mono?: boolean; tone?: "warn"; title?: string; remove?: { label: string; onRemove: () => void }; children: ReactNode }): ReactElement {
  return (
    <span className={`tag${mono ? " tag--mono" : ""}${tone ? ` tag--${tone}` : ""}${remove ? " tag--removable" : ""}`} title={title}>
      {children}
      {remove && (
        <IconButton tone="bare" label={remove.label} onClick={remove.onRemove}>
          <CloseIcon size={10} title="" />
        </IconButton>
      )}
    </span>
  );
}

/** What a dot can say. Blue is working, yellow is waiting on you, red is broken, green has something unread or is on, grey is read, quiet or off. */
export type DotState = "working" | "needs-you" | "error" | "unread" | "read" | "on" | "off";

/** A state as a dot alone, its word in the tooltip: a thread, a build, a session. */
export function StatusDot({ state, label }: { state: DotState; label: string }): ReactElement {
  return <span className={`status-dot status-dot--${state}`} role="img" aria-label={label} title={label} />;
}

/** How many there are, beside a title or a group's name: a small capsule in the accent (or the card's tint). `more` says there are more than were counted ("500+"). */
export function Count({ n, more = false, said = false }: { n: number; more?: boolean; /** The page shows this same figure already, beside its title or on the chosen chip: a phone, which says a figure once, leaves this one out. Set from the two numbers, never assumed. */ said?: boolean }): ReactElement {
  return (
    <span className="count" data-n={n} data-said={said ? "" : undefined}>
      {more ? `${n}+` : n}
    </span>
  );
}

export interface CardProps {
  /** The small uppercase head. Absent, the card is a plain box. */
  title?: string;
  /** Shown beside the title when above zero. */
  count?: number;
  /** A Pill, at the head's right. */
  pill?: ReactNode;
  /** A small button or link, at the head's right. */
  action?: ReactNode;
  /** For a screen reader, when the title is not enough. */
  label?: string;
  className?: string;
  children: ReactNode;
}

/** A boxed section of a column or a page: a head, then its body. What else a section takes (a drop target's handlers) it is given. */
export function Card({ title, count, pill, action, label, className, children, ...rest }: CardProps & Omit<HTMLAttributes<HTMLElement>, keyof CardProps>): ReactElement {
  return (
    <section className={`card${className ? ` ${className}` : ""}`} aria-label={label ?? title} {...rest}>
      {(title || action || pill) && (
        <div className="card-head">
          {title && (
            <h2 className="label card-title">
              {title}
              {count !== undefined && count > 0 && <Count n={count} />}
            </h2>
          )}
          {(pill || action) && (
            <span className="card-acts">
              {pill}
              {action}
            </span>
          )}
        </div>
      )}
      {children}
    </section>
  );
}

/**
 * Words with the stretches a search matched marked: `marks` are [start, end)
 * offsets into `text`, as the host's search gives them. Drawn as elements,
 * so text from a chat or a file is never read as markup.
 */
export function Marked({ text, marks }: { text: string; marks: readonly (readonly [number, number])[] }): ReactElement {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const [start, end] of [...marks].sort((a, b) => a[0] - b[0])) {
    const s = Math.max(start, at);
    const e = Math.min(end, text.length);
    if (e <= s) continue;
    if (s > at) parts.push(text.slice(at, s));
    parts.push(<mark key={s} className="marked">{text.slice(s, e)}</mark>);
    at = e;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}

/**
 * Where something will be while it loads: a quiet block in its shape, with a
 * slow sheen (none for those who asked for less motion). A list draws a few
 * in the shape of its rows or cards, so nothing jumps when they arrive.
 */
export function Skeleton({ width, height, radius, className }: { width?: number | string; height?: number | string; radius?: number | string; className?: string }): ReactElement {
  return <span className={`skeleton${className ? ` ${className}` : ""}`} aria-hidden="true" style={{ width, height, borderRadius: radius }} />;
}

/** On or off, said by its label and drawn as a knob that slides. */
export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }): ReactElement {
  // Drawn from a read not confirmed yet (Unconfirmed), it waits: what it would switch may have changed.
  const unconfirmed = useUnconfirmed();
  return (
    <button type="button" className="switch" role="switch" aria-checked={on} aria-label={label} disabled={disabled || unconfirmed} aria-busy={unconfirmed || undefined} onClick={(e) => {
          onChange(!on);
          markChanged(e.currentTarget);
        }}>
      <m.span layout transition={hover} />
    </button>
  );
}

/** A chip's value, what it says, and what its tooltip says. */
export type ChipOption<V> = readonly [value: V, label: ReactNode, title?: string];

/**
 * One of a few values, each a chip; the chosen one is pressed. A filter, a
 * kind, tabs over a list: every such choice is drawn this way. With nothing
 * selected, the chips are a row of things to pick, none of them on.
 */
export function Chips<V extends string | number>({
  options,
  selected,
  onChoose,
  label,
  small = false,
  scroll = false,
  round = false,
}: {
  options: readonly ChipOption<V>[];
  selected?: V | null;
  onChoose: (v: V) => void;
  label?: string;
  small?: boolean;
  /** One row that scrolls sideways on its own when it runs out of room, rather than wrapping or widening the page. */
  scroll?: boolean;
  /** Capsules, for chips inside something round (the composer): round holds round (design.md, Shape). */
  round?: boolean;
}): ReactElement {
  return (
    <div className={`chips${small ? " chips--sm" : ""}${scroll ? " chips--scroll" : ""}${round ? " chips--round" : ""}`} role={label ? "group" : undefined} aria-label={label}>
      {options.map(([value, text, title]) => (
        <button key={String(value)} type="button" aria-pressed={value === selected} title={title} onClick={(e) => {
          onChoose(value);
          markChanged(e.currentTarget);
        }}>
          {text}
        </button>
      ))}
    </div>
  );
}

export interface IconButtonProps extends HTMLMotionProps<"button"> {
  /** What it does, for a screen reader and the tooltip. */
  label: string;
  /** danger turns red under the pointer; bare has no ring. */
  tone?: "danger" | "bare";
  /** Its thing is on (the microphone, listening): the accent on its tint, pointer or no. */
  lit?: boolean;
}

/** A round button holding one icon: quiet until the pointer is over it. */
export function IconButton({ label, tone, lit, className, title, type = "button", ...rest }: IconButtonProps): ReactElement {
  const cls = ["icon-btn", tone ? `icon-btn--${tone}` : "", lit ? "icon-btn--lit" : "", className ?? ""].filter(Boolean).join(" ");
  return <m.button type={type} className={cls} aria-label={label} title={title ?? label} {...(lit === undefined ? {} : { "aria-pressed": lit })} {...rest} />;
}

/** The page's, not a row's: there is one microphone, and the room it learned is the same at the next listening. */
const heardBars = new VoiceBars();

/**
 * Listening: the microphone's own level over the last moments (`VoiceBars`), the newest bar at the right. Flat while
 * not `on`, under reduced motion, and where the level cannot be had (micmeter.ts).
 */
export function ListeningBars({ on, level }: { on: boolean; /** The level now, as RMS from 0 to 1. */ level?: () => number | undefined }): ReactElement {
  const row = useRef<HTMLSpanElement>(null);
  const read = useRef(level);
  read.current = level;
  const moves = useReducedMotionConfig() !== true && on && level !== undefined;
  useEffect(() => {
    if (!moves) return;
    const all = [...row.current!.children] as HTMLElement[];
    const timer = setInterval(() => {
      heardBars.heights(performance.now(), read.current?.()).forEach((height, i) => (all[i]!.style.height = `${height}px`));
    }, VOICE_BARS.stepMs);
    return () => {
      clearInterval(timer);
      for (const bar of all) bar.style.height = "";
    };
  }, [moves]);
  return (
    <span ref={row} className="listening-bars" data-on={on || undefined} aria-hidden="true">
      {Array.from({ length: VOICE_BARS.count }, (_, i) => (
        <i key={i} />
      ))}
    </span>
  );
}

/** An IconButton that goes somewhere: the same circle, as a link. */
export function IconLink({ label, href, title, target, rel, children }: { label: string; href: string; title?: string; target?: string; rel?: string; children: ReactNode }): ReactElement {
  return (
    <a className="icon-btn" href={href} aria-label={label} title={title ?? label} target={target} rel={rel}>
      {children}
    </a>
  );
}

/** The line to the KOS whose turn is drawn: out of its reach, what runs there neither moves nor counts, as nobody knows (`workingLine`). */
export const KosLink = createContext<ChatLink>("on");

/** The time now, told each second; not `on`, the last one told. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return undefined;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/** KOS at work before it has a step to show: three dots, one after another; `still`, standing. */
export function WorkingDots({ still = false }: { still?: boolean }): ReactElement {
  return (
    <span className="live-dots" data-still={still || undefined} aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

/** 45s, 3m 20s, 1h 4m. A count that only ever grows in seconds stops reading. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes < 60) return `${minutes}m ${seconds}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

/** How long KOS has been at it, since a moment in ms, ticking each second; `still`, where it stood. */
export function Elapsed({ since, still = false }: { since: number; still?: boolean }): ReactElement {
  const now = useNow(!still);
  return <span className="live-elapsed">{formatElapsed(now - since)}</span>;
}

/**
 * How long an ask has before it expires on its own, ticking each second:
 * "expires in 42s", then "expiring" once its time is up. The approvals and
 * session asks of both device chats show it on the card.
 */
export function Countdown({ until, lead = "expires in" }: { until: number; lead?: string }): ReactElement {
  const now = useNow(true);
  const left = until - now;
  return <span className="countdown" data-soon={left < 15_000 || undefined}>{left > 0 ? `${lead} ${formatElapsed(left)}` : "expiring"}</span>;
}

/**
 * How long a step takes: counting each second while it runs, in whole
 * seconds and tabular digits so it does not jitter, beside a soft pulse;
 * how long it took once it has ("2.4s"). Nothing for a step kept before
 * steps were timed, rather than a wrong time.
 */
export function StepTime({ running, startedAt, ms }: { running: boolean; startedAt?: number | undefined; ms?: number | undefined }): ReactElement | null {
  const live = running && startedAt !== undefined;
  const still = useContext(KosLink) !== "on";
  const now = useNow(live && !still);
  if (live) {
    return (
      <span className="step-time step-time--live" data-still={still || undefined} aria-label={`running ${formatDuration(now - startedAt, true)}`}>
        <i aria-hidden="true" />
        {formatDuration(now - startedAt, true)}
      </span>
    );
  }
  return !running && ms !== undefined ? <span className="step-time">{formatDuration(ms)}</span> : null;
}

/** A small uppercase head over what it labels, with an action at its right. */
export function Section({ label, action, children }: { label: string; action?: ReactNode; children: ReactNode }): ReactElement {
  return (
    <m.section className="section" variants={listItem} layout="position">
      <div className="section-head">
        <p className="label">{label}</p>
        {action}
      </div>
      {children}
    </m.section>
  );
}

/** What is under a drawer: it opens to its height and closes from it, fading as it goes; at once where motion is reduced. */
export function Collapse({ open, children }: { open: boolean; children: ReactNode }): ReactElement {
  const still = useReducedMotionConfig() === true;
  const moves = (fade: Transition): Transition => (still ? { duration: 0 } : { height: spring, opacity: fade });
  return (
    <AnimatePresence initial={false}>
      {open && (
        <m.div
          className="collapse"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1, transition: moves(inPlace.enter) }}
          exit={{ height: 0, opacity: 0, transition: moves(inPlace.exit) }}
        >
          <div className="collapse-body">{children}</div>
        </m.div>
      )}
    </AnimatePresence>
  );
}

/** A row that opens what is under it: an icon on its tint, a title, a line of detail, what it carries on the right, a chevron. */
export function DrawerRow({ icon, tone, title, detail, open, onToggle, trailing, wrap = false }: { icon: ReactNode; tone: Tone; title: string; detail: string; open: boolean; onToggle: () => void; trailing?: ReactNode; wrap?: boolean }): ReactElement {
  return (
    <button type="button" className={wrap ? "drawer-row drawer-row--wrap" : "drawer-row"} aria-expanded={open} onClick={onToggle}>
      <span className="icon-tile" data-tone={tone}>
        {icon}
      </span>
      <span className="line-text">
        <strong>{title}</strong>
        <span>{detail}</span>
      </span>
      {trailing}
      <m.span className="chev" animate={{ rotate: open ? 180 : 0 }} transition={spring}>
        <ChevronDown size={12} />
      </m.span>
    </button>
  );
}

/**
 * What a step saw (a tab, a screen): small under the step, larger on a
 * press, smaller again on another. One piece wherever steps are shown, so
 * the dashboard's thread and KOS for Chrome's side panel show a step's
 * picture the same way.
 */
export function StepPicture({ src, alt = "What this step saw", caption, at }: { src: string; alt?: string; caption?: string | undefined; at?: number | undefined }): ReactElement {
  const [open, setOpen] = useState(false);
  const view = useContext(PictureViewer);
  if (view) {
    return (
      <button type="button" className="step-picture" onClick={(e) => view(e.currentTarget)} title={alt} data-picture={src} data-caption={caption} data-at={at}>
        <img src={src} alt={alt} loading="lazy" />
      </button>
    );
  }
  return (
    <button type="button" className={`step-picture${open ? " is-open" : ""}`} onClick={() => setOpen((v) => !v)} title={open ? "Smaller" : alt} aria-expanded={open}>
      <img src={src} alt={alt} loading="lazy" />
    </button>
  );
}

/**
 * Where a step's picture opens when pressed, given the picture's button:
 * a viewer over the page (the dashboard's Lightbox), which reads the
 * button's data-picture, data-caption and data-at. Without one the picture
 * grows in place, as KOS for Chrome's narrow panel has it.
 */
export const PictureViewer = createContext<((from: HTMLElement) => void) | null>(null);

/** Where a quote came from, as a person names it: a page's site, or the app's name as the Mac gave it. */
export function quoteSource(from: string): string {
  return /^https?:\/\/(?:www\.)?([^/:?#]+)/i.exec(from)?.[1] ?? from;
}

/**
 * What the owner quoted with their words (text they selected on a page or
 * in an app): a small head with the quote mark, a label and where it came
 * from, then the words in quotes, cut to a few lines, on a soft tint. In the
 * composer it is the attachment going with the next message, `label`led and
 * with `onRemove` as its ×; in the owner's bubble, what went with it. Cut
 * short, the whole of it is in a Tooltip. The dashboard's thread and both
 * device chats draw it; KOS for Mac's is `QuoteCard`.
 */
export function QuoteLine({ text, from, label, lines = 3, onRemove }: { text: string; from?: string; label?: string; lines?: number; onRemove?: () => void }): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const measure = (): void => {
      const words = el.firstElementChild;
      setCut(!!words && words.scrollHeight > words.clientHeight + 1);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [text, lines]);
  const source = from ? quoteSource(from) : "";
  const words = (
    <p className="quoted-text" style={{ WebkitLineClamp: lines }}>
      {text}
    </p>
  );
  return (
    <div className={`quoted${onRemove ? " quoted--chip" : ""}`}>
      <div className="quoted-head">
        <QuoteIcon />
        <span className="quoted-label">{label ?? (source || "Quoted")}</span>
        {label && source && <span className="quoted-from">{source}</span>}
        {onRemove && (
          <IconButton tone="bare" label="Leave the selection out" title="Leave it out" onClick={onRemove}>
            <CloseIcon size={10} title="" />
          </IconButton>
        )}
      </div>
      <div ref={box}>{cut ? <Tooltip tip={<span className="quoted-tip">{text}</span>}>{words}</Tooltip> : words}</div>
    </div>
  );
}

