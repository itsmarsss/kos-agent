import { Fragment, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactElement, type ReactNode, type Ref } from "react";

import { CODE_TTL_MS, codeProblem, registrableDomain, secretFieldWords, showInvisible, type AskCardWire, type AskSecret, type AskView, type Must, type StepLine } from "@kos/shared";

import { AskBlockList } from "./AskBlocks.js";
import { CheckIcon, ChevronDown, ChevronRight, CopyIcon, GlobeIcon, HiddenIcon, MailIcon, PageIcon, ServerIcon, WindowIcon } from "./icons.js";
import { Collapse, Countdown, Tag } from "./kit.js";
import { readSecretValues, SecretField, clearSecretValues } from "./Secrets.js";
import { useOverlayScroll } from "./OverlayScroll.js";
import { Tooltip } from "./Tooltip.js";
import { useSteadyPress } from "./useSteadyPress.js";
import { useUnconfirmed } from "./unconfirmed.js";
import { viewerKeys } from "./viewerkeys.js";

/**
 * An approval, as every web surface asks it: who asks and when it lapses,
 * quietly; what KOS wants to do, where, each action of a run with its keys
 * as keycaps and whatever else a yes does in blocks (AskBlocks.tsx), what KOS
 * says of it, why it asks in one plain sentence (none under a line that warns), then the rule's words and
 * the arguments folded under Details; under it all Approve, Deny, and the
 * remembered yes as a quiet text button where one is offered. In a row on a
 * wide card, Deny and Approve side by side under the rest on a narrow one.
 * Focused, Enter approves an ask the host found nothing barring, and on any
 * other goes to its Approve button; ⌘⌫ denies;
 * Escape never decides (it means back off everywhere else). The
 * dashboard's Inbox, Home, chat and builds and KOS for
 * Chrome's side panel all draw this one (docs/components.md). An ask for a
 * one-time code has a masked box for it above the buttons: Approve sends
 * what is typed there with the yes, read from the field as it goes and
 * never kept in state.
 */
export interface AskCardProps {
  /** The ask as the host sent it: its words, the lines that must be on screen, and how it is answered. */
  view: AskView & AskCardWire;
  tool: string;
  /** The arguments, for Details: an object, JSON, or text cut to fit. */
  args?: string | Record<string, unknown> | undefined;
  /** What the agent said just before it asked. */
  why?: string | null | undefined;
  /** Who asks, by the name the owner knows the chat by. */
  asker?: string | undefined;
  /** When it lapses if nobody decides, epoch ms. */
  expiresAt?: number | undefined;
  /** A decision is on its way: the pressed button says so and none takes another press. */
  busy?: boolean;
  /** `code` is the one-time code typed on the card, for an ask for one; `keyed`, that a key gave the yes and not its button, which the host judges again. */
  onDecide: (approved: boolean, remember?: boolean, code?: string, keyed?: boolean) => void;
  /** What yes and no are called when Approve and Deny are not the words: Done and Can't for a handoff. */
  labels?: { yes: string; no: string };
  /** No remembered yes, whatever the view offers: an ask that is its own each time. */
  noRemember?: boolean;
  /** No box of its own, for a card drawn inside another (a tool call, a list's row). */
  bare?: boolean;
  /** A quiet line at the foot: when it was asked, a way to its chat. */
  meta?: ReactNode;
  /** A button before the decision's own: Open the browser. */
  extra?: ReactNode;
  /** Under the steps: a picture of what it would act on. */
  children?: ReactNode;
  /** The surface's own head says who asks and when it lapses (a list's pane): the card starts at its title. */
  headless?: boolean;
  /**
   * What the surface's own head is titled by (a pane's). The card leaves its title out only where the two are the
   * same words: a head's short name for an ask ("Pay on portal.example.com") never stands in for what a yes does
   * ("Click the button “Place order”"). A fixed post is still drawn whole.
   */
  under?: string;
  /** Why KOS did not take the last yes, while the ask still waits: "Not approved yet: replaces a file that is there." */
  refused?: string | undefined;
  /** Told what the card's own press does now, for a surface that names its keys: a yes, a no. */
  onPresses?: ((yes: boolean, no: boolean) => void) | undefined;
  /** Given the card's own press, for a surface's keys: it meets every guard a click on the button meets. */
  pressRef?: Ref<AskPress | null>;
}

