import { CloseIcon, fromFoot, IconButton, openLayer, spring, useAutoGrow, useSheetDrag, useRaise, useSheetMode, When } from "@kos/kit";
import { namesKos, sameAnchor, type ArtifactKind, type PartAnchor } from "@kos/shared";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { m, useIsPresent } from "motion/react";

import { api, type AnchorPlace, type ArtifactNote, type NoteWritten } from "./api.js";
import { useBackCloses } from "./backcloses.js";
import { ConfirmButton } from "./kit.js";
import { socket } from "./socket.js";
import type { Picked } from "./ArtifactAsk.js";

/**
 * The comments on an artifact, in a panel beside its viewer: each a thread
 * pinned to a part (by id) or to the whole of it, the owner's words and
 * KOS's replies, which the owner can answer, resolve, delete, or send to KOS
 * (Do it, or @KOS in what they write) anchored where the comment is. A new
 * comment is pinned to the part picked for the Ask bar, if any. Kept as
 * "notes" in the code and the routes; called comments on screen, apart from
 * a deck's speaker notes or a page's own Notes.
 *
 * Self-contained on purpose: its frame (head, list, rows) is its own, so it
 * can move onto the dashboard's list kit as one piece. Every word is set as
 * text. A comment whose part is gone keeps its part's name, marked removed.
 */

export interface ArtifactNotesProps {
  id: string;
  kind: ArtifactKind;
  /** The part picked for KOS, which a new comment is pinned to. */
  picked?: Picked;
  /** Show a comment's part on the page. */
  onShow: (anchor: PartAnchor, place: AnchorPlace | undefined) => void;
  /** A comment went to KOS, in this chat: its change is said in the Ask bar. */
  onSent?: (chat: string) => void;
  /** KOS replied in a comment it was sent: its turn is over. */
  onAnswered?: () => void;
  /** Go to the chat that owns the artifact. */
  onOpenChat?: () => void;
  /** How many comments are open, as they change: the head's count. */
  onCount?: (open: number) => void;
  onClose: () => void;
}

/** How long a comment sent to KOS shows as working with no reply from KOS, before it says so. */
export const NOTE_WAIT_MS = 120_000;

const WHOLE: Record<ArtifactKind, string> = { deck: "the whole deck", doc: "the whole doc", sheet: "the whole sheet", page: "the whole page" };
const sentence = (s: string): string => s[0]!.toUpperCase() + s.slice(1);

/** A comment's place in words: KOS's from the server (its name kept when the part is gone), or the whole artifact. */
const placeOf = (note: ArtifactNote, kind: ArtifactKind): string => (note.anchor ? `${note.place?.label ?? note.label ?? "A part"}${note.place?.present === false ? " (removed)" : ""}` : sentence(WHOLE[kind]));

/** Waiting on KOS for a comment: how many replies KOS had when it was sent, and when. */
interface Waiting {
  from: number;
  at: number;
}

