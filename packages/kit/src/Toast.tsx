import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type FocusEvent, type ReactElement } from "react";
import { createPortal } from "react-dom";

import { AnimatePresence, m, useDragControls, type PanInfo } from "motion/react";

import { errorWords, MENTION_SOURCE, mentionIdOf, refLabel } from "@kos/shared";

import { announce } from "./Announcer.js";
import { BellIcon, CloseIcon, ErrorIcon, InfoIcon, SuccessIcon, WarningIcon } from "./icons.js";
import { IconButton } from "./kit.js";
import { spring } from "./motion.js";

/**
 * The one toast: a word from KOS about what just happened, for a moment.
 * `success` it was done, `error` it was not, `warning` it was done but
 * something did not follow, `info` a fact worth a glance (a no: Denied,
 * Halted), `neutral` a plain acknowledgement (Copied), `progress` still
 * under way until its handle says how it went.
 */
export type ToastVariant = "success" | "error" | "warning" | "info" | "neutral" | "progress";

/** A button on the toast that does one thing and puts the toast away: Undo, Retry, Sign in. */
export interface ToastAction {
  label: string;
  run: () => void;
}

/**
 * A place the toast is about, opened by its link: an app route (`#/...`), or
 * an https page, opened in a new tab. Anything else is dropped. Following the
 * link puts the toast away without `onDismiss`: it was answered, not waved off.
 */
export interface ToastLink {
  label: string;
  href: string;
}

export interface ToastOptions {
  /** A second, quieter line under the title. */
  description?: string;
  action?: ToastAction;
  link?: ToastLink;
  /** How long it stays, in ms; null stays until it is dismissed. Defaults by variant (`toastDuration`). */
  duration?: number | null;
  /** Called when the owner puts it away (its close, a swipe, Escape), never when it times out. */
  onDismiss?: () => void;
}

/** A shown toast, to change in place (a progress toast resolving) or take away. */
export interface ToastHandle {
  readonly id: number;
  update: (variant: ToastVariant, title: string, options?: ToastOptions) => void;
  dismiss: () => void;
}

/** How long each variant stays with nothing to press: an acknowledgement goes soon, a failure stays to be read. */
export const TOAST_MS: Readonly<Record<Exclude<ToastVariant, "progress">, number>> = {
  success: 4_000,
  neutral: 4_000,
  info: 6_000,
  warning: 8_000,
  error: 10_000,
};
/** At least this long for a toast holding a button or a link, so it can be reached. */
export const TOAST_ACTION_MS = 10_000;
/** At most this many on screen; the rest wait their turn, oldest first. */
const TOAST_MOST = 3;
/** The key that takes the focus to the toasts and back. */
const TOAST_KEY = "F8";

/** How long a toast stays: progress until it resolves, an error with an action until it is answered. */
export function toastDuration(variant: ToastVariant, options: ToastOptions = {}): number | null {
  if (options.duration !== undefined) return options.duration;
  if (variant === "progress") return null;
  if (variant === "error" && options.action) return null;
  const base = TOAST_MS[variant];
  return options.action || options.link ? Math.max(base, TOAST_ACTION_MS) : base;
}

export interface ToastEntry extends Omit<ToastOptions, "duration"> {
  id: number;
  variant: ToastVariant;
  title: string;
  /** The same toast said again while shown or waiting: one toast, counted. */
  count: number;
}

/** Its time: what is left of it, and the timer running it while it is on screen and not held. */
interface Clock {
  left: number | null;
  started: number;
  timer?: ReturnType<typeof setTimeout>;
}

let entries: readonly ToastEntry[] = [];
let next = 1;
/** Held while the pointer is on the stack, and while the focus is in it: either keeps every toast on screen. */
const holds = { pointer: false, focus: false };
const held = (): boolean => holds.pointer || holds.focus;
const clocks = new Map<number, Clock>();
const listeners = new Set<() => void>();

const keyOf = (e: Pick<ToastEntry, "variant" | "title" | "description">): string => `${e.variant}\u0000${e.title}\u0000${e.description ?? ""}`;

/**
 * Whether the same words again may be counted into this one: only a toast
 * that holds nothing of its own. Two Undos for two trashes are two toasts,
 * however alike their words.
 */
