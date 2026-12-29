import { KOS_SEED } from "@kos/shared";
import type { BlobMood } from "@kos/shared/blobmotion";
import { ChatIcon, ChevronLeft, Chips, Collapse, DeskMenus, DrawerRow, Face, Field, GearIcon, GlobeIcon, HandIcon, HiddenIcon, IconButton, Menu, MoreIcon, Pill, PlusIcon, Section, ServerIcon, SettingRow, StatusDot, Switch, Tag, type Tone, arrive, ease, fromTop, pageMove, spring, useOverlayScroll } from "@kos/kit";
import { AnimatePresence, LayoutGroup, LazyMotion, MotionConfig, domMax, m } from "motion/react";
import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent, type ReactElement } from "react";
import { createRoot } from "react-dom/client";

import { kosAddress, parsePairing } from "./address.js";
import { CHOICES, isHidden, siteOf, type Pace, type Takeover, type ThemeChoice } from "./settings.js";
import { asksWords, cureOf, linkWords } from "./linkwords.js";
import { ask, minutesLeft, minutesWords } from "./pages.js";
import { SameCode } from "./samecode.js";
import { keepWords } from "./panelkept.js";
import type { KosState, PopupState } from "./worker.js";

/**
 * The popup under the KOS icon, laid out as KOS for Mac's window is and
 * moving as the dashboard does: KOS's face and where it stands, with the
 * way to the side panel's chat; the live session; this tab, to give or
 * take back; each KOS on a line, what may be done with it in its menu; the
 * pause and the sites hidden from KOS; and behind the gear, the owner's
 * settings for this Chrome. It reads the worker's state and asks the worker for every
 * change.
 */

const connected = (k: KosState): boolean => k.link === "online" && !k.held;

/** How KOS looks in the head, as on KOS for Mac: at work in a session, at ease while a KOS is connected or on its way, asleep while the owner has it paused in this Chrome or disconnected each, sagging when none can be reached. */
function mood(s: PopupState | undefined): BlobMood {
  if (s?.pausedHere) return "asleep";
  if (!s || !s.kos.length) return "idle";
  if (s.session) return s.session.paused ? "idle" : "working";
  if (s.kos.some((k) => connected(k) || (!k.held && k.link === "connecting"))) return "idle";
  return s.kos.every((k) => k.held) ? "asleep" : "error";
}

/** The page's whole state: the worker's, the tab in front, and an error to show. */
function usePopup(): { state: PopupState | undefined; tab: chrome.tabs.Tab | undefined; error: string; dismiss: () => void; act: Act } {
  const [state, setState] = useState<PopupState>();
  const [tab, setTab] = useState<chrome.tabs.Tab>();
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    const [front] = await chrome.tabs.query({ active: true, currentWindow: true });
    setTab(front);
    setState(await ask<PopupState>({ type: "state" }));
  }, []);
  useEffect(() => {
    void refresh().catch((e: unknown) => setError(String(e instanceof Error ? e.message : e)));
    const timer = setInterval(() => void refresh().catch(() => undefined), 2_000);
    return () => clearInterval(timer);
  }, [refresh]);
  const act = useCallback(async (message: Record<string, unknown>, by: (message: Record<string, unknown>) => Promise<PopupState> = ask): Promise<boolean> => {
    setError("");
    try {
      setState(await by(message));
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
  }, []);
  const dismiss = useCallback(() => setError(""), []);
  // One unpaired here takes the owner's words for it with it, a side panel open or not.
  useEffect(() => void (state && keepWords(state.kos)), [state]);
  return { state, tab, error, dismiss, act };
}

