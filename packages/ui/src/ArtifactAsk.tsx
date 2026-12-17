import { CloseIcon, PickIcon, SendIcon, useAutoGrow } from "@kos/kit";
import type { ArtifactKind, PartAnchor } from "@kos/shared";
import { useImperativeHandle, useRef, useState, type ReactElement, type Ref } from "react";

import { api, type AnchorPlace, type ArtifactVersionEvent, type PageSummary } from "./api.js";

/**
 * The Ask KOS bar at the foot of an artifact's viewer: the owner's words,
 * with the part they picked (Select, then a press on the page) as a chip,
 * sent to the chat that owns the artifact as a turn of theirs. What KOS did
 * comes back here, not in a toast: "KOS changed Slide 3" with View and Undo,
 * Undo being the owner's own restore of the version before it, made on the
 * version KOS kept; or what KOS said, when it changed nothing. A change made
 * from a comment sent to KOS is said here the same way.
 *
 * The chip's words are KOS's, read from the artifact's files on the server
 * (AnchorPlace); the frame said only which id. Nothing a page says is put
 * in the request.
 */

/** The part picked, and its place in KOS's words once read. */
export interface Picked {
  anchor: PartAnchor;
  place?: AnchorPlace;
}

/** What the viewer asks of the bar. */
export interface AskHandle {
  /** Whether a version heard is the answer to an ask, which the bar then says itself. */
  heard(event: ArtifactVersionEvent): boolean;
  /** A comment was sent to KOS in this chat: its change is said here as an ask's is. */
  expect(chat: string): void;
  focus(): void;
  /** Whether the owner has words typed in the box. */
  hasDraft(): boolean;
  /** KOS answered the comment sent: its turn is over, so a later change in that chat is another's. */
  answered(): void;
}

/** What the bar is saying about the last ask. */
type Said =
  | { state: "working"; chat: string; request?: string; nudged?: boolean }
  | { state: "changed"; parts: string[]; askedOn: number; at: number; request?: string; ask: number; changes: number }
  | { state: "replied"; text: string; request?: string }
  | { state: "undone" }
  | { state: "failed"; text: string };

/** Words typed in each artifact's box, kept while the bar is put away (editing in place). */
const drafts = new Map<string, string>();

/** How long after KOS's answer a version from its chat is still the ask's: a check's fix kept just after the reply. */
export const ASK_GRACE_MS = 3000;
/** How long a comment's change is waited for: its turn's end is not heard here. */
export const COMMENT_WAIT_MS = 120_000;

/** A version's chat against the ask's: the same thread, or KOS's own at the root, which is "primary:<owner>" whoever the owner is. */
const sameChat = (by: string | undefined, asked: string): boolean => by === asked || (asked === "primary" && !!by?.startsWith("primary:"));

/** How much of what KOS said shows in the bar: the chat holds the rest. */
const REPLY_MAX = 280;
/** The request echoed in one short line. */
const ECHO_MAX = 60;
const echo = (text: string): string => (text.length > ECHO_MAX ? `${text.slice(0, ECHO_MAX - 1).trimEnd()}…` : text);

/** A part's words inside a sentence: KOS's own phrases ("The whole document", "Slide order") start lower case; a name ("Slide 3", a heading) keeps its own. */
export const inSentence = (part: string): string => (/^(The |Slide order$|Section order$|Notes$|Style$|Sources$|Charts$|Data )/.test(part) ? part[0]!.toLowerCase() + part.slice(1) : part);

/** What the placeholder asks about: the part picked by its words, or the whole of it by kind. */
function placeholderFor(kind: ArtifactKind, picked: Picked | undefined): string {
  if (picked?.place) return `Ask about ${picked.place.label}…`;
  if (picked && "tab" in picked.anchor) return picked.anchor.range && !picked.anchor.range.includes(":") ? "Ask KOS about this cell" : "Ask KOS about these cells";
  if (picked) return "Ask KOS about this part";
  return `Ask KOS about this ${kind}`;
}

export interface ArtifactAskProps {
  record: PageSummary;
  /** Where the request goes, in words: "Bakery's chat", "KOS". */
  chatName: string;
  /** That chat's id ("project:bakery", "agent:noter"), or "primary" for KOS at the root. */
  chatId: string;
  picking: boolean;
  onPicking: (on: boolean) => void;
  picked?: Picked;
  onClear: () => void;
  /** Go to the chat the request went to. */
  onOpenChat: () => void;
  /** Show what KOS changed: the part picked, or the first part the version names. */
  onView: (picked: Picked | undefined, parts: string[]) => void;
  /** The newest version, read again after an Undo. */
  onReload: () => void;
  ref?: Ref<AskHandle>;
}