/**
 * The lines a card must show, for an ask from a host that sends none
 * (AskCardWire): the same ones, from the ask's own fields.
 */
function mustOf(view: AskView & AskCardWire): Must[] {
  if (view.must) return view.must;
  const why = view.notice ?? view.risk;
  return [
    ...(why ? [{ id: "notice", role: "why", tone: view.warns ? "warn" : "quiet", text: why } as const] : []),
    ...(view.after ? [{ id: "after", role: "after", tone: "warn", text: view.after } as const] : []),
    ...(view.detached ? [{ id: "detached", role: "detached", tone: "warn", text: view.detached } as const] : []),
  ];
}

/** A card's Approve or Deny pressed by a surface's key: let go, as a click would be, while the card is busy, just moved, or its yes not offered. */
export interface AskPress {
  press: (approved: boolean) => void;
}

/** How long a card is on screen, still and unchanged, before a press decides it. */
export const ASK_SETTLE_MS = 500;
/** How long the line saying a press was let go stays. */
const HELD_CUE_MS = 1600;

/** Marks a card the focus was handed to, not one the owner went to: its Enter is not a yes. */
const HANDED = "handed";

/**
 * Where the focus goes once a decided card has gone: the next ask itself,
 * else whatever the surface marked as next (`data-after-ask`, the chat's
 * composer), so a keyboard does not fall back to the top of the page. Left
 * alone when something else has the focus already.
 *
 * The card, never its Approve: Enter pressed twice must not approve the
 * next ask unread. A handed card takes no Enter until the owner has gone to
 * it themselves (Tab to its buttons, or away and back).
 */
function handFocusOn(next: HTMLElement | null): void {
  requestAnimationFrame(() => {
    const held = document.activeElement;
    if (held && held !== document.body && held.isConnected) return;
    // The one after it in the list (the one before it, at the end), not the page's first: deciding down a
    // list sent the focus back to the top after each.
    const card = next?.isConnected ? next : document.querySelector<HTMLElement>(".kos-ask");
    if (card) {
      card.dataset[HANDED] = "1";
      card.focus({ preventScroll: true });
      return;
    }
    document.querySelector<HTMLElement>("[data-after-ask]")?.focus({ preventScroll: true });
  });
}