function Popup(): ReactElement {
  const { state, tab, error, dismiss, act } = usePopup();
  const [page, setPage] = useState<"home" | "settings">("home");
  // The popup keeps one size; its page scrolls inside, under the overlay thumb, no lane taken from its 392 px.
  const scroller = useRef<HTMLDivElement>(null);
  const overlay = useOverlayScroll(scroller);
  const pages = { home: useRef<HTMLElement>(null), settings: useRef<HTMLElement>(null) };
  // The page shown, read at the click: a click on a page still leaving goes nowhere.
  const shown = useRef(page);
  // Settings open at their top, and home where it starts, not wherever the last page was scrolled to.
  // The page leaving is held where it was scrolled to as the scroll moves, so it leaves from there.
  const go = (next: "home" | "settings"): void => {
    if (shown.current === next) return;
    const view = scroller.current;
    const leaving = pages[shown.current].current;
    const coming = pages[next].current;
    // Back before it was gone: it comes in from where it was held, its scroll given back.
    const back = coming ? -parseFloat(coming.style.top || "0") : 0;
    coming?.style.removeProperty("top");
    if (view) {
      const from = view.scrollTop;
      view.scrollTop = back;
      if (leaving) leaving.style.top = `${view.scrollTop - from}px`;
    }
    shown.current = next;
    setPage(next);
  };
  return (
    <div className="popup-frame">
      <div className="popup-page" ref={overlay}>
        {/* Home and settings move at once, each from its own side, as KOS for Mac's pages do; the head is home's. */}
        <div className="pages">
          <AnimatePresence initial={false}>
            {page === "home" ? (
              <m.main key="home" ref={pages.home} className="stack page" custom={-1} variants={pageMove} initial="out" animate="in" exit="out">
                <Head state={state} act={act} settings={() => go("settings")} />
                {state && <Home state={state} tab={tab} act={act} />}
              </m.main>
            ) : (
              <m.main key="settings" ref={pages.settings} className="stack page" custom={1} variants={pageMove} initial="out" animate="in" exit="out">
                {state && <SettingsPage state={state} act={act} back={() => go("home")} />}
              </m.main>
            )}
          </AnimatePresence>
        </div>
      </div>
      <AnimatePresence>
        {error && (
          <m.p className="error popup-error" role="alert" title="Dismiss" onClick={dismiss} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            {error}
          </m.p>
        )}
      </AnimatePresence>
    </div>
  );
}

/** KOS's face, the name over where it stands (the pill, then how many KOS when there are several), and chat and the gear at the right. */
function Head({ state, act, settings }: { state: PopupState | undefined; act: Act; settings: () => void }): ReactElement {
  const live = state?.session && !state.session.paused;
  const best = state?.kos.find(connected) ?? state?.kos[0];
  // The head says what the card of the KOS it shows says, or that a session has this Chrome.
  const pill: { word: string; tone: Tone } | undefined = !state ? undefined : state.pausedHere ? { word: "Paused", tone: "warn" } : state.session ? (live ? { word: "Working", tone: "accent" } : { word: "Paused", tone: "warn" }) : best ? linkWords(best) : { word: "Not paired", tone: "muted" };
  return (
    <header className="head">
      <Face seed={KOS_SEED} size={40} mood={mood(state)} drawing={state?.session?.face ?? best?.face} label="KOS" />
      <div className="head-text">
        <strong>KOS for Chrome</strong>
        <span className="head-status">
          {pill && <StatePill tone={pill.tone} word={pill.word} />}
          <AnimatePresence mode="popLayout" initial={false}>
            {state?.pausedHere ? (
              <m.button key="end" type="button" className="btn btn--sm end-pause" layout="position" onClick={() => void act({ type: "pauseHere", on: false })} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={ease}>
                End pause
              </m.button>
            ) : (
              state && state.kos.length > 1 && (
                <m.span key="count" className="sub" layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={ease}>
                  {state.kos.length} KOS
                </m.span>
              )
            )}
          </AnimatePresence>
        </span>
      </div>
      <span className="head-actions">
        <AnimatePresence initial={false}>
          {state?.kos.length ? (
            <IconButton key="panel" label="Chat with KOS" title="Chat with KOS beside your tabs" onClick={() => void openPanel()} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <ChatIcon size={14} />
            </IconButton>
          ) : null}
        </AnimatePresence>
        <IconButton label="Settings" onClick={settings}>
          <GearIcon size={14} title="" />
        </IconButton>
      </span>
    </header>
  );
}

/** A state's pill that changes as KOS for Mac's does: the old words fade out where they were, the new fade in, and what follows moves over. */
function StatePill({ tone, word }: { tone: Tone; word: string }): ReactElement {
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <m.span key={word} className="state-pill" layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ opacity: ease, layout: spring }}>
        <Pill tone={tone}>{word}</Pill>
      </m.span>
    </AnimatePresence>
  );
}

type Act = (message: Record<string, unknown>, by?: (message: Record<string, unknown>) => Promise<PopupState>) => Promise<boolean>;

