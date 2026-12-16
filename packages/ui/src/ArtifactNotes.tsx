import { CloseIcon, IconButton, When } from "@kos/kit";
import { namesKos, sameAnchor, type ArtifactKind, type PartAnchor } from "@kos/shared";
import { useCallback, useEffect, useState, type ReactElement } from "react";

import { api, type AnchorPlace, type ArtifactNote, type NoteWritten } from "./api.js";
import { ConfirmButton } from "./kit.js";
import { socket } from "./socket.js";
import type { Picked } from "./ArtifactAsk.js";

/**
 * The notes on an artifact, in a panel beside its viewer: each a thread
 * pinned to a part (by id) or to the whole of it, the owner's words and
 * KOS's replies, which the owner can answer, resolve, delete, or send to KOS
 * (Do it, or @KOS in what they write) anchored where the note is. A new note
 * is pinned to the part picked for the Ask bar, if any.
 *
 * Self-contained on purpose: its frame (head, list, rows) is its own, so it
 * can move onto the dashboard's list kit as one piece. Every word is set as
 * text. A note whose part is gone says it is on a removed part.
 */

export interface ArtifactNotesProps {
  id: string;
  kind: ArtifactKind;
  /** The part picked for KOS, which a new note is pinned to. */
  picked?: Picked;
  /** Show a note's part on the page. */
  onShow: (anchor: PartAnchor, place: AnchorPlace | undefined) => void;
  /** How many notes are open, as they change: the head's count. */
  onCount?: (open: number) => void;
  onClose: () => void;
}

/** How long a note sent to KOS shows as working with no reply from KOS: then Do it is offered again. */
const NOTE_WAIT_MS = 120_000;

const WHOLE: Record<ArtifactKind, string> = { deck: "The whole deck", doc: "The whole doc", sheet: "The whole sheet", page: "The whole page" };

/** A note's place in words: KOS's from the server, or the whole artifact. */
const placeOf = (note: ArtifactNote, kind: ArtifactKind): string => (note.anchor ? note.place?.label ?? "A part" : WHOLE[kind]);

export function ArtifactNotes({ id, kind, picked, onShow, onCount, onClose }: ArtifactNotesProps): ReactElement {
  const [notes, setNotes] = useState<ArtifactNote[]>();
  const [error, setError] = useState<string>();
  const [draft, setDraft] = useState("");
  const [showResolved, setShowResolved] = useState(false);
  const [told, setTold] = useState<string>();

  const load = useCallback((): void => {
    api.notes(id).then(
      (got) => {
        setNotes(got);
        setError(undefined);
      },
      (err: unknown) => setError(err instanceof Error ? err.message : String(err)),
    );
  }, [id]);
  useEffect(load, [load]);
  // Written, answered or resolved anywhere (KOS's reply included), and each new version, whose parts a note may be on.
  useEffect(
    () =>
      socket.watch("artifacts", {}, (m) => {
        const event = m as { type?: string; id?: string };
        if (event.id === id && (event.type === "notes" || event.type === "version")) load();
      }),
    [id, load],
  );
  const open = notes?.filter((n) => n.resolvedAt === undefined) ?? [];
  const resolved = notes?.filter((n) => n.resolvedAt !== undefined) ?? [];
  useEffect(() => onCount?.(open.length), [open.length, onCount]);

  /** A change's answer: the note as it is now, and a word when it went to KOS. */
  const wrote = (sent: { note: ArtifactNote; sent?: string; error?: string }): void => {
    setNotes((all) => (all ?? []).filter((n) => n.id !== sent.note.id).concat(sent.note).sort((a, b) => a.id - b.id));
    setTold(sent.sent ? "Sent to KOS. Its reply lands in the note." : sent.error ? `Not sent to KOS: ${sent.error}` : undefined);
  };
  const failed = (err: unknown): void => setError(err instanceof Error ? err.message : String(err));

  const add = (): void => {
    const text = draft.trim();
    if (!text) return;
    api.addNote(id, text, picked?.anchor ?? null).then((sent) => {
      setDraft("");
      wrote(sent);
    }, failed);
  };

  const shown = showResolved ? [...open, ...resolved] : open;
  return (
    <aside className="artifact-notes-panel" aria-label="Notes">
      <header className="artifact-notes-head">
        <h2>
          Notes{open.length ? <span className="artifact-notes-count">{open.length}</span> : null}
        </h2>
        <IconButton label="Close notes" onClick={onClose}>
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
        <span className="artifact-notes-on">On {picked ? picked.place?.label ?? "the part picked" : WHOLE[kind].toLowerCase()}</span>
        <textarea
          className="kos-input artifact-notes-input"
          rows={2}
          value={draft}
          aria-label="New note"
          placeholder="Add a note. Write @KOS to send it to KOS."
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
            {namesKos(draft) ? "Add and send to KOS" : "Add note"}
          </button>
        </div>
      </form>
      {told && (
        <p className="hint artifact-notes-told" role="status">
          {told}
        </p>
      )}
      {error && (
        <p className="ops-alert ops-alert--err" role="alert">
          {error}
        </p>
      )}
      {notes && !notes.length && <p className="empty-line artifact-notes-empty">No notes yet. Pick a part with Select to pin one to it.</p>}
      <ol className="artifact-notes-list">
        {shown.map((note) => (
          <NoteCard key={note.id} note={note} place={placeOf(note, kind)} active={!!picked && sameAnchor(picked.anchor, note.anchor)} onShow={onShow} onWrote={wrote} onFailed={failed} onDeleted={(gone) => setNotes((all) => all?.filter((n) => n.id !== gone))} artifact={id} />
        ))}
      </ol>
      {resolved.length > 0 && (
        <button type="button" className="btn btn--ghost btn--sm artifact-notes-resolved" aria-expanded={showResolved} onClick={() => setShowResolved((v) => !v)}>
          {showResolved ? "Hide resolved" : `Show resolved (${resolved.length})`}
        </button>
      )}
    </aside>
  );
}

