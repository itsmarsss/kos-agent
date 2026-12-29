import { boxChipWords, boxRow, EASE, liveMode, modeLabel, modeTip, type BoxControl, type BoxMic, type BoxWords, type ChatMode } from "@kos/shared";
import { m } from "motion/react";
import { flushSync } from "react-dom";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactElement, type ReactNode, type RefObject, type SyntheticEvent } from "react";

import { BOX_MENU, BoxMenu, BoxMenuBody, type BoxModel } from "./BoxMenu.js";
import { useSmoothHeight } from "./boxheight.js";
import { useBoxSettle } from "./boxsettle.js";
import { BoltIcon, ChipChevron, CloseIcon, HeardIcon, MicIcon, MicOffIcon, PlusIcon, RepeatIcon, SendIcon, StopIcon } from "./icons.js";
import { IconButton, ListeningBars } from "./kit.js";
import { Menu, useMenuSheets, type MenuItem } from "./Menu.js";
import { useBackCloses } from "./backcloses.js";
import { ease } from "./motion.js";
import { motionStill } from "./still.js";

/** The microphone a surface has. What a press on it does is the surface's; which control stands where is the box's. */
export interface BoxVoice {
  mic: BoxMic;
  /** It is open and hears: the bars show how loud. */
  on: boolean;
  /** The microphone's level now, where what listens can say. */
  level?: () => number | undefined;
  /** What is being heard now: the words of the box it will join, those heard so far, and what is said before there are any. In the field's place, or `beside`, over it, while the owner types. */
  hearing?: { before: string; words: string; waiting: string; beside?: boolean };
  /** Send has something to take of what is being heard. */
  sendable: boolean;
  /** It says over the field why nothing listens: Escape puts that away. */
  asks?: boolean;
  start: () => void;
  /** Sends what is being heard. */
  send: () => void;
  cancel: () => void;
  /** Ends it, hands-free too, and keeps what was heard so far in the box. */
  end: () => void;
  /** The owner types: what was heard so far goes into the box, for them to type on. */
  take: () => void;
  /** Hands-free, where the surface can offer it. */
  handsFree?: { on: () => void; mute: () => void; unmute: () => void };
  /** The microphone's button held, and let go: what was said meanwhile goes. */
  hold?: { began: () => void; ended: () => void };
  /** More words by voice, into the box after the ones in it: until a pause, or for as long as `held`. */
  more: (held: boolean) => void;
  /** Let go of a held one. */
  moreEnded: () => void;
}

export interface MessageBoxProps {
  /** The field itself, which is the surface's own, drawn with what it says while it is empty. */
  children: (hint: string) => ReactNode;
  /** What it may say then, the fullest first: the first with room for all of it is said, and past the last nothing is. */
  hints: readonly string[];
  /** What is said or attached over it in the box. */
  over?: ReactNode;
  /** A list the field's words opened, standing on the box. */
  list?: ReactNode;
  /** What the box holds: heard words keep their mark until it is empty. */
  words: Exclude<BoxWords, "hearing">;
  /** It holds something Send can take now. */
  sendable: boolean;
  /** KOS can be reached. While it cannot, the field still takes words, and only what needs KOS is dimmed. */
  usable?: boolean;
  /** One line until there is something to send: a phone's. */
  oneLine?: boolean;
  /** A turn, or a session, that can be stopped; `stopDown`, Stop was pressed and it has not ended; `stopOff`, a press now would reach nothing: only the dashboard's, KOS out of reach. Chrome's ends its own session there and then, and waits a minute for KOS's line. */
  working: boolean;
  stopDown?: boolean;
  stopOff?: boolean;
  onStop: () => void;
  onSend: () => void;
  mode: ChatMode;
  onMode: (mode: ChatMode) => void;
  model?: BoxModel | undefined;
  /** What the plus adds. */
  plus: MenuItem[];
  /** Something in the plus is worth a look: said in its name, a dot on it. */
  plusNote?: { words: string; tone: "muted" | "warn" } | undefined;
  /** The plus itself, for what one of its rows opens to hang from. */
  plusRef?: RefObject<HTMLButtonElement | null>;
  voice?: BoxVoice | undefined;
}

/** The heard mark, for the field to be described by while the box holds heard words. */
export const HEARD_MARK_ID = "composer-mark";

/** Keys that change the field without being a letter: an erasure, and a letter an input method or a phone's keyboard has yet to name. */
const TYPES = new Set(["Backspace", "Delete", "Process", "Unidentified", "Dead"]);