/** What the footnote under the hidden sites points to, as KOS for Mac's points to its own. */
const SAFETY = "https://github.com/itsmarsss/kos-agent/blob/main/docs/browser-extension.md#security-model";

/** The side panel, in this window: Chrome opens one only from a press, and the popup's is one. */
async function openPanel(): Promise<void> {
  const win = await chrome.windows.getCurrent();
  if (win.id !== undefined) await chrome.sidePanel.open({ windowId: win.id });
  window.close();
}

// The home page.

function Home({ state, tab, act }: { state: PopupState; tab: chrome.tabs.Tab | undefined; act: Act }): ReactElement {
  return (
    // One layout: a card arriving or opening in one section moves the sections under it, on the spring.
    <LayoutGroup>
      <div className="stack">
        <AnimatePresence initial={false}>{state.session && <SessionCard key="session" session={state.session} act={act} />}</AnimatePresence>
        {state.kos.length > 0 && <ThisTab state={state} tab={tab} act={act} />}
        <KosSection state={state} act={act} />
        <HiddenSection state={state} tab={tab} act={act} />
      </div>
    </LayoutGroup>
  );
}

function SessionCard({ session, act }: { session: NonNullable<PopupState["session"]>; act: Act }): ReactElement {
  return (
    <m.section className="card card--live" data-paused={session.paused || undefined} layout variants={fromTop} initial="hidden" animate="show" exit="hidden">
      <div className="session-head">
        <StatusDot state={session.paused ? "needs-you" : "working"} label={session.paused ? "Paused" : "Working"} />
        <strong>{session.paused ? "Paused, you have control" : "KOS is using this Chrome"}</strong>
        <span className="hint">{minutesLeft(session.until)}</span>
      </div>
      <p className="quote">{session.task}</p>
      <p className="hint">
        Asked from <strong>{session.requester}</strong>
        {session.kos ? ` on ${session.kos}` : ""}
      </p>
      <div className="row">
        <button type="button" className="btn" onClick={() => void act({ type: session.paused ? "handback" : "take", session: session.id })}>
          {session.paused ? "Hand back" : "Take over"}
        </button>
        <button type="button" className="btn btn--danger" onClick={() => void act({ type: "stop", session: session.id })}>
          Stop
        </button>
      </div>
    </m.section>
  );
}