const countable = (e: Pick<ToastEntry, "variant" | "action" | "link" | "onDismiss">): boolean => e.variant !== "progress" && !e.action && !e.link && !e.onDismiss;

/** The same countable toast already shown or waiting, other than `id`. */
const twinOf = (e: ToastEntry, id = 0): ToastEntry | undefined => (countable(e) ? entries.find((x) => x.id !== id && countable(x) && keyOf(x) === keyOf(e)) : undefined);

/** A link the toast may carry: an app route, or an https page. */
function safeLink(link: ToastLink | undefined): ToastLink | undefined {
  if (!link) return undefined;
  if (link.href.startsWith("#/")) return link;
  try {
    return new URL(link.href).protocol === "https:" ? link : undefined;
  } catch {
    return undefined;
  }
}

/** On screen: the oldest few; the rest wait. */
const visible = (): readonly ToastEntry[] => entries.slice(0, TOAST_MOST);

function changed(list: readonly ToastEntry[]): void {
  entries = list;
  run();
  for (const l of listeners) l();
}

/** Start the timer of every toast on screen that has time and is not held; a waiting toast's time starts when it shows. */
function run(): void {
  if (held()) return;
  const now = Date.now();
  for (const e of visible()) {
    const c = clocks.get(e.id);
    if (!c || c.left === null || c.timer !== undefined) continue;
    c.started = now;
    c.timer = setTimeout(() => close(e.id, false), c.left);
  }
}

function stop(c: Clock): void {
  if (c.timer === undefined) return;
  clearTimeout(c.timer);
  c.timer = undefined;
  if (c.left !== null) c.left = Math.max(0, c.left - (Date.now() - c.started));
}

function restart(id: number, span: number | null): void {
  const c = clocks.get(id);
  if (c) stop(c);
  clocks.set(id, { left: span, started: 0 });
}

function close(id: number, byOwner: boolean): void {
  const e = entries.find((x) => x.id === id);
  const c = clocks.get(id);
  if (c) stop(c);
  clocks.delete(id);
  if (!e) return;
  if (byOwner) e.onDismiss?.();
  changed(entries.filter((x) => x.id !== id));
}

/** Words for a title: one line ends without a full stop, and a reference reads as its name, never as its token. */
function tidy(title: string): string {
  const words = toastWords(title.trim());
  return /^[^.]*[^.]\.$/.test(words) ? words.slice(0, -1) : words;
}

function say(e: Pick<ToastEntry, "variant" | "title" | "description" | "action">): void {
  const parts = [e.title, e.description, e.action ? `${e.action.label}: press ${TOAST_KEY}` : undefined].filter(Boolean);
  announce(parts.join(". "), e.variant === "error" ? "assertive" : "polite");
}

function entryOf(id: number, variant: ToastVariant, title: string, options: ToastOptions, count: number): ToastEntry {
  const { duration: _, link, ...rest } = options;
  const safe = safeLink(link);
  return { ...rest, ...(safe ? { link: safe } : {}), id, variant, title: tidy(title), count };
}

function show(variant: ToastVariant, title: string, options: ToastOptions = {}): ToastHandle {
  const fresh = entryOf(0, variant, title, options, 1);
  const twin = twinOf(fresh);
  if (twin) {
    restart(twin.id, toastDuration(variant, options));
    say(fresh);
    changed(entries.map((e) => (e.id === twin.id ? entryOf(twin.id, variant, title, options, twin.count + 1) : e)));
    return handle(twin.id);
  }
  const id = next++;
  restart(id, toastDuration(variant, options));
  say(fresh);
  changed([...entries, { ...fresh, id }]);
  return handle(id);
}

function handle(id: number): ToastHandle {
  return {
    id,
    update: (variant, title, options = {}) => {
      const was = entries.find((e) => e.id === id);
      if (!was) return;
      const e = entryOf(id, variant, title, options, was.count);
      say(e);
      // Now the same as one already shown: counted into it, not a second of it.
      const twin = twinOf(e, id);
      if (twin) {
        close(id, false);
        restart(twin.id, toastDuration(variant, options));
        return changed(entries.map((x) => (x.id === twin.id ? { ...x, count: x.count + e.count } : x)));
      }
      restart(id, toastDuration(variant, options));
      changed(entries.map((x) => (x.id === id ? e : x)));
    },
    dismiss: () => close(id, false),
  };
}