export function AskCard({ view, tool, args, why, asker, expiresAt, busy = false, onDecide, labels, noRemember = false, bare = false, meta, extra, children, headless = false, under, refused, onPresses, pressRef }: AskCardProps): ReactElement {
  const [pressed, setPressed] = useState<"yes" | "always" | "no" | null>(null);
  // Drawn from a read not confirmed yet (Unconfirmed), the card waits: the ask may have been decided since.
  const unconfirmed = useUnconfirmed();
  // Past its time the card says so where its yes was, its buttons still: nothing moves under a pointer resting there.
  const [lapsed, setLapsed] = useState(() => expiresAt !== undefined && Date.now() >= expiresAt);
  useEffect(() => {
    if (expiresAt === undefined) return;
    const left = expiresAt - Date.now();
    if (left <= 0) {
      setLapsed(true);
      return;
    }
    setLapsed(false);
    const t = setTimeout(() => setLapsed(true), Math.min(left, 2_147_000_000));
    return () => clearTimeout(t);
  }, [expiresAt]);
  useEffect(() => {
    if (!busy) setPressed(null);
  }, [busy]);
  const box = useRef<HTMLElement>(null);
  // Decided from the keyboard (the focus on the card): when it goes, the focus goes on rather than to the page.
  const handOn = useRef(false);
  const nextCard = useRef<HTMLElement | null>(null);
  useEffect(
    () => () => {
      if (handOn.current) handFocusOn(nextCard.current);
    },
    [],
  );
  // A card just arrived, just moved or just changed is not decided by a press meant for what was there.
  // Nor is one Enter took to its Approve: a second Enter meant for the first is let go, and any button's press with it.
  const [toButton, setToButton] = useState(0);
  const steady = useSteadyPress(box, ASK_SETTLE_MS, `${toButton}\n${tool}\n${JSON.stringify(view)}`);
  // A press let go because the card had just moved, said so for a moment beside the buttons.
  const [held, setHeld] = useState<string | null>(null);
  useEffect(() => {
    if (!held) return;
    const later = setTimeout(() => setHeld(null), HELD_CUE_MS);
    return () => clearTimeout(later);
  }, [held]);
  // An ask for a one-time code: its box, and whether what is typed there is one (never what it is).
  const asksCode = view.secret?.code === true;
  const codeForm = useRef<HTMLFormElement>(null);
  const [codeReady, setCodeReady] = useState(false);
  const [codeError, setCodeError] = useState<string>();
  // Only a head of this one is drawn: a yes waits until Details, which has all of it, has been opened.
  const given = typeof args === "string" ? args : JSON.stringify(args ?? "");
  const [readFor, setReadFor] = useState<string>();
  const cutUnread = view.cut === true && readFor !== given;
  // Nor for one with a part that must be read, until all of that has been on screen.
  const mustRead = view.blocks?.find((b) => b.mustRead);
  const [blockReadFor, setBlockReadFor] = useState<string>();
  const onBlockRead = useCallback(() => setBlockReadFor(given), [given]);
  const blockUnread = mustRead !== undefined && blockReadFor !== given;
  const unread = cutUnread || blockUnread;
  const decide = (which: "yes" | "always" | "no", byKey = false): void => {
    // One decision per card: a second press, or a key held down, sends nothing more.
    if (busy || pressed || unconfirmed) return;
    // Past its time it has lapsed, whatever the host has not yet said: no press decides it.
    if (expiresAt !== undefined && Date.now() >= expiresAt) {
      setHeld("This ask has lapsed. Nothing will run.");
      return;
    }
    if (!steady()) {
      setHeld(toButton ? "Read it, then press again." : "This card just moved. Press again.");
      return;
    }
    const code = asksCode && which === "yes" && codeForm.current ? (readSecretValues(codeForm.current)["code"] ?? "") : undefined;
    const problem = code !== undefined ? codeProblem(code) : undefined;
    if (problem) {
      setCodeError(problem);
      return;
    }
    // Sent once, then gone from the page: what the box held lives only in the request.
    if (codeForm.current) clearSecretValues(codeForm.current);
    setCodeReady(false);
    setPressed(which);
    handOn.current = box.current?.contains(document.activeElement) === true;
    const cards = [...document.querySelectorAll<HTMLElement>(".kos-ask")];
    const at = box.current ? cards.indexOf(box.current) : -1;
    nextCard.current = at >= 0 ? (cards[at + 1] ?? cards[at - 1] ?? null) : null;
    if (which === "no") onDecide(false);
    else if (which === "always") onDecide(true, true);
    else if (code !== undefined) onDecide(true, false, code, ...(byKey ? [true] : []));
    else if (byKey) onDecide(true, false, undefined, true);
    else onDecide(true);
  };
  // Too big for this surface to have been sent whole: no yes here, only a no and the way to the dashboard.
  const tooLong = view.tooLong === true;
  // Approved by a key only where the host judged it and found nothing barring.
  const keyed = view.barred === null;
  // Waiting on the owner, or past its time: plainly off, and still read.
  const off = lapsed || unread || (asksCode && !codeReady);
  const [yesNow, noNow] = [keyed && !tooLong && !off, !lapsed];
  useLayoutEffect(() => onPresses?.(yesNow, noNow), [onPresses, yesNow, noNow]);
  // A key presses what the buttons would: no yes where none is drawn or it waits on a code.
  useImperativeHandle(pressRef, () => ({
    press: (approved) => {
      if (approved && (tooLong || unread || (asksCode && !codeReady))) return;
      decide(approved ? "yes" : "no", true);
    },
  }));
  const onCodeInput = (e: FormEvent<HTMLFormElement>): void => {
    const typed = (e.target as HTMLInputElement).value ?? "";
    setCodeReady(codeProblem(typed) === undefined);
    setCodeError(undefined);
  };
  /**
   * The card's keys, heard only on the card itself, never on a button or
   * field inside it, and never as a key held down. Enter approves only when
   * the focus came by the keyboard (:focus-visible), so a click on the card
   * and a stray Enter is not a yes, and only on a card the owner went to: one
   * the focus was handed to after the last was decided says so instead.
   * Escape is not a no: it passes on, as it does everywhere.
   */
  const yesButton = useRef<HTMLButtonElement>(null);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    if (busy || unconfirmed || e.repeat || e.target !== e.currentTarget) return;
    if (e.key === "Enter") {
      if (tooLong || unread || !keyboardFocused(e.currentTarget)) return;
      e.preventDefault();
      if (e.currentTarget.dataset[HANDED]) {
        setHeld("The next ask. Read it, then Tab to decide.");
        return;
      }
      // What a yes must weigh is approved by its button: the key goes to it, and says so.
      if (!keyed) {
        yesButton.current?.focus();
        setToButton((n) => n + 1);
        setHeld(view.buttonNote ?? "Press Approve to approve.");
        return;
      }
      decide("yes", true);
    } else if (e.key === "Backspace" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      e.stopPropagation();
      decide("no");
    }
  };
  const remembers = !noRemember && view.answer?.remember !== false;
  const always = remembers && !tooLong && !view.cut ? view.always : undefined;
  const yes = labels?.yes ?? view.answer?.yes ?? "Approve";
  const no = labels?.no ?? view.answer?.no ?? "Deny";
  const must = mustOf(view);
  const weighs = (line: Must): boolean => line.id === "bar" && line.tone === "warn";
  const weighed = must.filter(weighs);
  const before = must.filter((line) => !weighs(line) && line.role !== "scope");
  const scope = always ? must.find((line) => line.role === "scope") : undefined;
  const working = (which: "yes" | "always" | "no", words: string): ReactNode =>
    busy && pressed === which ? (
      <>
        <Spinner />
        Working
      </>
    ) : (
      words
    );

  return (
    <section
      ref={box}
      className={`kos-ask${bare ? " kos-ask--bare" : ""}`}
      tabIndex={0}
      aria-label={`${asker ?? "KOS"} asks: ${view.title}`}
      aria-keyshortcuts={keyed ? "Enter Meta+Backspace" : "Meta+Backspace"}
      onKeyDown={onKeyDown}
      onBlur={(e) => {
        // Gone to on purpose from here on: Tab to a button, or away and back.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) delete e.currentTarget.dataset[HANDED];
      }}
      onFocus={(e) => {
        if (e.target !== e.currentTarget) delete e.currentTarget.dataset[HANDED];
      }}
    >
      {!headless && (
      <div className="kos-ask-head">
        {/* Who asks and when it lapses, quietly: a long chat title is cut, and whole in its tooltip. */}
        <Tooltip tip={asker ? `${asker} asks` : "KOS asks"}>
          <span className="kos-ask-who">{asker ? `${asker} asks` : "KOS asks"}</span>
        </Tooltip>
        {expiresAt !== undefined && <Countdown until={expiresAt} />}
      </div>
      )}
      {/* What a yes must weigh comes first, on every surface: money, a delete, a secret. One the host only cannot tell is quiet, with the rest. */}
      {weighed.map((line) => (
        <MustLine key={line.id} line={line} className="kos-ask-bar" />
      ))}
      {/* With steps, they are what is approved: the title says only what they act on, quieter. */}
      {(!sameName(under, view.title) || view.post) && (
        <p className={`kos-ask-title${view.steps ? " kos-ask-title--quiet" : ""}`}>
          <Breakable text={view.post ? "Fixed post" : view.title} />
        </p>
      )}
      {/* A job's fixed post from a host that sends no blocks: the post itself, whole. */}
      {view.post && !view.blocks && <pre className="kos-ask-post">{view.post}</pre>}
      {view.place && (
        <p className="kos-ask-place">
          <PlaceMark tool={tool} />
          <span><Breakable text={view.place} /></span>
        </p>
      )}
      {view.secret && <AskSecretBlock secret={view.secret} warned={view.must !== undefined} />}
      {view.steps && <AskStepList steps={view.steps} />}
      {view.blocks && <AskBlockList blocks={view.blocks} unread={blockUnread && !tooLong} onRead={onBlockRead} />}
      {/* After what a yes does, never before it: KOS's own words, said to be its own. */}
      {view.said && <KosWords lead="KOS says" words={view.said} />}
      {why && <KosWords lead="KOS said before asking" words={why} />}
      {/* Before any yes: what its place warns of, why it asks, what the turn read that the owner did not write, and what becomes of a yes no turn waits on. The rule's own words are under Details. */}
      {before.map((line) => (
        <MustLine key={line.id} line={line} className={line.tone === "warn" ? `kos-ask-detached${line.role === "why" ? " kos-ask-notice" : line.role === "after" ? " kos-ask-after" : ""}` : "kos-ask-notice"} />
      ))}
      {children}
      {asksCode && (
        <form
          ref={codeForm}
          className="kos-ask-code"
          autoComplete="off"
          onInput={onCodeInput}
          onSubmit={(e) => {
            e.preventDefault();
            decide("yes", true);
          }}
        >
          <SecretField
            label="The code"
            name="code"
            disabled={busy}
            placeholder="Type or paste it"
            help={codeError ? <span className="kos-ask-code-error">{codeError}</span> : codeHelp(view.secret!)}
          />
        </form>
      )}
      {((args !== undefined && args !== "") || view.detail) && <AskDetails tool={tool} args={args} detail={view.detail} onOpen={() => setReadFor(given)} first={cutUnread && !tooLong} />}
      {meta && <p className="kos-ask-meta">{meta}</p>}
      {tooLong && <p className="kos-ask-meta">Too long to show here. Approve it in the dashboard's Inbox.</p>}
      {scope && <MustLine line={scope} className="kos-ask-meta" />}
      {/* The line that warns has the reason already. */}
      {refused && !busy && <p className="kos-ask-state" role="status">{weighed.length > 0 ? "Not approved yet." : refused}</p>}
      {/* In the order they are tabbed through: the remembered yes, quiet, then Deny, then Approve, last. */}
      <div className="kos-ask-actions">
        {/* Why there is no remembered yes, beside the buttons where it would have been. */}
        {!always && remembers && view.alwaysNote && <span className="kos-ask-note">{view.alwaysNote}</span>}
        {held && (
          <span className="kos-ask-held" role="status">
            {held}
          </span>
        )}
        {always && (
          <button type="button" className="kos-ask-always" disabled={busy || unconfirmed} aria-busy={unconfirmed || undefined} onClick={() => decide("always")}>
            {busy && pressed === "always" ? (
              working("always", always)
            ) : (
              <Tooltip tip={<span className="kos-ask-tip">{view.alwaysTip ?? "Approves this, and stops asking for the same again. Undo it in Settings, Permissions."}</span>}>
                <span>{always}</span>
              </Tooltip>
            )}
          </button>
        )}
        {extra}
        <button type="button" className="btn kos-ask-no" disabled={busy || lapsed || unconfirmed} aria-busy={unconfirmed || undefined} title="Deny (⌘⌫)" onClick={() => decide("no")}>
          {working("no", no)}
        </button>
        {!tooLong && (
          <button ref={yesButton} type="button" className={`btn btn--primary kos-ask-yes${off ? " kos-ask-yes--off" : ""}`} disabled={busy || unconfirmed || off} aria-busy={unconfirmed || undefined} title={lapsed ? "This ask has lapsed. Nothing will run." : cutUnread ? "Open Details first" : blockUnread ? `Open ${mustRead!.label} first` : keyed ? "Approve (Enter)" : undefined} onKeyDown={noRepeat} onClick={() => decide("yes")}>
            {lapsed ? "Lapsed" : working("yes", yes)}
          </button>
        )}
      </div>
    </section>
  );
}