export function ArtifactAsk({ record, chatName, chatId, picking, onPicking, picked, onClear, onOpenChat, onView, onReload, ref }: ArtifactAskProps): ReactElement {
  // The draft outlives the bar while the owner edits the text in place, per artifact.
  const [words, setWordsNow] = useState(() => drafts.get(record.id) ?? "");
  const setWords = (next: string | ((was: string) => string)): void =>
    setWordsNow((was) => {
      const now = typeof next === "function" ? next(was) : next;
      if (now) drafts.set(record.id, now);
      else drafts.delete(record.id);
      return now;
    });
  const [said, setSaid] = useState<Said>();
  const box = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(box, words, 6);
  /*
   * The ask running: the chat it went to, whose versions while it runs (and
   * a moment after, for a check's late fix) are its answer, and no other
   * chat's or schedule's. Then the restore an Undo is waiting for, by the
   * version it puts back. And the part it named, for View and its words.
   */
  const asked = useRef<{ chat: string; until?: number; request?: string; ask: number } | undefined>(undefined);
  /** Each ask or comment sent, numbered: its changes are one notice, apart from any other's. */
  const asks = useRef(0);
  const undoing = useRef<number | undefined>(undefined);
  const sentFrom = useRef<Picked | undefined>(undefined);

  useImperativeHandle(
    ref,
    () => ({
      heard: (event) => {
        if (undoing.current !== undefined && event.by?.kind === "restore" && event.by.from === undoing.current) {
          undoing.current = undefined;
          return true;
        }
        const now = asked.current;
        if (!now || event.by?.kind !== "kos" || !sameChat(event.by.chat, now.chat) || (now.until !== undefined && Date.now() > now.until)) {
          // Someone else changed it: what the bar said of an earlier change, and its Undo, no longer hold.
          setSaid((was) => (was?.state === "changed" || was?.state === "undone" ? undefined : was));
          return false;
        }
        // The part picked is named as its chip named it when picked, not by a heading KOS may just have rewritten.
        const chip = sentFrom.current?.place;
        const parts = chip && event.changed.includes(chip.path) ? [chip.label, ...event.parts.filter((_, i) => i > 0 || event.changed.length > 1)] : event.parts;
        // One ask's changes are one notice (a check's fix after its patch), its Undo back to before the ask; another ask's or comment's is a notice of its own.
        setSaid((was) =>
          was?.state === "changed" && was.ask === now.ask
            ? { ...was, parts: [...new Set([...was.parts, ...parts])], at: event.at, changes: was.changes + 1 }
            : { state: "changed", parts, askedOn: event.version - 1, at: event.at, ask: now.ask, changes: 1, ...(now.request ? { request: now.request } : {}) },
        );
        return true;
      },
      expect: (chat) => {
        sentFrom.current = undefined;
        asked.current = { chat, until: Date.now() + COMMENT_WAIT_MS, ask: ++asks.current };
        // An earlier ask's notice is not this comment's.
        setSaid((was) => (was?.state === "working" ? was : undefined));
      },
      focus: () => box.current?.focus(),
      hasDraft: () => !!box.current?.value.trim(),
      answered: () => {
        const now = asked.current;
        // A comment's window closes a moment after KOS's reply lands, as an ask's does after its answer.
        if (now && now.request === undefined) asked.current = { ...now, until: Math.min(now.until ?? Infinity, Date.now() + ASK_GRACE_MS) };
      },
    }),
    [],
  );

  const gone = picked?.place?.present === false;
  const send = (): void => {
    const text = words.trim();
    if (said?.state === "working") {
      // Said, not ignored: this one is still with KOS.
      if (text) setSaid({ ...said, nudged: true });
      return;
    }
    if (!text || gone) return;
    sentFrom.current = picked;
    setWords("");
    onPicking(false);
    const request = echo(text);
    setSaid({ state: "working", chat: chatName, request });
    const ask = ++asks.current;
    asked.current = { chat: chatId, request, ask };
    api.askArtifact(record.id, text, picked?.anchor ?? null).then(
      (res) => {
        // Heard a moment longer, then no more: a later change by the same chat is another turn's.
        if (asked.current?.ask === ask) asked.current = { chat: typeof res?.chat === "string" ? res.chat : chatId, until: Date.now() + ASK_GRACE_MS, request, ask };
        // Said only while the bar still waits on it: a change stands; after the owner's Undo, the reply is said as undone.
        const reply = String(res?.reply ?? "").trim().slice(0, REPLY_MAX) || "KOS answered in the chat.";
        setSaid((was) => (was?.state === "working" ? { state: "replied", text: reply, request } : was?.state === "undone" ? { state: "replied", text: `${reply} (undone)`, request } : was));
      },
      (err: unknown) => {
        asked.current = undefined;
        // Refused: the owner's words come back to the box, to send again.
        setWords((now) => now || text);
        setSaid({ state: "failed", text: `Not sent: ${err instanceof Error ? err.message : String(err)}` });
      },
    );
  };

  const undo = (): void => {
    if (said?.state !== "changed") return;
    const { askedOn, at } = said;
    undoing.current = askedOn;
    asked.current = undefined;
    api.pageRollback(record.id, askedOn, at).then(
      () => {
        setSaid({ state: "undone" });
        onReload();
      },
      (err: unknown) => {
        undoing.current = undefined;
        setSaid({ state: "failed", text: `Not undone: ${err instanceof Error ? err.message : String(err)}` });
      },
    );
  };
  const dismiss = (): void => {
    if (said?.state !== "working") asked.current = undefined;
    setSaid(undefined);
  };

  const request = said && "request" in said ? said.request : undefined;
  return (
    <div className="ask-bar" role="region" aria-label="Ask KOS">
      {said && (
        <div className={`ask-bar-said is-${said.state}`} role="status" aria-live="polite">
          <span className="ask-bar-said-words">
            {request && <span className="ask-bar-echo">“{request}”</span>}
            {said.state === "working" && <span>{said.nudged ? "Waiting for KOS…" : `Sent to ${said.chat}. KOS is working on it.`}</span>}
            {said.state === "changed" && (
              <span>
                KOS changed {said.parts.length ? said.parts.map(inSentence).join(", ") : "it"}
                {said.changes > 1 ? ` (${said.changes} changes)` : ""}
              </span>
            )}
            {said.state === "replied" && <span className="ask-bar-reply">{said.text}</span>}
            {said.state === "undone" && <span>Put back.</span>}
            {said.state === "failed" && <span>{said.text}</span>}
          </span>
          <span className="ask-bar-said-acts">
            {said.state === "changed" && (
              <>
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => onView(sentFrom.current, said.parts)}>
                  View
                </button>
                <button type="button" className="btn btn--sm" onClick={undo}>
                  Undo
                </button>
              </>
            )}
            {(said.state === "working" || said.state === "replied") && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={onOpenChat}>
                Open chat
              </button>
            )}
            {said.state !== "working" && (
              <button type="button" className="icon-btn ask-bar-dismiss" aria-label="Dismiss" onClick={dismiss}>
                <CloseIcon size={12} title="" />
              </button>
            )}
          </span>
        </div>
      )}
      <form
        className="ask-bar-box"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        {picked && (
          <div className="ask-bar-picked">
            <span className={`ask-bar-chip${gone ? " is-gone" : ""}`}>
              <span className="ask-bar-chip-words">{picked.place ? `${picked.place.label}${gone ? " (removed)" : ""}` : "The part picked"}</span>
              <button type="button" className="ask-bar-chip-x" aria-label="Clear the part picked" onClick={onClear}>
                <CloseIcon size={11} title="" />
              </button>
            </span>
            {gone && <span className="ask-bar-gone">No longer in it. Clear it to ask about the whole {record.artifactKind}.</span>}
          </div>
        )}
        <div className="ask-bar-row">
          <button
            type="button"
            className={`icon-btn ask-bar-pick${picking ? " is-on" : ""}`}
            aria-pressed={picking}
            aria-label={picking ? "Stop selecting" : "Select a part for KOS"}
            title={picking ? "Stop selecting (Esc)" : "Select a part for KOS"}
            onClick={() => onPicking(!picking)}
          >
            <PickIcon size={16} />
          </button>
          <textarea
            ref={box}
            className="ask-bar-input"
            rows={1}
            value={words}
            aria-label="Ask KOS"
            placeholder={picking && !picked ? "Press a part to select it" : placeholderFor(record.artifactKind, picked)}
            onChange={(e) => setWords(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              } else if (e.key === "Escape" && picking) onPicking(false);
            }}
          />
          <button type="submit" className="send" aria-label="Ask KOS" title={said?.state === "working" ? "Waiting for KOS" : "Ask KOS (Enter)"} disabled={!words.trim() || gone}>
            <SendIcon />
          </button>
        </div>
      </form>
    </div>
  );
}