function ThisTab({ state, tab, act }: { state: PopupState; tab: chrome.tabs.Tab | undefined; act: Act }): ReactElement | null {
  const url = tab?.url ?? "";
  if (!tab || !/^https?:\/\//.test(url)) return null;
  const host = new URL(url).host;
  const hidden = isHidden(url, state.settings.hiddenSites);
  const given = tab.id !== undefined && state.handed.includes(tab.id);
  // No KOS to have it while none is connected, nor while the owner has KOS paused here.
  const nobody = state.pausedHere || !state.kos.some(connected);
  const site = state.settings.hiddenSites.find((x) => isHidden(url, [x]));
  return (
    <Section label="This tab">
      <div className="card">
        <div className="line">
          <span className="icon-tile">{tab.favIconUrl ? <img src={tab.favIconUrl} alt="" /> : <GlobeIcon />}</span>
          <div className="line-text">
            <strong>{tab.title || host}</strong>
            <span>{hidden ? `${host} · hidden from KOS` : given ? `${host} · KOS can work here` : host}</span>
          </div>
        </div>
        {hidden ? (
          <button type="button" className="btn btn--wide" onClick={() => void act({ type: "unhide", site })}>
            Show this site to KOS
          </button>
        ) : (
          <button type="button" className={given || nobody ? "btn btn--wide" : "btn btn--wide btn--primary"} disabled={nobody && !given} onClick={() => void act({ type: "hand", tab: tab.id, give: !given })}>
            {given ? "Take this tab back" : "Give this tab to KOS"}
          </button>
        )}
      </div>
    </Section>
  );
}

function KosSection({ state, act }: { state: PopupState; act: Act }): ReactElement {
  const [adding, setAdding] = useState(false);
  const pairing = !state.kos.length || adding;
  return (
    <Section
      label={state.kos.length > 1 ? `KOS · ${state.kos.length}` : "KOS"}
      action={
        <AnimatePresence initial={false}>
          {state.kos.length > 0 && !adding && (
            <m.button key="add" type="button" className="btn btn--ghost btn--sm btn--icon" onClick={() => setAdding(true)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <PlusIcon size={11} title="" />
              Add a KOS
            </m.button>
          )}
        </AnimatePresence>
      }
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {state.kos.map((k) => (
          <m.div key={k.id} layout variants={arrive} initial="hidden" animate="show" exit="hidden">
            <KosCard k={k} act={act} />
          </m.div>
        ))}
        {pairing && (
          <m.div key="pair" layout variants={arrive} initial="hidden" animate="show" exit="hidden">
            <PairForm first={!state.kos.length} cancel={() => setAdding(false)} act={act} />
          </m.div>
        )}
      </AnimatePresence>
    </Section>
  );
}

/** What a KOS's card has open under its line, a form and a question over it: a question leaves the form, and an address being tried in it, as they are. */
type CardForm = "pair" | "address";
type CardQuestion = "stopAsking" | "unpair";

/** A KOS on a line, where it stands and what may be done with it at the right; under it why it is not connected and the one thing that puts that right, or what the owner chose to do. */
function KosCard({ k, act }: { k: KosState; act: Act }): ReactElement {
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const [form, setForm] = useState<CardForm>();
  const [question, setQuestion] = useState<CardQuestion>();
  const shut = (): void => setForm(undefined);
  const answered = (): void => setQuestion(undefined);
  const link = linkWords(k);
  const cure = cureOf(k);
  // On, or on its way: whatever was wrong is not any more, and a form to put it right has nothing to do.
  const well = !k.held && (k.link === "online" || k.link === "connecting");
  return (
    <div className="card kos-card">
      <div className="line">
        <span className="icon-tile" data-tone={link.tone}>
          <ServerIcon />
        </span>
        <div className="line-text line-text--wrap">
          <strong>{k.host}</strong>
          <span>{asksWords(k)}</span>
        </div>
        <StatePill tone={link.tone} word={link.word} />
        <IconButton ref={more} className="kos-more" label={`${k.host}'s actions`} title="More" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
          <MoreIcon size={14} title="" />
        </IconButton>
      </div>
      <Menu
        open={menu}
        onClose={() => setMenu(false)}
        anchor={more}
        label={`${k.host}'s actions`}
        head={`As ${k.name}`}
        items={[
          { label: "Ask before each session", checked: k.askFirst, toggle: true, act: () => (k.askFirst ? setQuestion("stopAsking") : void act({ type: "askFirst", id: k.id, on: true })) },
          { label: "Dashboard", divided: true, act: () => void chrome.tabs.create({ url: k.url }) },
          { label: "Change address", act: () => setForm("address") },
          k.held ? { label: "Connect", act: () => void act({ type: "connect", id: k.id }) } : { label: "Disconnect", act: () => void act({ type: "disconnect", id: k.id }) },
          { label: "Unpair", danger: true, divided: true, act: () => setQuestion("unpair") },
        ].map((item) => ({ ...item, act: () => (setMenu(false), item.act()) }))}
      />
      <Collapse open={!well && !form && link.detail !== undefined}>
        <div className="kos-reason">
          <p title={link.detail}>{link.detail}</p>
          {cure && (
            <button type="button" className={cure.words === "Try now" ? "btn btn--sm" : "btn btn--primary btn--sm"} onClick={() => (cure.does === "connect" ? void act({ type: "connect", id: k.id }) : setForm(cure.does))}>
              {cure.words}
            </button>
          )}
        </div>
      </Collapse>
      <Collapse open={question === "stopAsking"}>
        <Confirm words="Sessions from this KOS start without asking here. Its approvals decide." keep="Keep asking" go="Stop asking" cancel={answered} act={() => void act({ type: "askFirst", id: k.id, on: false }).then(answered)} />
      </Collapse>
      <Collapse open={question === "unpair"}>
        <Confirm words={`${k.host} forgets this Chrome. Reaching it again takes a new code.`} keep="Cancel" go="Unpair" danger cancel={answered} act={() => void act({ type: "unpair", id: k.id }).then((gone) => gone || answered())} />
      </Collapse>
      <Collapse open={form === "pair" && !well}>
        <PairForm again={k} cancel={shut} act={act} />
      </Collapse>
      <Collapse open={form === "address"}>
        <AddressForm k={k} done={shut} act={act} />
      </Collapse>
    </div>
  );
}

/** A question asked in the card, before something is turned off or let go. */
function Confirm({ words, keep, go, danger = false, cancel, act }: { words: string; keep: string; go: string; danger?: boolean; cancel: () => void; act: () => void }): ReactElement {
  return (
    <div className="confirm">
      <p className="hint">{words}</p>
      <div className="row">
        <button type="button" className="btn btn--ghost btn--sm" onClick={cancel}>
          {keep}
        </button>
        <button type="button" className={danger ? "btn btn--danger btn--sm" : "btn btn--primary btn--sm"} onClick={act}>
          {go}
        </button>
      </div>
    </div>
  );
}

/** The worker's answer to an address tried on `port`. */
const tried = (port: chrome.runtime.Port, typed: Record<string, unknown>): Promise<PopupState> =>
  new Promise((resolve, reject) => {
    port.onMessage.addListener((answer: { ok: true; value: PopupState } | { ok: false; error: string }) => (answer.ok ? resolve(answer.value) : reject(new Error(answer.error))));
    port.onDisconnect.addListener(() => reject(new Error("KOS for Chrome restarted. Try again.")));
    port.postMessage(typed);
  });

/** A KOS's new address, as its owner types it: taken once the KOS there proves it is the one paired with; else why not, at the popup's foot. */
function AddressForm({ k, done, act }: { k: KosState; done: () => void; act: Act }): ReactElement {
  const [address, setAddress] = useState(k.url);
  const [busy, setBusy] = useState(false);
  /** The trial's hold on the worker: let go of, by Cancel, by leaving or with the popup, the address is tried no more. */
  const trial = useRef<chrome.runtime.Port | undefined>(undefined);
  useEffect(() => () => trial.current?.disconnect(), []);
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    setBusy(true);
    const port = chrome.runtime.connect({ name: "address" });
    trial.current = port;
    void act({ id: k.id, address }, (typed) => tried(port, typed)).then((moved) => {
      port.disconnect();
      setBusy(false);
      if (moved) done();
    });
  };
  const cancel = (): void => {
    trial.current?.disconnect();
    done();
  };
  return (
    <form className="pair-form pair-form--again" onSubmit={submit}>
      <Field label="KOS address">
        <input className="mono" type="text" placeholder="https://kos.example.ts.net" spellCheck={false} autoComplete="off" value={address} onChange={(e) => setAddress(e.target.value)} />
      </Field>
      <div className="row">
        <button type="button" className="btn btn--ghost" onClick={cancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn--primary" disabled={busy || !address.trim()}>
          Change
        </button>
      </div>
    </form>
  );
}

/**
 * Pairing, as KOS for Mac asks for it: the KOS's address and its code, or the
 * pairing link pasted whole, which fills both in; this Chrome's name beside
 * the code; a line saying how it is going beside the buttons. `again` is a
 * pairing KOS no longer takes, paired anew in its own card: its name filled in,
 * its address kept to (another is Change address's, or another KOS), and the
 * new pairing in its place.
 */
function PairForm({ first = false, again, cancel, act }: { first?: boolean; again?: KosState; cancel: () => void; act: Act }): ReactElement {
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? "";
  const [address, setAddress] = useState(again?.url ?? "");
  const [code, setCode] = useState("");
  const [name, setName] = useState(again?.name ?? `Chrome${platform ? ` on ${platform}` : ""}`);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; failed?: boolean }>();
  // Another KOS to add: the form, wherever it falls on the page, brought up on the spring as KOS for Mac's is, its address ready to type.
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (first || again) return;
    form.current?.querySelector("input")?.focus({ preventScroll: true });
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    form.current?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
  }, [first, again]);
  /** What was typed or pasted in a field; a pairing link, in either, fills in both. */
  const read = (text: string, set: (text: string) => void): void => {
    if (text.trim().startsWith("kos-device:")) {
      try {
        const link = parsePairing(text);
        if (again && link.url !== again.url) return setNote({ text: `That link is for ${new URL(link.url).host}.`, failed: true });
        setAddress(link.url);
        setCode(link.code);
        return setNote({ text: "Check this is your KOS, then press Pair." });
      } catch (err) {
        setNote({ text: err instanceof Error ? err.message : String(err), failed: true });
      }
    }
    set(text);
  };
  // That KOS's Devices page, once the address reads as one, where its pairing code is made.
  const devices = ((): string | undefined => {
    try {
      return address.trim() ? `${kosAddress(address)}/#/settings/devices` : undefined;
    } catch {
      return undefined;
    }
  })();
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    void (async () => {
      let url: string;
      try {
        url = kosAddress(address);
      } catch (err) {
        return setNote({ text: err instanceof Error ? err.message : String(err), failed: true });
      }
      setBusy(true);
      setNote({ text: `Pairing with ${new URL(url).host}…` });
      if (await act({ type: "pair", url, code: code.trim().toUpperCase(), name: name.trim() })) cancel();
      else setNote(undefined);
      setBusy(false);
    })();
  };
  return (
    <form ref={form} className={again ? "pair-form pair-form--again" : "card pair-form"} onSubmit={submit}>
      <strong>{again ? `Pair again with ${again.host}` : first ? "Pair with your KOS" : "Pair with another KOS"}</strong>
      <div className="hint-row">
        <p className="hint">
          {again
            ? "From that KOS: Settings, Devices, Add a device. Paste its link or its code here; this pairing takes the old one's place."
            : first
              ? "From KOS: Settings, Devices, Add a device. Paste its link here."
              : "From that KOS: Settings, Devices, Add a device. Pairing one already here replaces it."}
        </p>
        {devices && (
          <a className="link" href={devices} target="_blank" rel="noreferrer">
            Devices
          </a>
        )}
      </div>
      <Field label="KOS address or pairing link">
        <input className="mono" type="text" placeholder="https://kos.example.ts.net" spellCheck={false} autoComplete="off" disabled={again !== undefined} value={address} onChange={(e) => read(e.target.value, setAddress)} />
      </Field>
      <div className="pair-fields">
        <Field label="Code">
          <input className="mono" type="text" placeholder="K7QX-M2PA" spellCheck={false} autoComplete="off" value={code} onChange={(e) => read(e.target.value, setCode)} />
        </Field>
        <Field label="This Chrome's name in KOS">
          <input type="text" placeholder="Chrome on macOS" spellCheck={false} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
      </div>
      <div className="row">
        <span className={note?.failed ? "pair-note error" : "pair-note"}>{note?.text}</span>
        {!first && (
          <button type="button" className="btn btn--ghost" onClick={cancel}>
            Cancel
          </button>
        )}
        <button type="submit" className="btn btn--primary" disabled={busy || !address.trim() || !code.trim()}>
          Pair
        </button>
      </div>
    </form>
  );
}