/** Whether a head's name for an ask is its title: a command's differs by a colon alone ("Run ls", "Run: ls"). */
function sameName(head: string | undefined, title: string): boolean {
  return head === title || head === title.replace(/^Run: /, "Run ");
}

/** KOS's words longer than this are folded. */
const WORDS_MAX = 200;

/** KOS's own words about an ask, quoted: no quote mark of theirs closes the card's, and long ones open in place. */
function KosWords({ lead, words }: { lead: string; words: string }): ReactElement | null {
  const [all, setAll] = useState(false);
  const text = showInvisible(words.replace(/["“”„‟«»]/g, "").trim());
  if (!text) return null;
  const long = text.length > WORDS_MAX;
  return (
    <p className="kos-ask-said">
      <span>{lead}:</span> “<bdi>{long && !all ? `${text.slice(0, WORDS_MAX - 1).trimEnd()}…` : text}</bdi>”
      {long && (
        <>
          {" "}
          <button type="button" className="ask-value-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
            {all ? "Show less" : `Show all, ${charsOf(text)}`}
          </button>
        </>
      )}
    </p>
  );
}

/** What a one-time code's box says it is for: where it goes, once, and for how long; never kept. */
function codeHelp(secret: AskSecret): string {
  const where = secret.origin ? ` on ${secret.origin.replace(/^https?:\/\//, "")}` : secret.app ? ` into ${secret.app.name}` : "";
  return `${secret.surface === "mac" ? "Typed" : "Filled"} once${where} within ${CODE_TTL_MS / 60_000} minutes, and never saved. Or deny, and type it there yourself.`;
}

/** A host split for reading: what comes before its registrable domain, and that domain, which is what says whose site it is. */
function hostParts(origin: string): { scheme: string; sub: string; domain: string; port: string } | undefined {
  const m = /^(https?:\/\/)([^/:]+)(:\d+)?$/.exec(origin);
  if (!m) return undefined;
  const host = m[2]!;
  const domain = registrableDomain(host);
  return { scheme: m[1]!, sub: host.slice(0, host.length - domain.length), domain, port: m[3] ?? "" };
}

/**
 * The secret a secrets tool's ask places, and where: its label and handle,
 * the fields, and the page's real origin large, its registrable domain in
 * bold, with the browser it goes into when it is the owner's Chrome, the frames the fields sit in and what to weigh (a page that
 * is not encrypted, a site it was never filled on, a name in look-alike
 * letters), unless the card around it already says those. Never a value.
 */
export function AskSecretBlock({ secret, warned = false }: { secret: AskSecret; warned?: boolean }): ReactElement {
  const parts = secret.origin ? hostParts(secret.origin) : undefined;
  const warnings = warned ? [] : [...secret.warnings, ...(secret.origin?.includes("xn--") ? ["The address is spelled in look-alike letters (punycode)."] : [])];
  const frames = secret.frameOrigins.map((o) => o.replace(/^https?:\/\//, ""));
  return (
    <div className="kos-ask-secret">
      <p className="kos-ask-secret-what">
        <HiddenIcon size={14} title="" />
        <span>
          <strong><bdi>{secret.label}</bdi></strong>
          {!secret.code && <> <code>{secret.handle}</code></>}
          {secret.fields.length > 0 && <span className="kos-ask-secret-fields"> · {secret.fields.map(secretFieldWords).join(", ")}</span>}
        </span>
      </p>
      {secret.origin && (
        <p className="kos-ask-secret-origin" title={secret.origin}>
          {parts ? (
            <>
              <span className="kos-ask-secret-faint">{parts.scheme}</span>
              {parts.sub}
              <strong>{parts.domain}</strong>
              {parts.port}
            </>
          ) : (
            secret.origin
          )}
        </p>
      )}
      {secret.surface === "chrome" && <p className="kos-ask-secret-frames">In your Chrome{secret.device ? ` (${secret.device})` : ""}</p>}
      {frames.length > 0 && <p className="kos-ask-secret-frames">In a frame from {frames.join(", ")}</p>}
      {secret.targets && secret.targets.length > 0 && (
        <p className="kos-ask-secret-frames">
          Into{" "}
          {secret.targets.map((t, i) => (
            <span key={i}>
              {i > 0 && ", "}
              {secretFieldWords(t.field)} → “<bdi>{t.label || "unlabelled"}</bdi>” ({t.type})
            </span>
          ))}
          {secret.formAction && <>, a form sending to {secret.formAction}</>}
        </p>
      )}
      {warnings.length > 0 && (
        <span className="kos-ask-risk">
          {warnings.map((w) => (
            <Tag key={w} tone="warn">
              {w}
            </Tag>
          ))}
        </span>
      )}
    </div>
  );
}

/** A line that must be read before a yes: on the warn's tint where it warns. */
function MustLine({ line, className }: { line: Must; className: string }): ReactElement {
  return (
    <p className={className} data-must={line.id} role="note">
      {line.text}
    </p>
  );
}

/** Enter held down as the focus came here from the card is still that press, not one of this button. */
function noRepeat(e: KeyboardEvent<HTMLButtonElement>): void {
  if (e.repeat) e.preventDefault();
}

/** The focus came by the keyboard, not a click or a script. */
function keyboardFocused(el: HTMLElement): boolean {
  try {
    return el.matches(":focus-visible");
  } catch {
    return false;
  }
}

/** Each action of an ask, a line each, numbered when there are several. */
export function AskStepList({ steps }: { steps: StepLine[] }): ReactElement {
  if (steps.length === 1) {
    return (
      <p className="kos-ask-steps kos-ask-steps--one">
        <StepWords line={steps[0]!} />
      </p>
    );
  }
  return (
    <ol className="kos-ask-steps">
      {steps.map((line, i) => (
        <li key={i}>
          <StepWords line={line} />
        </li>
      ))}
    </ol>
  );
}

/** A step's line, its keys as keycaps. */
function StepWords({ line }: { line: StepLine }): ReactElement {
  return (
    <>
      {line.map((piece, i) =>
        "key" in piece ? (
          <kbd key={i} className="keycap">
            {piece.caps?.[viewerKeys()] ?? piece.key}
          </kbd>
        ) : (
          <span key={i}>
            <Breakable text={piece.text} />
          </span>
        ),
      )}
    </>
  );
}

/** A run of letters read right to left, with the spaces and marks between them: split on, each falls at an odd place. */
const RIGHT_TO_LEFT = /([\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}](?:[^\p{Script=Latin}\d“”]*[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}])?)/u;

/**
 * Words with a place to break after each slash, so a URL or a path on a
 * narrow card wraps at "/" ("…/api/v2/" over "summary.json") rather than
 * cutting a name mid-word; a word still too long for the line breaks anywhere.
 * A name in letters read right to left stands apart, so it never turns the
 * words, the slashes or the numbers beside it.
 */
export function Breakable({ text }: { text: string }): ReactElement {
  const parts = text.split("/");
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {part.split(RIGHT_TO_LEFT).map((run, n) => (n % 2 ? <bdi key={n}>{run}</bdi> : run))}
          {i < parts.length - 1 && (
            <>
              /<wbr />
            </>
          )}
        </Fragment>
      ))}
    </>
  );
}