export function ArtifactNotes({ id, kind, picked, onShow, onSent, onAnswered, onOpenChat, onCount, onClose }: ArtifactNotesProps): ReactElement {
  const [notes, setNotes] = useState<ArtifactNote[]>();
  const [error, setError] = useState<string>();
  const [draft, setDraft] = useState("");
  // The new comment's box grows with its words, as the chat's does, rather than offering a grip to drag.
  const draftBox = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(draftBox, draft, 8);
  const [showResolved, setShowResolved] = useState(false);
  const [waiting, setWaiting] = useState<Record<number, Waiting>>({});
  /** Comments KOS has not answered in NOTE_WAIT_MS: said so, and no longer timed. */
  const [late, setLate] = useState<ReadonlyMap<number, number>>(new Map());

  // On a phone the panel is a sheet from the foot, as every phone's sheet: over the page, which holds still under it (a layer), shut by Back and by a finger pulling it down.
  const panel = useRef<HTMLElement>(null);
  const sheet = useSheetMode();
  // Shut, it is drawn a moment longer as it goes back down, and is over nothing by then.
  const over = useIsPresent() && sheet;
  useEffect(() => (over ? openLayer(() => panel.current).close : undefined), [over]);
  useRaise(panel, over, sheet);
  useBackCloses(over, onClose);
  useSheetDrag(panel, over, onClose);

  const load = useCallback((): void => {
    api
      .notes(id)
      .then((got) => {
        // An answer that is no list is no comments.
        setNotes(Array.isArray(got) ? got : []);
        setError(undefined);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, [id]);
  useEffect(load, [load]);
  // Written, answered or resolved anywhere (KOS's reply included), and each new version, whose parts a comment may be on.
  useEffect(
    () =>
      socket.watch("artifacts", {}, (m) => {
        const event = m as { type?: string; id?: string };
        if (event.id === id && (event.type === "notes" || event.type === "version")) load();
      }),
    [id, load],
  );
  // A comment KOS answered waits no more, nor stays late.
  useEffect(() => {
    if (!notes) return;
    const answered = (id: number, from: number): boolean => (notes.find((n) => n.id === id)?.replies.filter((r) => r.by === "kos").length ?? 0) > from;
    const now = Object.entries(waiting);
    const kept = Object.fromEntries(now.filter(([id, at]) => !answered(Number(id), at.from)));
    if (Object.keys(kept).length === now.length) return;
    setWaiting(kept);
    onAnswered?.();
  }, [notes]);
  // One timer for the earliest still waiting: when it runs out, that comment is late and leaves the timed set; none waiting, no timer.
  useEffect(() => {
    const ids = Object.keys(waiting).map(Number);
    if (!ids.length) return;
    const first = Math.min(...ids.map((id) => waiting[id]!.at));
    const timer = setTimeout(() => {
      const due = ids.filter((id) => Date.now() - waiting[id]!.at >= NOTE_WAIT_MS);
      setLate((l) => new Map([...l, ...due.map((id) => [id, waiting[id]!.from] as const)]));
      setWaiting((w) => Object.fromEntries(Object.entries(w).filter(([id]) => !due.includes(Number(id)))));
    }, Math.max(0, first + NOTE_WAIT_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [waiting]);
  const open = notes?.filter((n) => n.resolvedAt === undefined) ?? [];
  const resolved = notes?.filter((n) => n.resolvedAt !== undefined) ?? [];
  useEffect(() => onCount?.(open.length), [open.length, onCount]);

  /** A change's answer: the comment as it is now; when it went to KOS, it waits for KOS's reply. */
  const wrote = (sent: NoteWritten): void => {
    setNotes((all) => (all ?? []).filter((n) => n.id !== sent.note.id).concat(sent.note).sort((a, b) => a.id - b.id));
    if (sent.sent) {
      setWaiting((w) => ({ ...w, [sent.note.id]: { from: sent.note.replies.filter((r) => r.by === "kos").length, at: Date.now() } }));
      setLate((l) => (l.has(sent.note.id) ? new Map([...l].filter(([x]) => x !== sent.note.id)) : l));
      onSent?.(sent.sent);
    }
    if (sent.error) setError(`Not sent to KOS: ${sent.error}`);
  };
  const failed = (err: unknown): void => setError(err instanceof Error ? err.message : String(err));

  const add = (): void => {
    const text = draft.trim();
    if (!text) return;
    api
      .addNote(id, text, picked?.anchor ?? null)
      .then((sent) => {
        setDraft("");
        wrote(sent);
      })
      .catch(failed);
  };

  const shown = showResolved ? [...open, ...resolved] : open;
  return (
    <m.aside ref={panel} className={sheet ? "artifact-notes-panel kos-sheet" : "artifact-notes-panel"} aria-label="Comments" {...(sheet ? { variants: fromFoot, initial: "hidden", animate: "show", exit: "hidden", transition: spring } : {})}>
      <header className="artifact-notes-head">
        <h2>
          Comments{open.length ? <span className="artifact-notes-count">{open.length}</span> : null}
        </h2>
        <IconButton label="Close comments" onClick={onClose}>
          <CloseIcon title="" />
        </IconButton>
      </header>
      <form
        className="artifact-notes-new"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <span className="artifact-notes-on">On {picked ? picked.place?.label ?? "the part picked" : WHOLE[kind]}</span>
        <textarea
          ref={draftBox}
          className="kos-input artifact-notes-input"
          rows={2}
          value={draft}
          aria-label="New comment"
          placeholder="Comment, or @KOS to send it to KOS"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              add();
            }
          }}
        />
        <div className="artifact-notes-new-acts">
          <button type="submit" className="btn btn--sm btn--primary" disabled={!draft.trim()}>
            {namesKos(draft) ? "Add and send to KOS" : "Add comment"}
          </button>
        </div>
      </form>
      {error && (
        <p className="ops-alert ops-alert--err" role="alert">
          {error}
        </p>
      )}
      {notes && !notes.length && (
        <p className="empty-line artifact-notes-empty">No comments yet.</p>
      )}
      <ol className="artifact-notes-list">
        {shown.map((note) => {
          const w = waiting[note.id];
          const kosNow = note.replies.filter((r) => r.by === "kos").length;
          // KOS answered: it no longer waits.
          const lateFrom = late.get(note.id);
          const state = w && kosNow <= w.from ? "working" : lateFrom !== undefined && kosNow <= lateFrom ? "late" : undefined;
          return (
            <NoteCard
              key={note.id}
              note={note}
              place={placeOf(note, kind)}
              active={!!picked && sameAnchor(picked.anchor, note.anchor)}
              waiting={state}
              onShow={onShow}
              onWrote={wrote}
              onFailed={failed}
              {...(onOpenChat ? { onOpenChat } : {})}
              onDeleted={(gone) => setNotes((all) => all?.filter((n) => n.id !== gone))}
              artifact={id}
            />
          );
        })}
      </ol>
      {resolved.length > 0 && (
        <button type="button" className="btn btn--ghost btn--sm artifact-notes-resolved" aria-expanded={showResolved} onClick={() => setShowResolved((v) => !v)}>
          {showResolved ? "Hide resolved" : `Show resolved (${resolved.length})`}
        </button>
      )}
    </m.aside>
  );
}

function NoteCard({
  artifact,
  note,
  place,
  active,
  waiting,
  onShow,
  onWrote,
  onFailed,
  onOpenChat,
  onDeleted,
}: {
  artifact: string;
  note: ArtifactNote;
  place: string;
  active: boolean;
  /** Sent to KOS and not answered: working on it, or for longer than it should be. */
  waiting: "working" | "late" | undefined;
  onShow: (anchor: PartAnchor, place: AnchorPlace | undefined) => void;
  onWrote: (sent: NoteWritten) => void;
  onFailed: (err: unknown) => void;
  onOpenChat?: () => void;
  onDeleted: (id: number) => void;
}): ReactElement {
  const [reply, setReply] = useState("");
  const done = note.resolvedAt !== undefined;
  const gone = note.place?.present === false;
  const answered = note.replies.some((r) => r.by === "kos");
  const send = (): void => {
    const text = reply.trim();
    if (!text) return;
    api
      .replyNote(artifact, note.id, text)
      .then((sent) => {
        setReply("");
        onWrote(sent);
      })
      .catch(onFailed);
  };
  return (
    <li className={`artifact-note${done ? " is-resolved" : ""}${active ? " is-active" : ""}`}>
      <div className="artifact-note-head">
        {note.anchor && !gone ? (
          <button type="button" className="artifact-note-place" title="Show it on the page" onClick={() => onShow(note.anchor!, note.place)}>
            {place}
          </button>
        ) : (
          <span className="artifact-note-place is-static">{place}</span>
        )}
        {done && <span className="artifact-note-flag">Resolved</span>}
      </div>
      <ul className="artifact-note-thread">
        {note.replies.map((r) =>
          r.by === "asked" ? (
            <li key={r.id} className="artifact-note-reply is-asked">
              <span className="artifact-note-who">
                {r.text} <When at={r.at} />
              </span>
            </li>
          ) : (
            <li key={r.id} className={`artifact-note-reply is-${r.by}`}>
              <span className="artifact-note-who">
                <b>{r.by === "kos" ? "KOS" : "You"}</b> <When at={r.at} />
                {r.version !== undefined && <span className="artifact-note-version">version {r.version}{r.undone ? " (undone)" : ""}</span>}
                {r.tainted && (
                  <span
                    className={`artifact-note-taint${r.tainted === "other" ? " is-other" : ""}`}
                    title={r.tainted === "other" ? "KOS had read text from outside (a page, mail, an upload or another file) while writing this" : "KOS had read only artifacts while writing this; an artifact may hold outside text an earlier turn put there. A mark only: what KOS may do is held the same either way."}
                  >
                    read outside text
                  </span>
                )}
              </span>
              <p className="artifact-note-text">{r.text}</p>
            </li>
          ),
        )}
      </ul>
      {waiting && (
        <p className="artifact-note-waiting" role="status">
          {waiting === "working" ? "KOS is working on this." : "No reply from KOS yet."}
          {waiting === "late" && onOpenChat && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={onOpenChat}>
              Open chat
            </button>
          )}
        </p>
      )}
      {!done && (
        <form
          className="artifact-note-answer"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <input className="kos-input" value={reply} aria-label={`Reply to the comment on ${place}`} placeholder="Reply, or @KOS" onChange={(e) => setReply(e.target.value)} />
          {reply.trim() ? (
            <button type="submit" className="btn btn--sm">
              Reply
            </button>
          ) : (
            <button
              type="button"
              className={`btn btn--sm${answered ? "" : " btn--primary"}`}
              title={waiting === "working" ? "KOS is working on this comment" : "Send this comment to KOS, pinned where it is"}
              disabled={waiting === "working"}
              onClick={() => api.askNote(artifact, note.id).then(onWrote).catch(onFailed)}
            >
              {waiting === "working" ? "Working" : "Do it"}
            </button>
          )}
        </form>
      )}
      <div className="artifact-note-acts">
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => api.resolveNote(artifact, note.id, !done).then(onWrote).catch(onFailed)}>
          {done ? "Reopen" : "Resolve"}
        </button>
        <ConfirmButton
          label="Delete"
          text="Delete this comment and its replies?"
          className="btn btn--ghost btn--sm"
          onConfirm={() => api.deleteNote(artifact, note.id).then(() => onDeleted(note.id)).catch(onFailed)}
        />
      </div>
    </li>
  );
}