function HiddenSection({ state, tab, act }: { state: PopupState; tab: chrome.tabs.Tab | undefined; act: Act }): ReactElement {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const sites = state.settings.hiddenSites;
  const summary = !sites.length ? "None yet" : sites.length <= 2 ? sites.join(" and ") : `${sites[0]}, ${sites[1]} and ${sites.length - 2} more`;
  const here = tab?.url && /^https?:\/\//.test(tab.url) && !isHidden(tab.url, sites) ? siteOf(tab.url) : undefined;
  return (
    <Section label="On this Chrome">
      <div className="card">
        <SettingRow label="Pause KOS in this Chrome" description={state.pausedHere ? "Nothing starts here. Chat still works." : undefined}>
          <Switch on={state.pausedHere} label="Pause KOS in this Chrome" onChange={(on) => void act({ type: "pauseHere", on })} />
        </SettingRow>
        <hr className="rule" />
        <DrawerRow wrap icon={<HiddenIcon />} tone="accent" title="Hidden from KOS" detail={summary} open={open} onToggle={() => setOpen(!open)} />
        <Collapse open={open}>
          <hr className="rule" />
          <m.div className="tags" layout>
            <AnimatePresence initial={false}>
              {sites.map((site) => (
                <m.span key={site} layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  <Tag remove={{ label: `Show ${site} to KOS`, onRemove: () => void act({ type: "unhide", site }) }}>{site}</Tag>
                </m.span>
              ))}
            </AnimatePresence>
          </m.div>
          <form
            className="add-site"
            onSubmit={(e) => {
              e.preventDefault();
              void act({ type: "hide", site: typed }).then((ok) => ok && setTyped(""));
            }}
          >
            <input type="text" placeholder="example.com" spellCheck={false} autoComplete="off" aria-label="A site to hide" value={typed} onChange={(e) => setTyped(e.target.value)} />
            <button type="submit" className="btn">
              Hide
            </button>
          </form>
          {here && (
            <div className="row">
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => void act({ type: "hide", site: here })}>
                Hide {here}
              </button>
            </div>
          )}
        </Collapse>
        <hr className="rule" />
        <div className="foot">
          <HandIcon size={13} />
          <a className="link" href={SAFETY} target="_blank" rel="noopener">
            How this keeps your Chrome safe
          </a>
        </div>
      </div>
    </Section>
  );
}