/** What a failure says: its message in the owner's words (errorWords), whatever was thrown. */
const failure = (what: unknown): string => errorWords(what instanceof Error ? what.message : String(what));

type Said<T> = string | ((value: T) => string);
const words = <T,>(said: Said<T>, value: T): string => (typeof said === "function" ? said(value) : said);

/**
 * Say something. `toast("Copied")` is neutral; each variant has its own:
 * `toast.success`, `toast.error` (takes what was thrown as well as words),
 * `toast.warning`, `toast.info`, `toast.progress` (stays until its handle
 * updates it), and `toast.promise`, a progress toast that becomes how the
 * promise went. The same words while shown count up rather than stack.
 */
export const toast = Object.assign((title: string, options?: ToastOptions): ToastHandle => show("neutral", title, options), {
  success: (title: string, options?: ToastOptions) => show("success", title, options),
  error: (what: unknown, options?: ToastOptions) => show("error", failure(what), options),
  warning: (title: string, options?: ToastOptions) => show("warning", title, options),
  info: (title: string, options?: ToastOptions) => show("info", title, options),
  progress: (title: string, options?: ToastOptions) => show("progress", title, options),
  /**
   * A progress toast while `work` runs, then its success, or its error: the
   * error's title with the failure's words under it, or the failure's words
   * alone. The promise, as it went.
   */
  promise: <T,>(work: Promise<T>, said: { pending: string; success: Said<T>; error?: Said<unknown> }): Promise<T> => {
    const h = show("progress", said.pending);
    work.then(
      (value) => h.update("success", words(said.success, value)),
      (err: unknown) => (said.error ? h.update("error", words(said.error, err), { description: failure(err) }) : h.update("error", failure(err))),
    );
    return work;
  },
  dismiss: (id: number) => close(id, false),
});

const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const snapshot = (): readonly ToastEntry[] => entries;

/** Hold every toast on screen while it is being read (the pointer or the focus in the stack), each its time left once let go. */
function hold(by: keyof typeof holds, on: boolean): void {
  if (holds[by] === on) return;
  const was = held();
  holds[by] = on;
  if (held() === was) return;
  if (on) for (const c of clocks.values()) stop(c);
  else run();
}

const MENTION = new RegExp(MENTION_SOURCE, "g");

/** References said as a reader would: a toast draws no chips, so "Approved @approval:2" printed the token. An approval is its number; anything else its name. */
export function toastWords(text: string): string {
  return text.replace(MENTION, (...g: (string | undefined)[]) => (g[1] === "approval" ? `#${mentionIdOf(g)}` : refLabel(mentionIdOf(g))));
}

const MARK: Record<ToastVariant, () => ReactElement> = {
  success: () => <SuccessIcon size={16} />,
  error: () => <ErrorIcon size={16} />,
  warning: () => <WarningIcon size={16} />,
  info: () => <InfoIcon size={16} />,
  neutral: () => <BellIcon size={16} />,
  progress: () => (
    <svg className="kos-toast-spin" width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <circle cx="12" cy="12" r="9" opacity="0.25" />
      <path d="M21 12a9 9 0 0 0-9-9" />
    </svg>
  ),
};

/** Where toasts lie across the top rather than in a corner: kit.css's own width. */
const PHONE = "(max-width: 40rem)";

/** Past this far sideways, or this fast, a swipe puts a toast away. */
const SWIPE_PX = 64;
const SWIPE_SPEED = 500;

/**
 * Where the focus was before it came into the toasts (F8, or a Tab), to be
 * given back once a toast's button has done its work or Escape put it away.
 */
let cameFrom: HTMLElement | null = null;

/** The focus back where it came from, when it is still there and the focus is still in the toasts. Whether it went. */
/** The focus hold let go once the focus is no longer in the stack: a focused toast that went took it to the body, with no blur to say so. */
function lost(): void {
  if (holds.focus && !document.activeElement?.closest(".kos-toasts")) {
    hold("focus", false);
    cameFrom = null;
  }
}