function NoteCard({
  artifact,
  note,
  place,
  active,
  onShow,
  onWrote,
  onFailed,
  onDeleted,
}: {
  artifact: string;
  note: ArtifactNote;
  place: string;
  active: boolean;
  onShow: (anchor: PartAnchor, place: AnchorPlace | undefined) => void;
  onWrote: (sent: { note: ArtifactNote; sent?: string; error?: string }) => void;
  onFailed: (err: unknown) => void;
  onDeleted: (id: number) => void;
}): ReactElement {
  const [reply, setReply] = useState("");
  const done = note.resolvedAt !== undefined;
  const gone = note.place?.present === false;
  // Sent to KOS and not answered yet: how many replies KOS had then, until its next lands or a while passes.
  const fromKos = note.replies.filter((r) => r.by === "kos").length;
  const [working, setWorking] = useState<number>();
  const busy = working !== undefined && fromKos <= working;
  useEffect(() => {
    if (working === undefined) return;
    const later = setTimeout(() => setWorking(undefined), NOTE_WAIT_MS);
    return () => clearTimeout(later);
  }, [working]);
  const wrote = (sent: NoteWritten): void => {
    if (sent.sent) setWorking(fromKos);
    onWrote(sent);
  };
  const send = (): void => {
    const text = reply.trim();
    if (!text) return;
    api.replyNote(artifact, note.id, text).then((sent) => {
      setReply("");
      wrote(sent);
    }, onFailed);
  };
  return (
    <li className={`artifact-note${done ? " is-resolved" : ""}${active ? " is-active" : ""}`}>
      <div className="artifact-note-head">
        {note.anchor && !gone ? (
          <button type="button" className="artifact-note-place" title="Show it on the page" onClick={() => onShow(note.anchor!, note.place)}>
            {place}
          </button>
        ) : (
          <span className="artifact-note-place is-static">{gone ? "On a removed part" : place}</span>
        )}
        {done && <span className="artifact-note-flag">Resolved</span>}
      </div>
      <ul className="artifact-note-thread">
        {note.replies.map((r) => (
          <li key={r.id} className={`artifact-note-reply is-${r.by}`}>
            <span className="artifact-note-who">
              <b>{r.by === "kos" ? "KOS" : "You"}</b> <When at={r.at} />
              {r.tainted && <span className="artifact-note-taint" title="KOS wrote this after reading text you did not write">after reading outside text</span>}
            </span>
            <p className="artifact-note-text">{r.text}</p>
          </li>
        ))}
      </ul>
      {!done && (
        <form
          className="artifact-note-answer"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <input className="kos-input" value={reply} aria-label={`Reply to the note on ${place}`} placeholder="Reply, or @KOS" onChange={(e) => setReply(e.target.value)} />
          {reply.trim() ? (
            <button type="submit" className="btn btn--sm">
              Reply
            </button>
          ) : (
            <button type="button" className="btn btn--sm btn--primary" title={busy ? "KOS is working on this note" : "Send this note to KOS, pinned where it is"} disabled={busy} onClick={() => api.askNote(artifact, note.id).then(wrote, onFailed)}>
              {busy ? "Working" : "Do it"}
            </button>
          )}
        </form>
      )}
      <div className="artifact-note-acts">
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => api.resolveNote(artifact, note.id, !done).then(onWrote, onFailed)}>
          {done ? "Reopen" : "Resolve"}
        </button>
        <ConfirmButton
          label="Delete"
          text="Delete this note and its replies?"
          className="btn btn--ghost btn--sm"
          onConfirm={() => api.deleteNote(artifact, note.id).then(() => onDeleted(note.id), onFailed)}
        />
      </div>
    </li>
  );
}
