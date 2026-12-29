import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement } from "react";
import { AnimatePresence, m } from "motion/react";

import { ChevronLeft, ChevronRight, CloseIcon, ease, EmptyState, float, FullscreenIcon, IconButton, MaximizeIcon, PlusIcon, RestoreIcon, RetryIcon, StatusDot, Leaves } from "@kos/kit";

import { tabName, toAddress } from "./address.js";
import { api } from "./api.js";
import { keyMessages, mouseMessage, toViewport, wheelMessage, type BrowserInputMessage } from "./browserinput.js";
import { EDGE, EDGES, clampBox, cornerBox, readBox, resizedBox, saveBox, type Box, type Edge, type MinSize } from "./floatbox.js";
import { socket, type FrameMessage } from "./socket.js";

/**
 * KOS's browser, in a window over the page.
 *
 * One Chrome, a tab per agent, and tabs of your own. The strip under the
 * bar lists the tabs and whose each is; the one you pick is streamed as it
 * changes, so you see what that agent sees as it sees it: for the fun of
 * it, to catch it doing something it should not, and to know what a reply
 * was looking at. The address bar under the strip is yours: an address or
 * a search, back, forward, reload, a new tab, a closed one. Take over, and
 * the tab is yours: your mouse and keys go to the page, and the agent's
 * hands wait until you let go. The window floats and remembers its place
 * like the quick-question one.
 */

export interface BrowserFrame {
  seq: number;
  image: Blob;
  width: number;
  height: number;
  at: number;
}

export interface BrowserTab {
  id: string;
  title: string;
  url: string;
  owner?: string;
  /** Taken by the owner: an agent's hands wait. */
  held?: true;
  /** An agent is waiting for the owner to let go. */
  waiting?: true;
}

export interface BrowserStatus {
  chrome: "stopped" | "starting" | "running";
  attached: boolean;
  tabs: BrowserTab[];
  /** Where words typed in the address bar go, with %s for them. */
  search: string;
  /** Why the browser is not running, when it could not be started. */
  problem?: string;
}

type LiveEvent = { type: "status"; status: BrowserStatus } | { type: "tabs"; tabs: BrowserTab[] } | { type: "gone"; tab: string } | { type: "error"; error: string };

export interface BrowserLiveState {
  status: BrowserStatus | null;
  tabs: BrowserTab[];
  /** The newest frame of the watched tab. */
  frame: BrowserFrame | null;
  /** The watched tab closed. */
  gone: boolean;
  /** The stream itself is down (not the browser): nothing can be shown. */
  lost: boolean;
}

const IDLE: BrowserLiveState = { status: null, tabs: [], frame: null, gone: false, lost: false };