function giveBack(): boolean {
  const back = Boolean(cameFrom?.isConnected && document.activeElement?.closest(".kos-toasts"));
  if (back) cameFrom!.focus({ preventScroll: true });
  cameFrom = null;
  return back;
}

function Card({ e }: { e: ToastEntry }): ReactElement {
  const drag = useDragControls();
  // Gone from the page, it may have taken the focus with it.
  useEffect(() => lost, []);
  const Mark = MARK[e.variant];
  // Across a phone's top it slides the little way it stands under the head, as KOS for iPhone's does; in a corner it grows.
  const away = globalThis.matchMedia?.(PHONE).matches ? { y: -8 } : { scale: 0.96 };
  const settle = (work?: () => void): void => {
    work?.();
    close(e.id, !work);
    giveBack();
  };
  return (
    <m.div
      layout="position"
      className={`kos-toast kos-toast--${e.variant}`}
      data-toast={e.id}
      drag="x"
      dragListener={false}
      dragControls={drag}
      dragSnapToOrigin
      dragElastic={0.6}
      onPointerDown={(ev) => ev.pointerType === "touch" && drag.start(ev)}
      onDragEnd={(_, info: PanInfo) => {
        if (Math.abs(info.offset.x) > SWIPE_PX || Math.abs(info.velocity.x) > SWIPE_SPEED) close(e.id, true);
      }}
      onKeyDown={(ev) => {
        if (ev.key !== "Escape") return;
        ev.stopPropagation();
        settle();
      }}
      initial={{ opacity: 0, ...away }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, ...away, transition: { duration: 0.15 } }}
      transition={spring}
    >
      <span className="kos-toast-mark" aria-hidden="true">
        <Mark />
      </span>
      <div className="kos-toast-words">
        <p className="kos-toast-title">
          {e.title}
          {e.count > 1 && (
            <span className="kos-toast-count" aria-label={`${e.count} times`}>
              {e.count}
            </span>
          )}
        </p>
        {e.description && <p className="kos-toast-desc">{toastWords(e.description)}</p>}
      </div>
      {e.link && (
        <a className="kos-toast-act" href={e.link.href} {...(e.link.href.startsWith("#/") ? {} : { target: "_blank", rel: "noopener noreferrer" })} onClick={() => settle(() => undefined)}>
          {e.link.label}
        </a>
      )}
      {e.action && (
        <button type="button" className="kos-toast-act" onClick={() => settle(e.action!.run)}>
          {e.action.label}
        </button>
      )}
      <IconButton tone="bare" className="kos-toast-close" label="Dismiss" onClick={() => settle()}>
        <CloseIcon size={12} title="" />
      </IconButton>
    </m.div>
  );
}

/** The widest gap between a phone's head and a row of controls that belongs to it. */
const ROW_GAP_PX = 16;

/** The foot of what heads the page: each row marked `data-heads` in sight, by where it stands with the page at its top, so one from further down is no part of it as it scrolls by. */
function headsFoot(): number {
  const rows = [...document.querySelectorAll("[data-heads]")].flatMap((el) => {
    const { position, visibility } = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (visibility === "hidden" || !r.height || r.right <= 0 || r.left >= innerWidth) return [];
    const by = position === "sticky" || position === "fixed" ? 0 : scrollY;
    return [{ top: r.top + by, bottom: r.bottom + by, foot: r.bottom }];
  });
  let end = 0;
  let foot = 0;
  for (const r of rows.sort((a, b) => a.top - b.top)) {
    if (r.top > end + ROW_GAP_PX) break;
    end = Math.max(end, r.bottom);
    foot = Math.max(foot, r.foot);
  }
  return foot;
}

/**
 * The one place toasts are drawn, mounted once by each app: bottom right at
 * a desk, lifted clear of anything matching `avoid` (the composer); full
 * width on a phone, 8 under what heads the page: whatever stands at
 * its top, one row after the other, marked `data-heads` as the kit's own are
 * (kit.css). Newest nearest the corner,
 * and first in the tab order. F8 takes the focus to the newest and, pressed
 * again, back where it came from, or to the first of `home` that is there
 * when that is gone; Escape puts the focused one away. Heard through the one
 * announcer, an error at once.
 */