/** Under a finger the field is focused by the owner's tap alone: it would bring the keyboard up. */
const underFinger = (): boolean => typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;

/** How long the main button is down before it is held rather than pressed. */
const HOLD_MS = 350;
/** What the one line leaves the field at the least, in px, a finger's width: Auto's time gives way to it. */
const FIELD_LEAST = 44;
const MAC = typeof navigator !== "undefined" && /Mac|iP(hone|ad|od)/.test(navigator.platform);

/** The clock Auto's time is read by, each half minute while there is one. */
function useNow(ticking: boolean): number {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!ticking) return undefined;
    const timer = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, [ticking]);
  return Date.now();
}

/** Whether an event came from inside the element that hears it: React also brings those of a sheet opened from the box and drawn at the body. */
const inside = (e: SyntheticEvent): boolean => e.currentTarget.contains(e.target as Node);

/**
 * The one message box: the field over a row of controls, and which stand
 * there in every state is packages/shared's table (`boxRow`), the same on
 * every surface. At the left the plus and one chip, model and mode, which
 * opens the one menu; with the microphone open the cross and what it hears,
 * and Auto's bolt. At the right one main button, with Stop straight left of
 * it for as long as there is something to stop.
 */
export function MessageBox({ children, hints, over, list, words, sendable, usable = true, oneLine = false, working, stopDown = false, stopOff = false, onStop, onSend, mode, onMode, model, plus, plusNote, plusRef, voice }: MessageBoxProps): ReactElement {
  const now = useNow(typeof mode.until === "number");
  const live = liveMode(mode, now);
  const auto = live.mode === "auto";
  const forms = boxChipWords(live, now, model?.name ? { name: model.name, brief: model.brief ?? model.name } : undefined);
  /** The first of the chip's forms the row has room for; past the last, Auto's bolt alone. */
  const [fit, setFit] = useState(0);
  /** The first of the field's hints it has room for. */
  const [hintFit, setHintFit] = useState(0);
  /** The one line has no room for Auto's time (a small phone, large text): its bolt alone then. */
  const [tight, setTight] = useState(false);
  const mic = voice?.mic ?? "none";
  const closed = mic === "off" || mic === "none";
  /** What is heard while the owner types stands over the field; else it stands in its place. */
  const aside = voice?.hearing?.beside ? voice.hearing : undefined;
  const hearing = aside ? undefined : voice?.hearing;
  const holds: BoxWords = hearing ? "hearing" : words;
  const table = boxRow({ words: holds, working, mic, auto, width: oneLine && holds === "none" && closed ? (tight ? "tight" : "phone") : forms[fit]?.named === false ? "narrow" : "wide" });
  // What the surface cannot do at all is left out, and nothing else moves.
  const row = { ...table, right: table.right.filter((c) => c !== "repeat" || voice?.handsFree) };
  const counts = useBoxSettle(row);

  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const left = useRef<HTMLDivElement>(null);
  const chips = useRef<HTMLSpanElement>(null);
  const fullHints = useRef<HTMLSpanElement>(null);
  const ownPlus = useRef<HTMLButtonElement>(null);
  const plusButton = plusRef ?? ownPlus;
  const chip = useRef<HTMLButtonElement>(null);
  const main = useRef<HTMLButtonElement>(null);
  useSmoothHeight(outer, inner);
  const [menu, setMenu] = useState<"add" | "model" | "send" | null>(null);
  /** On a phone the plus's menu and the mode's are one sheet: the mode in the plus's place where it came from there, one Back from it. */
  const sheets = useMenuSheets();
  const [fromAdd, setFromAdd] = useState(false);
  const inSheet = sheets && menu === "model";
  const toAdd = inSheet && fromAdd;
  const plusHead = { name: inSheet ? BOX_MENU : "Add", ...(toAdd ? { onBack: () => setMenu("add") } : {}) };
  useBackCloses(toAdd, () => setMenu("add"), { hangs: true });

  /** Where the field stood, from the box's foot, and how round the box was, the last time it was drawn. */
  const stood = useRef<{ lines: 1 | 2; left: number; foot: number; radius: number }>(undefined);
  const turning = useRef<Animation[]>([]);
  /** From one line to two, or back, the field goes from where it was to where it is and the box's corners with it, as its height does (useSmoothHeight): nothing in it is out of sight on the way. */
  const settle = (): void => {
    const [box, held, own] = [outer.current, inner.current, field.current];
    if (!box || !held || !own) return;
    const was = stood.current;
    const turns = was !== undefined && was.lines !== row.lines;
    // Read as they are, not as they are drawn on the way there.
    if (turns) for (const going of turning.current.splice(0)) going.cancel();
    else if (turning.current.some((going) => going.playState === "running")) return;
    const now = { lines: row.lines, left: own.offsetLeft - held.offsetLeft, foot: held.offsetTop + held.offsetHeight - own.offsetTop, radius: Math.min(parseFloat(getComputedStyle(box).borderTopLeftRadius) || 0, (held.offsetHeight + box.offsetHeight - box.clientHeight) / 2) };
    stood.current = now;
    if (!was || !turns || motionStill() || typeof own.animate !== "function") return;
    const how = { duration: EASE.duration * 1000, easing: `cubic-bezier(${EASE.curve.join()})` };
    turning.current = [own.animate([{ transform: `translate(${was.left - now.left}px, ${now.foot - was.foot}px)` }, { transform: "none" }], how), box.animate([{ borderRadius: `${was.radius}px` }, { borderRadius: `${now.radius}px` }], how)];
  };

  // A name is shown whole or not at all, so the row is measured: again as it, its words or their size change.
  const measure = (): void => {
    const held = left.current;
    const words = chips.current;
    if (!held || !words) return;
    const from = held.getBoundingClientRect().left;
    const before = plusButton.current ? plusButton.current.getBoundingClientRect().right - from + (parseFloat(getComputedStyle(held).columnGap) || 0) : 0;
    const room = held.clientWidth - before;
    const widths = [...words.children].map((el) => (el as HTMLElement).offsetWidth);
    const first = widths.findIndex((w) => w <= room);
    setFit(first < 0 ? widths.length : first);
    const own = field.current?.querySelector("textarea");
    if (own && fullHints.current) {
      const look = getComputedStyle(own);
      fullHints.current.style.font = look.font;
      const wide = own.clientWidth - (parseFloat(look.paddingLeft) || 0) - (parseFloat(look.paddingRight) || 0);
      // Both are whole pixels, so a hair over is no overflow.
      const whole = [...fullHints.current.children].findIndex((el) => (el as HTMLElement).offsetWidth <= wide + 1);
      setHintFit(whole < 0 ? hints.length : whole);
    }
    if (!oneLine || !inner.current?.clientWidth) return;
    const line = getComputedStyle(inner.current);
    // The plus, the time and what stands at the right, what is between them, and the least of the field.
    const [circle, gap] = [main.current?.offsetWidth ?? 0, parseFloat(line.columnGap) || 0];
    setTight(inner.current.clientWidth - parseFloat(line.paddingLeft) - parseFloat(line.paddingRight) < (row.right.length + 1) * circle + (row.right.length + 2) * gap + (widths.at(-1) ?? 0) + FIELD_LEAST);
  };
  useLayoutEffect(() => {
    measure();
    settle();
  });
  useEffect(() => {
    if (typeof ResizeObserver !== "function") return undefined;
    const watch = new ResizeObserver(measure);
    for (const el of [left.current, chips.current, field.current]) if (el) watch.observe(el);
    return () => watch.disconnect();
  }, [row.lines]);

  /** The keyboard is the field's again, once a control of the box has done what it does. Under a finger only where it was: false then. */
  const home = (): boolean => {
    const own = field.current?.querySelector("textarea");
    if (!own || (underFinger() && document.activeElement !== own)) return false;
    own.focus({ preventScroll: true });
    return true;
  };
  // A control that goes with the focus on it, pressed or not, gives it to the field, or under a finger to the main button.
  const within = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const held = within.current;
    if (held && !held.isConnected && document.activeElement === document.body && !home()) main.current?.focus({ preventScroll: true });
  });

  // While the microphone is open the keyboard is the box's, wherever in it or on the page the focus stands: Stop is
  // Stop, Escape ends it with what was heard kept, Return sends what is heard, and a letter brings the field back with the words so far in it, the letter after them.
  const covered = hearing !== undefined;
  const typed = (at: Element | null): void => {
    flushSync(() => voice?.take());
    const own = field.current?.querySelector("textarea");
    if (!own) return;
    if (at !== own) own.focus({ preventScroll: true });
    own.setSelectionRange(own.value.length, own.value.length);
  };
  const heardKey = (e: globalThis.KeyboardEvent): void => {
    const at = document.activeElement;
    const own = outer.current?.contains(at) === true;
    if (e.isComposing || !(own || ((at === document.body || at?.hasAttribute("data-focus-home")) && (!closed || voice?.asks)))) return;
    const button = at?.tagName === "BUTTON";
    const mod = e.metaKey || e.ctrlKey;
    const done = (): void => (e.preventDefault(), e.stopPropagation());
    if (mod && e.key === "Enter") {
      done();
      if (working && !stopDown && !stopOff && !e.repeat) onStop();
    } else if (e.key === "Escape" && (!closed || voice?.asks) && !mod && !outer.current?.parentElement?.querySelector("[role='listbox']")) {
      done();
      if (!e.repeat) voice?.end();
    } else if (!covered || mod || e.altKey) return;
    else if (e.key === "Enter" && !e.shiftKey && !button) {
      done();
      if (voice?.sendable && !e.repeat) voice.send();
    } else if (TYPES.has(e.key) || ([...e.key].length === 1 && !(button && e.key === " "))) {
      // The letter goes on to the field by itself; the page has no use of its own for it.
      if (!field.current?.contains(at)) e.stopPropagation();
      typed(at);
    }
  };
  const latestKey = useRef(heardKey);
  latestKey.current = heardKey;
  useEffect(() => {
    const down = (e: globalThis.KeyboardEvent): void => latestKey.current(e);
    document.addEventListener("keydown", down, true);
    return () => document.removeEventListener("keydown", down, true);
  }, []);

  const canAdd = voice !== undefined && mic === "off" && words !== "none" && usable;
  const more: MenuItem = { label: "Dictate more", keys: MAC ? "⌘D" : "Ctrl+D", act: () => voice?.more(false) };
  const keys = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (!voice || mic !== "off" || !usable || e.key.toLowerCase() !== "d" || e.shiftKey || e.altKey || !(MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return;
    e.preventDefault();
    if (e.repeat) return;
    if (canAdd) voice.more(false);
    else voice.start();
  };

  const control = row.right.at(-1)!;
  // Said to be off rather than switched off: the button is one element in every state, and a hold that began on it must still hear its lift.
  const off = (!usable && (control === "send" || control === "mic")) || (control === "send" && (mic === "dictating" || hearing ? !voice?.sendable : !sendable));
  const act = (what: BoxControl): void => {
    if (off) return;
    if (what === "mic") voice?.start();
    else if (what === "mute") voice?.handsFree?.mute();
    else if (what === "unmute") voice?.handsFree?.unmute();
    else if (mic === "dictating" || hearing) voice?.send();
    else onSend();
  };
  /** The pointer's press under way on the main button, for the control it went down on: another may stand there by the time it lifts. */
  const press = useRef<{ on: BoxControl; void: boolean; held: "talk" | "more" | null; timer: ReturnType<typeof setTimeout> | undefined } | null>(null);
  const down = (e: PointerEvent<HTMLButtonElement>): void => {
    if (e.button !== 0 || off) return;
    const mine = { on: control as BoxControl, void: !counts(control), held: null as "talk" | "more" | null, timer: undefined as ReturnType<typeof setTimeout> | undefined };
    press.current = mine;
    if (mine.void) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    // The microphone opens as it is pressed, so nothing said is missed.
    if (control === "mic") voice?.start();
    const talk = (control === "mic" || control === "mute") && voice?.hold;
    if (!talk && !(control === "send" && canAdd)) return;
    mine.timer = setTimeout(() => {
      mine.held = talk ? "talk" : "more";
      if (talk) voice?.hold?.began();
      else voice?.more(true);
    }, HOLD_MS);
  };
  const lift = (e: PointerEvent<HTMLButtonElement>): void => {
    const mine = press.current;
    if (!mine) return;
    clearTimeout(mine.timer);
    // The pointer is captured, so its click comes wherever it lifts: moved off the button, the press is let go of.
    const at = e.currentTarget.getBoundingClientRect();
    if (e.clientX < at.left || e.clientX > at.right || e.clientY < at.top || e.clientY > at.bottom) mine.void = true;
    if (mine.held === "talk") voice?.hold?.ended();
    else if (mine.held === "more") voice?.moreEnded();
    // Its click comes after it, and nothing else of it does.
    if (mine.held || mine.on === "mic") mine.void = true;
  };
  const clicked = (e: MouseEvent): void => {
    const mine = press.current;
    press.current = null;
    if (e.detail === 0) return act(control);
    // A click with no press of a pointer before it is assistive tech's.
    if (mine ? !mine.void && mine.on === control : counts(control)) act(control);
  };
  useEffect(() => () => clearTimeout(press.current?.timer), []);
  /** A press on any other control, once it has stood there long enough for the press to be meant for it. */
  const pressed = (what: BoxControl, then: () => void) => (e: MouseEvent): void => {
    if (e.detail === 0 || counts(what)) then();
  };

  const shut = (one: "add" | "model" | "send"): void => {
    setMenu((was) => (was === one ? null : was));
    home();
  };
  const toggleModel = (): void => {
    setFromAdd(false);
    setMenu((was) => (was === "model" ? null : "model"));
  };
  const MAIN = { mic: "Talk to KOS", mute: "Mute", unmute: "Unmute", send: mic === "dictating" || hearing ? "Send what was heard" : "Send", repeat: "", stop: "" }[control];
  const said = [model?.name, modeLabel(live, now)].filter(Boolean).join(", ");
  const opens = { "aria-haspopup": "menu", "aria-expanded": menu === "model", disabled: !usable, title: modeTip(live, now) } as const;
  const last = forms.at(-1)!.words;
  // On the phone's line what the field says of KOS being out of reach has the room the time had.
  const chipWords = row.left.includes("time") ? (usable ? last : undefined) : (row.left.includes("mode") ? forms.slice(fit).find((f) => !f.named) : forms[fit])?.words;
  const items: MenuItem[] = [
    ...plus,
    ...(row.lines === 1 && !auto ? [{ label: "Mode and model", hint: said, act: () => (setFromAdd(true), setMenu("model")) }] : []),
    ...(canAdd ? [{ ...more, divided: true }] : []),
  ];

  const options = (
    <div className="composer-left" ref={left} role="group" aria-label="Message options">
      {/* Every form of the chip, unseen, for the row to measure. */}
      <span className="composer-probe" ref={chips} aria-hidden="true">
        {forms.map((form) => (
          <span key={form.words} className="composer-chip">
            {auto && <BoltIcon size={12} />}
            {form.words}
            <ChipChevron />
          </span>
        ))}
      </span>
      {row.left.includes("plus") && (
        <IconButton ref={plusButton} className="composer-plus" label={plusNote ? `Add. ${plusNote.words}` : "Add"} aria-haspopup="menu" aria-expanded={menu === "add"} data-note={plusNote?.tone} onClick={pressed("plus", () => setMenu((was) => (was === "add" ? null : "add")))}>
          <PlusIcon size={17} title="" />
        </IconButton>
      )}
      {row.left.includes("cross") && (
        <IconButton className="composer-cross" label="Stop listening" onClick={pressed("cross", () => voice?.cancel())}>
          <CloseIcon size={15} title="" />
        </IconButton>
      )}
      {row.left.some((c) => c === "chip" || c === "mode" || c === "time") && (
        <button type="button" ref={chip} className="composer-chip" data-mode={live.mode} data-running={(working && auto) || undefined} aria-label={`Mode and model: ${said}`} {...opens} onClick={pressed(row.left[1]!, toggleModel)}>
          {auto && <BoltIcon size={12} />}
          {chipWords && <span>{chipWords}</span>}
          <ChipChevron />
        </button>
      )}
      {row.left.includes("bolt") && (
        <button type="button" ref={chip} className="composer-chip composer-bolt" data-mode="auto" data-running={working || undefined} aria-label={`Mode and model: ${said}`} {...opens} onClick={pressed("bolt", toggleModel)}>
          <BoltIcon size={12} />
        </button>
      )}
      {row.left.includes("bars") && <ListeningBars on={voice?.on === true} {...(voice?.level ? { level: voice.level } : {})} />}
      {row.left.includes("muted") && (
        <span className="composer-muted" role="status">
          Muted
        </span>
      )}
    </div>
  );

  return (
    <div className="composer-box">
      {list}
      <div
        className="composer-shell"
        ref={outer}
        // A press on a control takes no focus from the field, and once it has done what it does the field has it: never a button that has come to mean something else.
        // Nor does one beside them, where a control was a moment ago.
        onMouseDown={(e) => {
          const at = e.target as Element;
          if (!inside(e)) return;
          if (at.closest("button") || !at.closest(".composer-field, .composer-over")) e.preventDefault();
        }}
        onClick={(e) => inside(e) && (e.target as Element).closest("button") && home()}
      >
        <div
          className="composer-in"
          ref={inner}
          data-lines={row.lines}
          onFocusCapture={(e) => inside(e) && (within.current = e.target)}
          onBlurCapture={(e) => inside(e) && e.relatedTarget && (within.current = null)}
          onPasteCapture={() => covered && typed(document.activeElement)}
        >
          {(over || aside) && (
            <div className="composer-over">
              {over}
              {aside && (
                <p className="composer-aside" role="status">
                  {aside.words || aside.waiting}
                </p>
              )}
            </div>
          )}
          {/* On one line it stands before the field, and is read so. */}
          {row.lines === 1 && options}
          <div className="composer-field" ref={field} data-mark={(row.mark && !hearing) || undefined} onKeyDown={keys}>
            {/* Covered, it is there still, unseen: it keeps the focus, so what is typed is never lost. */}
            <div data-covered={covered || undefined}>{children(hints[hintFit] ?? "")}</div>
            <span className="composer-probe" ref={fullHints} aria-hidden="true">
              {hints.map((hint) => (
                <span key={hint}>{hint}</span>
              ))}
            </span>
            {hearing && (
              <p className="composer-heard" role="status">
                {hearing.before && <span>{hearing.before} </span>}
                {hearing.words ? <span>{hearing.words}</span> : <span className="composer-waiting">{hearing.waiting}</span>}
              </p>
            )}
            {row.mark && !hearing && (
              <button type="button" className="composer-mark" id={HEARD_MARK_ID} aria-label="Heard, not typed" title={canAdd ? "Heard, not typed. Dictate more" : "Heard, not typed"} aria-disabled={!canAdd} onClick={() => canAdd && voice.more(false)}>
                <HeardIcon size={16} />
              </button>
            )}
          </div>
          {row.lines === 2 && options}
          <div className="composer-right" role="group" aria-label="Send">
            {row.right.includes("repeat") && (
              <m.span key="repeat" layout="position" transition={ease}>
                <IconButton label="Hands-free" title="Hands-free: keep listening until you turn it off" onClick={pressed("repeat", () => voice?.handsFree?.on())}>
                  <RepeatIcon size={16} />
                </IconButton>
              </m.span>
            )}
            {row.right.indexOf("send") < row.right.length - 1 && row.right.includes("send") && (
              <button key="kept" type="button" className="send" aria-label="Send" title="Send (Enter)" aria-disabled={!usable || !sendable || undefined} onClick={pressed("send", () => usable && sendable && onSend())}>
                <SendIcon size={17} />
              </button>
            )}
            {row.right.includes("stop") && (
              <button key="stop" type="button" className="send send--stop" aria-label={stopDown ? "Stopping" : "Stop"} aria-disabled={stopDown || stopOff} title={`Stop (${MAC ? "Cmd" : "Ctrl"}+Enter)`} onClick={pressed("stop", () => !stopDown && !stopOff && onStop())}>
                <StopIcon size={15} />
              </button>
            )}
            <button
              key="main"
              ref={main}
              type="button"
              className="send"
              data-main={control}
              aria-label={MAIN}
              title={control === "send" ? `${MAIN} (Enter)` : MAIN}
              aria-disabled={off || undefined}
              // Held down, Return presses once: what comes next in its place is not pressed too.
              onKeyDown={(e) => e.repeat && e.key === "Enter" && e.preventDefault()}
              onPointerDown={down}
              onPointerUp={lift}
              onPointerCancel={lift}
              onClick={clicked}
              onContextMenu={(e) => {
                if (control !== "send") return;
                e.preventDefault();
                if (canAdd && !press.current?.held) setMenu("send");
              }}
            >
              <span key={control}>{control === "send" ? <SendIcon size={17} /> : control === "unmute" ? <MicOffIcon size={17} /> : <MicIcon size={17} filled={control === "mute"} />}</span>
            </button>
          </div>
        </div>
      </div>
      <Menu open={menu === "add" || inSheet} onClose={() => shut(inSheet ? "model" : "add")} label={plusHead.name} about={plusHead} anchor={inSheet && !toAdd ? chip : plusButton} clear={outer} side="above" align="start" items={inSheet ? [] : items}>
        {inSheet && <BoxMenuBody onClose={() => shut("model")} mode={live} onMode={onMode} model={model} />}
      </Menu>
      <BoxMenu open={menu === "model" && !sheets} onClose={() => shut("model")} box={outer} anchor={row.left.includes("plus") && row.lines === 1 && !auto ? plusButton : chip} mode={live} onMode={onMode} model={model} />
      <Menu open={menu === "send"} onClose={() => shut("send")} label="Send" anchor={main} clear={outer} side="above" align="end" card items={[more]} />
    </div>
  );
}