// The settings page.

const TAKEOVER: [Takeover, string][] = [
  ["anyInput", "Any move"],
  ["realMove", "A real move"],
  ["clicksAndKeys", "Clicks and keys"],
];
const PACE: [Pace, string][] = [
  ["shown", "Show each move"],
  ["quick", "Quick"],
];
const THEMES: [ThemeChoice, string][] = [
  ["dashboard", "Same as dashboard"],
  ["light", "Light"],
  ["dark", "Dark"],
  ["system", "System"],
];

/** The owner's settings for this Chrome, in KOS for Mac's order and words, what only Chrome has last. */
function SettingsPage({ state, act, back }: { state: PopupState; act: Act; back: () => void }): ReactElement {
  const s = state.settings;
  const set = (patch: Record<string, unknown>): void => void act({ type: "settings", patch });
  return (
    <div className="stack">
      <div className="page-head">
        <IconButton label="Back" onClick={back}>
          <ChevronLeft size={14} title="" />
        </IconButton>
        <strong>Settings</strong>
      </div>
      <Section label="Sessions">
        <div className="card">
          <SettingRow label="Longest session" wide>
            <Chips options={CHOICES.longestMinutes.map((v) => [v, minutesWords(v)])} selected={s.longestMinutes} onChoose={(v) => set({ longestMinutes: v })} />
          </SettingRow>
          <hr className="rule" />
          <SettingRow label="Wait for an answer" description="Then it is a no." wide>
            <Chips options={CHOICES.promptWaitSeconds.map((v) => [v, v < 60 ? `${v} s` : minutesWords(v / 60)])} selected={s.promptWaitSeconds} onChoose={(v) => set({ promptWaitSeconds: v })} />
          </SettingRow>
          <hr className="rule" />
          <SettingRow label="End when idle for" wide>
            <Chips options={CHOICES.idleMinutes.map((v) => [v, minutesWords(v)])} selected={s.idleMinutes} onChoose={(v) => set({ idleMinutes: v })} />
          </SettingRow>
        </div>
      </Section>
      <Grants state={state} act={act} />
      <Section label="While KOS works">
        <div className="card">
          <SettingRow label="What pauses KOS" wide>
            <Chips options={TAKEOVER} selected={s.takeover} onChoose={(v) => set({ takeover: v })} />
          </SettingRow>
          <hr className="rule" />
          <SettingRow label="KOS's pointer" wide>
            <Chips options={PACE} selected={s.pace} onChoose={(v) => set({ pace: v })} />
          </SettingRow>
        </div>
      </Section>
      <Shortcuts />
      <Section label="Voice">
        <div className="card">
          <Toggle title="Online speech recognition" detail="On, your voice goes to Google." on={s.chromeSpeech} set={(on) => set({ chromeSpeech: on })} />
          <hr className="rule" />
          <Toggle title="During a session, hear only Stop" on={s.onlyStopInSession} set={(on) => set({ onlyStopInSession: on })} />
        </div>
      </Section>
      <Section label="Appearance">
        <div className="card">
          <SettingRow label="Theme" wide>
            <Chips options={THEMES} selected={s.theme} onChoose={(v) => set({ theme: v })} />
          </SettingRow>
        </div>
      </Section>
      <Section label="App">
        <div className="card">
          <Toggle title="Connect when opened" on={s.connectOnStart} set={(on) => set({ connectOnStart: on })} />
          <hr className="rule" />
          <Toggle title="Sounds" on={s.sounds} set={(on) => set({ sounds: on })} />
          <hr className="rule" />
          <Toggle title="Show time left" on={s.timeOnIcon} set={(on) => set({ timeOnIcon: on })} />
        </div>
      </Section>
      <Section label="Diagnostics">
        <div className="card">
          <LogRow />
        </div>
      </Section>
      <Section label="Only in this Chrome">
        <div className="card">
          <Toggle title="Full bar on the page" on={s.fullBar} set={(on) => set({ fullBar: on })} />
        </div>
      </Section>
    </div>
  );
}