/** The site's own icon, or the kind of place's mark when there is no site or it has none. */
/**
 * The kind of place's own mark. Never a site's icon: fetching one would
 * reach whatever site the agent named, from the owner's browser, before
 * they said yes.
 */
function PlaceMark({ tool }: { tool: string }): ReactElement {
  if (tool.startsWith("computer.")) return <WindowIcon size={14} title="" />;
  if (tool.startsWith("files.") || tool === "shell.run" || tool === "python.run") return <PageIcon size={14} title="" />;
  if (/^mcp\.[^.]+\.(send_email|email_send)$/.test(tool)) return <MailIcon size={14} title="" />;
  if (tool.startsWith("mcp.")) return <ServerIcon size={14} title="" />;
  return <GlobeIcon size={14} title="" />;
}

const charsOf = (text: string): string => `${text.length.toLocaleString("en-US")} characters`;

/** Strings longer than this are cut, with Show all and how much that is. */
const LONG = 240;

/** The arguments as JSON to copy, or the text as it came when it is not JSON (cut to fit by the host). */
function parsed(args: string | Record<string, unknown>): { value: unknown; json: string } {
  if (typeof args !== "string") return { value: args, json: JSON.stringify(args, null, 2) };
  try {
    const value = JSON.parse(args) as unknown;
    return { value, json: JSON.stringify(value, null, 2) };
  } catch {
    return { value: args, json: args };
  }
}