export function ToastHost({ avoid, home = "main" }: { avoid?: string; home?: string }): ReactElement {
  const list = useSyncExternalStore(subscribe, snapshot, snapshot);
  const shown = list.slice(0, TOAST_MOST);
  const region = useRef<HTMLElement>(null);
  const any = shown.length > 0;

  useEffect(() => {
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key !== TOAST_KEY || ev.repeat || ev.altKey || ev.ctrlKey || ev.metaKey) return;
      const box = region.current;
      const into = box?.querySelector<HTMLElement>(".kos-toast button, .kos-toast a");
      if (!box || !into) return;
      ev.preventDefault();
      if (box.contains(document.activeElement)) {
        if (giveBack()) return;
        const to = home.split(",").map((sel) => document.querySelector<HTMLElement>(sel.trim())).find(Boolean);
        if (to && !to.hasAttribute("tabindex") && !to.matches("input, textarea, select, button, a[href]")) to.tabIndex = -1;
        to?.focus({ preventScroll: true });
        return;
      }
      cameFrom = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      into.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      // Nothing held and nowhere to go back to once the host is gone: a host mounted again starts clean.
      hold("pointer", false);
      hold("focus", false);
      cameFrom = null;
    };
  }, [home]);

  // Under what heads the page: its head, whatever height that has, then each row of controls that follows it.
  useLayoutEffect(() => {
    const box = region.current;
    const phone = globalThis.matchMedia?.(PHONE);
    if (!any || !box || !phone) return;
    let frame = 0;
    let top = -1;
    const look = (): void => {
      if (phone.matches) {
        const foot = headsFoot();
        if (foot !== top) box.style.setProperty("--toast-top", `${(top = foot)}px`);
        frame = requestAnimationFrame(look);
      }
    };
    const change = (): void => {
      cancelAnimationFrame(frame);
      look();
    };
    look();
    phone.addEventListener("change", change);
    return () => {
      phone.removeEventListener("change", change);
      cancelAnimationFrame(frame);
    };
  }, [any]);

  // Clear of the composer: while toasts show, the stack sits above any `avoid` box under its corner.
  useEffect(() => {
    const box = region.current;
    if (!avoid || !any || !box) return;
    let frame = 0;
    let lift = -1;
    const look = (): void => {
      const own = box.getBoundingClientRect();
      let need = 0;
      for (const el of document.querySelectorAll(avoid)) {
        const r = el.getBoundingClientRect();
        if (r.width && r.height && r.left < own.right && r.right > own.left && r.top > innerHeight / 2) need = Math.max(need, innerHeight - r.top);
      }
      if (need !== lift) box.style.setProperty("--toast-lift", `${(lift = need)}px`);
      frame = requestAnimationFrame(look);
    };
    look();
    return () => cancelAnimationFrame(frame);
  }, [avoid, any]);

  // Nothing left to hold once the last toast goes under the pointer.
  useEffect(() => {
    if (!any) hold("pointer", false);
  }, [any]);

  const blur = (ev: FocusEvent): void => {
    const to = ev.relatedTarget;
    if (to instanceof Node && ev.currentTarget.contains(to)) return;
    hold("focus", false);
    cameFrom = null;
  };

  // On the body: a pane that is hidden (the thread, on a phone showing the list) hides what is fixed inside it too.
  return createPortal(
    <section
      ref={region}
      className="kos-toasts"
      aria-label={`Notifications (${TOAST_KEY})`}
      onPointerEnter={(ev) => ev.pointerType !== "touch" && hold("pointer", true)}
      onPointerLeave={(ev) => ev.pointerType !== "touch" && hold("pointer", false)}
      onFocus={(ev) => {
        hold("focus", true);
        const from = ev.relatedTarget;
        if (from instanceof HTMLElement && !from.closest(".kos-toasts")) cameFrom = from;
      }}
      onBlur={blur}
    >
      <AnimatePresence initial={false}>
        {[...shown].reverse().map((e) => (
          <Card key={e.id} e={e} />
        ))}
      </AnimatePresence>
    </section>,
    document.body,
  );
}

/** Every toast gone and every timer cleared: for tests, and an app that unmounts. */
export function clearToasts(): void {
  for (const c of clocks.values()) stop(c);
  clocks.clear();
  holds.pointer = holds.focus = false;
  changed([]);
}