/** The owner's standing grants on this Chrome, each with the KOS it was given to when there are several: removed by its cross, or all at once. Removing one in use ends its session. */
function Grants({ state, act }: { state: PopupState; act: Act }): ReactElement {
  const grants = Object.entries(state.settings.grantedSites).flatMap(([kos, sites]) => sites.map((site) => ({ kos, site })));
  const several = state.kos.length > 1;
  const nameOf = (kos: string): string => state.kos.find((k) => k.id === kos)?.host ?? "a KOS no longer paired";
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      {grants.length > 0 && (
        <m.div key="grants" layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <Section label="Always allowed">
            <div className="card">
              <div className="tags">
                <AnimatePresence initial={false}>
                  {grants.map(({ kos, site }) => (
                    <m.span key={`${kos} ${site}`} layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                      <Tag remove={{ label: `Remove ${site}`, onRemove: () => void act({ type: "ungrant", kos, site }) }}>
                        {site.replace(/^https:\/\//, "")}
                        {several ? ` · ${nameOf(kos)}` : ""}
                      </Tag>
                    </m.span>
                  ))}
                </AnimatePresence>
              </div>
              <div className="row">
                <button type="button" className="btn btn--sm" onClick={() => void act({ type: "ungrant" })}>
                  Remove all
                </button>
              </div>
            </div>
          </Section>
        </m.div>
      )}
    </AnimatePresence>
  );
}

/** A setting that is on or off: the kit's row, its switch at the right. */
function Toggle({ title, detail, on, set }: { title: string; detail?: string; on: boolean; set: (on: boolean) => void }): ReactElement {
  return (
    <SettingRow label={title} description={detail}>
      <Switch on={on} label={title} onChange={set} />
    </SettingRow>
  );
}

const SHORTCUTS: readonly (readonly [command: string, title: string])[] = [
  ["talk", "Talk to KOS"],
  ["open-panel", "Chat with KOS"],
  ["stop", "Stop KOS"],
];

/** The owner's shortcuts as Chrome keeps them, each changed on Chrome's own page: an extension cannot set one. */
function Shortcuts(): ReactElement {
  const [keys, setKeys] = useState<Record<string, string>>();
  useEffect(() => void chrome.commands.getAll().then((all) => setKeys(Object.fromEntries(all.map((c) => [c.name ?? "", c.shortcut ?? ""])))), []);
  return (
    <Section label="Shortcuts">
      <div className="card">
        {SHORTCUTS.map(([command, title], i) => (
          <Fragment key={command}>
            {i > 0 && <hr className="rule" />}
            <SettingRow label={title}>
              <button type="button" className="btn shortcut" aria-label={`Change ${title}'s shortcut`} onClick={() => void chrome.tabs.create({ url: "chrome://extensions/shortcuts" })}>
                {/* Chrome runs a Mac's signs into the key's name (⌥⇧Space). */}
                {keys && (keys[command]?.replace(/([⌃⌥⇧⌘])(?=[A-Z][a-z])/, "$1 ") || "None")}
              </button>
            </SettingRow>
          </Fragment>
        ))}
      </div>
    </Section>
  );
}

function LogRow(): ReactElement {
  const [copied, setCopied] = useState(false);
  return (
    <SettingRow label="Log" description="Tasks are kept out.">
      <button
        type="button"
        className="btn"
        onClick={() =>
          void (async () => {
            await navigator.clipboard.writeText(await ask<string>({ type: "log" }));
            setCopied(true);
            setTimeout(() => setCopied(false), 2_000);
          })()
        }
      >
        {copied ? "Copied" : "Copy log"}
      </button>
    </SettingRow>
  );
}

createRoot(document.getElementById("root")!).render(
  <LazyMotion features={domMax} strict>
    {/* The one spring KOS for Mac moves by, for anything not told otherwise: a section making room, a page. */}
    <MotionConfig reducedMotion="user" transition={spring}>
      <SameCode>
        <DeskMenus.Provider value={true}>
          <Popup />
        </DeskMenus.Provider>
      </SameCode>
    </MotionConfig>
  </LazyMotion>,
);