/** The live feed, open while `on`; frames for `tab` when one is named. */
export function useBrowserLive(on: boolean, tab: string | null): BrowserLiveState {
  const [state, setState] = useState<BrowserLiveState>(IDLE);
  // Nothing streams to a dashboard nobody is looking at: the feed closes
  // while this tab is hidden and opens again when it is back.
  const [shown, setShown] = useState(() => typeof document === "undefined" || document.visibilityState !== "hidden");
  useEffect(() => {
    const onChange = (): void => setShown(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  useEffect(() => {
    if (!on) {
      setState(IDLE);
      return;
    }
    if (!shown) return;
    setState((cur) => ({ ...cur, frame: null, gone: false }));
    const unwatch = socket.watch("browser", tab ? { tab } : {}, (message) => {
      if (message.type === "frame") {
        const f = message as FrameMessage;
        if (f.tab === tab) setState((cur) => ({ ...cur, frame: { seq: f.seq, image: f.image, width: f.width, height: f.height, at: f.at }, lost: false }));
        return;
      }
      const event = message as unknown as LiveEvent;
      setState((cur) => {
        if (event.type === "status") return { ...cur, status: event.status, tabs: event.status.tabs, lost: false };
        if (event.type === "tabs") return { ...cur, tabs: event.tabs };
        if (event.type === "gone") return event.tab === tab ? { ...cur, gone: true } : cur;
        return cur;
      });
    });
    const unstate = socket.onState((up) => setState((cur) => ({ ...cur, lost: !up && cur.status !== null })));
    return () => {
      unwatch();
      unstate();
    };
  }, [on, tab, shown]);
  return state;
}

const BOX_KEY = "kos.browser.box";
const MIN: MinSize = { width: 360, height: 300 };
const DEFAULT_SEARCH = "https://duckduckgo.com/?q=%s";

function sendInput(tab: string, message: BrowserInputMessage): void {
  socket.send({ op: "input", tab, ...message });
}

/** Moves of the mouse, sent at most once a frame: the newest one is all the page needs. */
function moveSender(): { send: (tab: string, message: BrowserInputMessage) => void; drop: () => void } {
  let pending: { tab: string; message: BrowserInputMessage } | null = null;
  let frame = 0;
  return {
    send: (tab, message) => {
      const first = pending === null;
      pending = { tab, message };
      if (!first) return;
      frame = requestAnimationFrame(() => {
        if (pending) sendInput(pending.tab, pending.message);
        pending = null;
      });
    },
    drop: () => {
      cancelAnimationFrame(frame);
      pending = null;
    },
  };
}

/** A tab's name in the strip: whose it is, then what it shows. */
function tabLabel(t: BrowserTab, titleFor: (conversationId: string) => string | undefined): { who: string; what: string } {
  return { who: t.owner ? (titleFor(t.owner) ?? t.owner) : "", what: tabName(t) === "blank tab" ? "New tab" : tabName(t) };
}

export interface Handoff {
  id: number;
  conversationId: string | null;
  reason: string;
}

export interface BrowserWindowProps {
  open: boolean;
  /** Opened by the owner: the keys go to it. Opened on its own (KOS began to browse), they stay in the box being typed in. */
  grab?: boolean;
  onClose: () => void;
  /** Agents waiting for the owner's hands on their tab. */
  handoffs?: Handoff[];
  onDecide?: (id: number, approved: boolean) => void;
  /** What KOS is doing with it right now, if anything, for the title line. */
  doing?: string;
  /** The conversation working right now: its tab is the one to show first. */
  prefer?: string;
  /** A tab asked for from outside, as a chip in a chat is: shown, and pinned. */
  pick?: { tab: string; n: number };
  /** A conversation's title, for the strip. */
  titleFor?: (conversationId: string) => string | undefined;
}

export function BrowserWindow({ open, grab = false, onClose, doing, prefer, pick, titleFor = () => undefined, handoffs = [], onDecide }: BrowserWindowProps): ReactElement | null {
  /** A tab picked by hand; with follow on, the working agent's tab wins. */
  const [chosen, setChosen] = useState<string | null>(null);
  const [follow, setFollow] = useState(true);
  /** The tab shown: the chosen one while it exists, else the working agent's, else the first that is someone's. */
  const [tab, setTab] = useState<string | null>(null);
  const live = useBrowserLive(open, tab);
  const [box, setBox] = useState<Box>(() => readBox(BOX_KEY, MIN, () => cornerBox(720, 560)));
  const boxRef = useRef(box);
  boxRef.current = box;
  const [driving, setDriving] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  /** What is in the address bar while it is being edited; null shows the tab's own address. */
  const [typed, setTyped] = useState<string | null>(null);
  const shell = useRef<HTMLDivElement>(null);
  // Opened, the keys go to it (Escape then shuts it); shut, they go back to where they were (Leaves).
  useEffect(() => {
    if (!open || !grab) return;
    const enter = requestAnimationFrame(() => {
      if (!shell.current?.contains(document.activeElement)) shell.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(enter);
  }, [open]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const address = useRef<HTMLInputElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const resize = useRef<{ edge: Edge; x: number; y: number; box: Box } | null>(null);
  const frameSize = useRef({ width: 0, height: 0 });
  const moves = useRef(moveSender()).current;

  /** Show one tab, and keep showing it until another is picked. */
  const pin = useCallback((id: string): void => {
    setChosen(id);
    setFollow(false);
    setTab(id);
  }, []);

  // Which tab to show, settled whenever the tabs or the working agent change.
  useEffect(() => {
    const tabs = live.tabs;
    const has = (id: string | null): boolean => !!id && tabs.some((t) => t.id === id);
    const preferred = prefer ? (tabs.find((t) => t.owner === prefer)?.id ?? null) : null;
    const next = follow && preferred ? preferred : has(chosen) ? chosen : (preferred ?? tabs.find((t) => t.owner)?.id ?? tabs[0]?.id ?? null);
    if (next !== tab) setTab(next);
  }, [live.tabs, prefer, chosen, tab, follow]);

  // A tab asked for from outside: shown, pinned.
  useEffect(() => {
    if (pick) pin(pick.tab);
  }, [pick, pin]);

  // The address bar shows the tab it is on; an edit is dropped on a change of tab.
  useEffect(() => setTyped(null), [tab]);

  // Taking over holds the tab: an agent's hands wait until you let go, close the window, or leave.
  // Taken again after a dropped connection, which let go of it.
  useEffect(() => {
    if (!open || !driving || !tab) return;
    const unstate = socket.onState((up) => {
      if (up) socket.send({ op: "take", tab });
    });
    return () => {
      unstate();
      // A move waiting for its frame would reach the tab after it was let go.
      moves.drop();
      socket.send({ op: "release", tab });
    };
  }, [open, driving, tab]);

  useEffect(() => {
    const onResize = (): void => setBox((b) => clampBox(b, MIN));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const onChange = (): void => setFullscreen(document.fullscreenElement === shell.current && shell.current !== null);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const toggleFullscreen = (): void => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void shell.current?.requestFullscreen().catch(() => {});
  };
  const [, bump] = useState(0);
  useEffect(() => {
    if (!maximized) return;
    const onResize = (): void => bump((n) => n + 1);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [maximized]);

  // Each frame is drawn to fit, centred, at the screen's own pixel density.
  useEffect(() => {
    const el = canvas.current;
    const frame = live.frame;
    if (!el || !frame) return;
    let cancelled = false;
    void createImageBitmap(frame.image).then((img) => {
      if (cancelled) {
        img.close();
        return;
      }
      frameSize.current = { width: frame.width || img.width, height: frame.height || img.height };
      const dpr = window.devicePixelRatio || 1;
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
        el.width = Math.round(w * dpr);
        el.height = Math.round(h * dpr);
      }
      const ctx = el.getContext("2d");
      if (!ctx) {
        img.close();
        return;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      const scale = Math.min(w / img.width, h / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
      img.close();
    }, () => undefined);
    return () => {
      cancelled = true;
    };
  }, [live.frame, box.width, box.height, maximized, fullscreen]);

  // A new tab starts blank until its first frame.
  useEffect(() => {
    const el = canvas.current;
    if (!el || live.frame) return;
    el.getContext("2d")?.clearRect(0, 0, el.width, el.height);
  }, [tab, live.frame]);

  const place = useCallback((e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const el = canvas.current;
    if (!el) return { x: 0, y: 0 };
    const r = el.getBoundingClientRect();
    return toViewport({ x: e.clientX - r.left, y: e.clientY - r.top }, { width: r.width, height: r.height }, frameSize.current);
  }, []);

  const onDragStart = (e: ReactPointerEvent<HTMLElement>): void => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, left: boxRef.current.left, top: boxRef.current.top };
  };
  const onDragMove = (e: ReactPointerEvent<HTMLElement>): void => {
    const d = drag.current;
    if (!d) return;
    setBox((b) => clampBox({ ...b, left: d.left + (e.clientX - d.x), top: d.top + (e.clientY - d.y) }, MIN));
  };
  const onDragEnd = (e: ReactPointerEvent<HTMLElement>): void => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
    const final = clampBox({ ...boxRef.current, left: d.left + (e.clientX - d.x), top: d.top + (e.clientY - d.y) }, MIN);
    setBox(final);
    saveBox(BOX_KEY, final);
  };
  const onResizeStart = (edge: Edge) => (e: ReactPointerEvent<HTMLElement>): void => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    resize.current = { edge, x: e.clientX, y: e.clientY, box: boxRef.current };
  };
  const onResizeMove = (e: ReactPointerEvent<HTMLElement>): void => {
    const r = resize.current;
    if (!r) return;
    setBox(resizedBox(r.box, r.edge, e.clientX - r.x, e.clientY - r.y, MIN));
  };
  const onResizeEnd = (e: ReactPointerEvent<HTMLElement>): void => {
    const r = resize.current;
    if (!r) return;
    resize.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
    const final = resizedBox(r.box, r.edge, e.clientX - r.x, e.clientY - r.y, MIN);
    setBox(final);
    saveBox(BOX_KEY, final);
  };

  /** A tab of your own, shown and ready to be typed into. */
  const newTab = (url?: string): void => {
    void api
      .browserNewTab(url)
      .then((r) => {
        pin(r.tab);
        if (!url) requestAnimationFrame(() => address.current?.focus());
      })
      .catch(() => undefined);
  };
  /** Enter in the address bar: the tab goes there, or a new tab does when there is none. */
  const go = (): void => {
    const target = toAddress(typed ?? "", live.status?.search ?? DEFAULT_SEARCH);
    setTyped(null);
    if (!target) return;
    if (tab) void api.browserNavigate(tab, { url: target }).catch(() => undefined);
    else newTab(target);
    address.current?.blur();
  };
  const step = (action: "back" | "forward" | "reload"): void => {
    if (tab) void api.browserNavigate(tab, { action }).catch(() => undefined);
  };
  const closeTab = (id: string): void => {
    void api.browserCloseTab(id).catch(() => undefined);
  };

  const status = live.status;
  const current = live.tabs.find((t) => t.id === tab) ?? null;
  const ready = !!status && !live.lost;
  const state = live.lost || !status ? "off" : live.frame && !live.gone ? "working" : status.attached ? "on" : "off";
  const label = live.lost
    ? "stream lost"
    : !status
      ? "connecting"
      : status.chrome !== "running"
        ? (status.problem ?? "browser not started")
        : live.gone
          ? "that tab closed"
          : live.frame
            ? "live"
            : current
              ? "waiting for the first frame"
              : "no tab open";
  const url = current?.url && current.url !== "about:blank" ? current.url : "";
  const owner = current?.owner ? (titleFor(current.owner) ?? current.owner) : "";
  const placed: Box = maximized ? { left: EDGE, top: EDGE, width: window.innerWidth - EDGE * 2, height: window.innerHeight - EDGE * 2 } : box;
  // The ask that belongs to the tab on screen, else the first one waiting.
  const handoff = handoffs.find((h) => current?.owner && h.conversationId === current.owner) ?? handoffs[0];

  return (
    <AnimatePresence>
      {open && (
        <Leaves>
          <m.div
            ref={shell}
            variants={float}
            initial="hidden"
            animate="show"
            exit="hidden"
            transition={ease}
            className={`browserwin${driving ? " is-driving" : ""}${maximized ? " is-max" : ""}${fullscreen ? " is-fullscreen" : ""}`}
            role="dialog"
            aria-label="KOS's browser"
            tabIndex={-1}
            onKeyDown={(e) => {
              // Escape shuts it, unless the keys are driving the page in it or a field inside has had it.
              if (e.key === "Escape" && !driving && !e.defaultPrevented) {
                e.preventDefault();
                onClose();
              }
            }}
            style={fullscreen ? undefined : { left: placed.left, top: placed.top, width: placed.width, height: placed.height }}
          >
            <div
              className="browserwin-head"
              onPointerDown={maximized || fullscreen ? undefined : onDragStart}
              onPointerMove={onDragMove}
              onPointerUp={onDragEnd}
              onPointerCancel={onDragEnd}
              onDoubleClick={(e) => {
                if (!(e.target as HTMLElement).closest("button")) setMaximized((v) => !v);
              }}
            >
              <StatusDot state={state} label={label} />
              <span className="browserwin-title">
                <span className="browserwin-name" title={url}>
                  {current ? tabName(current) : "KOS's browser"}
                </span>
                {driving ? (
                  <span className="browserwin-doing browserwin-doing--you">
                    {current?.waiting ? `${owner || "KOS"} is waiting for you to hand it back` : `you are using it${owner ? `, ${owner} waits` : ""}`}
                  </span>
                ) : current?.held ? (
                  <span className="browserwin-doing browserwin-doing--you">you are using it in another window</span>
                ) : doing ? (
                  <span className="browserwin-doing">{doing}</span>
                ) : owner ? (
                  <span className="browserwin-doing" title="The chat this tab is working for">for {owner}</span>
                ) : current ? (
                  <span className="browserwin-doing" title="A tab you opened in KOS's own Chrome">opened by you</span>
                ) : null}
              </span>
              <span className="browserwin-acts">
                <button
                  type="button"
                  className={`btn btn--sm${driving ? " btn--primary" : ""}`}
                  aria-pressed={driving}
                  disabled={!current}
                  onClick={() => setDriving((v) => !v)}
                  title={driving ? "Give the tab back to KOS, and it carries on" : "Click and type in this tab yourself; KOS waits until you hand it back"}
                >
                  {driving ? "Hand back" : "Take over"}
                </button>
                <IconButton  label={maximized ? "Restore size" : "Maximize"} aria-pressed={maximized} title={maximized ? "Back to the window's own size" : "Fill the page (double-click the bar does too)"} onClick={() => setMaximized((v) => !v)}>
                  {maximized ? <RestoreIcon /> : <MaximizeIcon />}
                </IconButton>
                <IconButton  label={fullscreen ? "Leave full screen" : "Full screen"} aria-pressed={fullscreen} title={fullscreen ? "Leave full screen (Esc)" : "The whole screen"} onClick={toggleFullscreen}>
                  <FullscreenIcon size={14} />
                </IconButton>
                <IconButton  label="Close" onClick={onClose}>
                  <CloseIcon size={14} title="" />
                </IconButton>
              </span>
            </div>
            <div className="browserwin-tabs" role="tablist" aria-label="Browser tabs">
              {live.tabs.length > 0 && (
                <button
                  type="button"
                  className={`browserwin-follow${follow ? " is-on" : ""}`}
                  aria-pressed={follow}
                  title={follow ? "Showing whichever tab KOS is working in. Press to stay on the tab you choose" : "Staying on the tab you chose. Press to follow KOS from tab to tab as it works"}
                  onClick={() => setFollow((v) => !v)}
                >
                  {follow ? "Following KOS" : "Staying here"}
                </button>
              )}
              {live.tabs.map((t) => {
                const { who, what } = tabLabel(t, titleFor);
                const active = t.id === tab;
                return (
                  <span key={t.id} className={`browserwin-tab${active ? " is-active" : ""}${t.owner ? "" : " browserwin-tab--yours"}`} title={t.url}>
                    <button type="button" role="tab" aria-selected={active} className="browserwin-tab-pick" onClick={() => pin(t.id)}>
                      {who && <span className="browserwin-tab-who">{who}</span>}
                      <span className="browserwin-tab-what">{what}</span>
                    </button>
                    <IconButton tone="bare" className="browserwin-tab-x" label={`Close ${what}`} title="Close this tab" onClick={() => closeTab(t.id)}>
                      <CloseIcon size={10} title="" />
                    </IconButton>
                  </span>
                );
              })}
              <IconButton className="browserwin-new" label="New tab" title="Open a tab of your own in KOS's Chrome" disabled={!ready} onClick={() => newTab()}>
                <PlusIcon size={14} title="" />
              </IconButton>
            </div>
            <div className="browserwin-nav">
              <IconButton  label="Back" title="Back" disabled={!current} onClick={() => step("back")}>
                <ChevronLeft size={14} title="" />
              </IconButton>
              <IconButton  label="Forward" title="Forward" disabled={!current} onClick={() => step("forward")}>
                <ChevronRight size={14} title="" />
              </IconButton>
              <IconButton  label="Reload" title="Reload" disabled={!current} onClick={() => step("reload")}>
                <RetryIcon size={14} title="" />
              </IconButton>
              <input
                ref={address}
                className="browserwin-address"
                type="text"
                aria-label="Address or search"
                placeholder={current ? "Address or search" : "Address or search, in a new tab"}
                value={typed ?? url}
                disabled={!ready}
                spellCheck={false}
                autoComplete="off"
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setTyped(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    go();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setTyped(null);
                    e.currentTarget.blur();
                  }
                }}
              />
            </div>
            {handoff && onDecide && (
              <div className="browserwin-handoff" role="status">
                <span className="browserwin-handoff-text">
                  <strong>{handoff.conversationId ? (titleFor(handoff.conversationId) ?? "KOS") : "KOS"} needs your hands.</strong> {handoff.reason}
                </span>
                <span className="browserwin-handoff-acts">
                  {!driving && (
                    <button type="button" className="btn btn--sm btn--primary" onClick={() => setDriving(true)}>
                      Take over
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn--sm btn--primary"
                    onClick={() => {
                      setDriving(false);
                      onDecide(handoff.id, true);
                    }}
                  >
                    Done
                  </button>
                  <button type="button" className="btn btn--sm" onClick={() => onDecide(handoff.id, false)}>
                    Can't
                  </button>
                </span>
              </div>
            )}
            <div className="browserwin-body">
              <canvas
                ref={canvas}
                className="browserwin-canvas"
                tabIndex={driving ? 0 : -1}
                onPointerDown={(e) => {
                  if (!driving || !tab) return;
                  e.currentTarget.focus();
                  sendInput(tab, mouseMessage("mousePressed", place(e), e));
                }}
                onPointerUp={(e) => {
                  if (driving && tab) sendInput(tab, mouseMessage("mouseReleased", place(e), e));
                }}
                onPointerMove={(e) => {
                  if (driving && tab) moves.send(tab, mouseMessage("mouseMoved", place(e), e));
                }}
                onWheel={(e) => {
                  if (!driving || !tab) return;
                  e.preventDefault();
                  sendInput(tab, wheelMessage(place(e), e));
                }}
                onKeyDown={(e) => {
                  if (!driving || !tab) return;
                  e.preventDefault();
                  for (const m of keyMessages("keyDown", e)) sendInput(tab, m);
                }}
                onKeyUp={(e) => {
                  if (!driving || !tab) return;
                  e.preventDefault();
                  for (const m of keyMessages("keyUp", e)) sendInput(tab, m);
                }}
                onContextMenu={(e) => {
                  if (driving) e.preventDefault();
                }}
              />
              {!live.frame && (
                <EmptyState variant="inline" className="browserwin-empty">
                  {live.lost
                    ? "The live stream dropped. Reconnecting…"
                    : live.gone
                      ? "That tab closed. Pick another above."
                      : !current
                        ? "No tab open yet."
                        : "Waiting for the first frame…"}
                </EmptyState>
              )}
            </div>
            {!maximized && !fullscreen && EDGES.map((edge) => (
              <div key={edge} className={`browserwin-edge browserwin-edge--${edge}`} onPointerDown={onResizeStart(edge)} onPointerMove={onResizeMove} onPointerUp={onResizeEnd} onPointerCancel={onResizeEnd} />
            ))}
          </m.div>
        </Leaves>
      )}
    </AnimatePresence>
  );
}