/**
 * The arguments, folded until asked for: the tool's name, each field by its
 * name, a list numbered, a long string cut with Show all, inside a box that
 * scrolls rather than running off the card; and Copy JSON.
 */
/** About how long the details take to open, the spring settling. */
const DETAILS_OPEN_MS = 320;

export function AskDetails({ tool, args, detail, first = false, onOpen }: { tool: string; args?: string | Record<string, unknown> | undefined; detail?: string | undefined; first?: boolean; onOpen?: () => void }): ReactElement {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const scroll = useOverlayScroll<HTMLDivElement>();
  const box = useRef<HTMLDivElement>(null);
  // Opened, the details push the card's choices down, on a phone under the
  // composer: once they have opened, the choices are brought back in sight.
  useEffect(() => {
    if (!open) return undefined;
    const t = setTimeout(() => box.current?.closest(".kos-ask")?.querySelector(".kos-ask-actions")?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }), DETAILS_OPEN_MS);
    return () => clearTimeout(t);
  }, [open]);
  const given = args !== undefined && args !== "";
  const { value, json } = parsed(given ? args : {});
  useEffect(() => {
    if (!copied) return undefined;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = (): void => {
    void navigator.clipboard?.writeText(json).then(() => setCopied(true), () => undefined);
  };
  return (
    <div className="ask-details" ref={box}>
      <div className="ask-details-row">
      <button type="button" className="ask-details-toggle" aria-expanded={open} onClick={() => {
        if (!open) onOpen?.();
        setOpen(!open);
      }}>
        {open ? <ChevronDown size={12} title="" /> : <ChevronRight size={12} title="" />}
        Details
      </button>
      {/* On the toggle's own line, over Approve: gone as it opens, it moves nothing. */}
      {first && <span className="kos-ask-meta">Open Details to approve.</span>}
      </div>
      <Collapse open={open}>
        <div className="ask-details-body">
          {/* Why it asks in the rule's own words, which the card's face said plainly. */}
          {detail && (
            <p className="ask-details-why">
              <span>Why it asks</span>
              {detail}
            </p>
          )}
          <div className="ask-details-head">
            <Tag mono>{tool}</Tag>
            {given && (
              <button type="button" className="btn btn--sm btn--ghost ask-details-copy" onClick={copy}>
                {copied ? <CheckIcon size={12} title="" /> : <CopyIcon size={12} title="" />}
                {copied ? "Copied" : "Copy JSON"}
              </button>
            )}
          </div>
          {given && (
            <div className="ask-details-scroll" ref={scroll}>
              <Value value={value} />
            </div>
          )}
        </div>
      </Collapse>
    </div>
  );
}

/** One value of the arguments, as its kind reads. */
function Value({ value }: { value: unknown }): ReactElement {
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="ask-value ask-value--quiet">none</span>;
    return (
      <ol className="ask-value-list">
        {value.map((item, i) => (
          <li key={i}>
            <Value value={item} />
          </li>
        ))}
      </ol>
    );
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return <span className="ask-value ask-value--quiet">empty</span>;
    return (
      <dl className="ask-fields">
        {entries.map(([key, v]) => (
          <div className="ask-field" key={key}>
            <dt>{key}</dt>
            <dd>
              <Value value={v} />
            </dd>
          </div>
        ))}
      </dl>
    );
  }
  if (typeof value === "string") return <LongText text={value} />;
  return <span className="ask-value ask-value--mono">{value === null || value === undefined ? "null" : String(value)}</span>;
}

/** A string in full when short, cut with Show all when long. */
function LongText({ text }: { text: string }): ReactElement {
  const [all, setAll] = useState(false);
  const long = text.length > LONG;
  return (
    <span className="ask-value">
      {long && !all ? `${text.slice(0, LONG)}…` : text}
      {long && (
        <button type="button" className="ask-value-more" onClick={() => setAll((v) => !v)}>
          {all ? "Show less" : `Show all, ${charsOf(text)}`}
        </button>
      )}
    </span>
  );
}

/** A turning ring, drawn so it spins smoothly. */
function Spinner(): ReactElement {
  return (
    <svg className="spinner" width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" opacity="0.25" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}
