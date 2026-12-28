import { useRef, useState, type ReactElement } from "react";

import { CheckIcon, CopyIcon, EditIcon, ForkIcon, IconButton, MessageTime, RetryIcon, toast, UndoIcon, useAutoGrow } from "@kos/kit";

/**
 * What you can do with a message you sent, or one you got back.
 *
 * Shown on hover so a thread reads as a conversation rather than a toolbar per
 * line. Retry, edit and fork are the same operation underneath: rewind to this
 * point and run again, either in place or into a copy.
 */

export interface MessageActionProps {
  text: string;
  /** What the buttons act on, in their names: "KOS's reply, 6:52 PM". */
  of: string;
  /** Absent on an assistant turn, which can only be copied. */
  onEdit?: (next: string) => void;
  onRetry?: () => void;
  onFork?: () => void;
  /** On KOS's last reply of a turn that changed something: opens the turn's undo sheet. */
  onUndo?: () => void;
  busy?: boolean;
  /** When the message was said: KOS's ends the row; the owner's shows here only where their bubble leaves no room beside it (styles.css). */
  at?: number;
}

export function MessageActions({
  text,
  of,
  onEdit,
  onRetry,
  onFork,
  onUndo,
  busy,
  at,
}: MessageActionProps): ReactElement {
  const [copied, setCopied] = useState(false);

  // Said as well as shown: a tick alone on a phone, where the pointer is not over it, read as nothing happening.
  const copy = (): void => {
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(true);
        toast(`Copied ${of.replace(/ “.*$|,[^,]*$/, "")}`);
        window.setTimeout(() => setCopied(false), 1200);
      })
      .catch(() => toast.error("Could not copy", { description: "This browser did not allow it" }));
  };

  return (
    <div className="acts">
      <IconButton label={copied ? `Copied ${of}` : `Copy ${of}`} title={copied ? "Copied" : "Copy"} onClick={copy}>
        {copied ? <CheckIcon /> : <CopyIcon />}
      </IconButton>
      {onEdit && (
        <IconButton label={`Edit ${of}`} title="Edit" disabled={busy} onClick={() => onEdit(text)}>
          <EditIcon />
        </IconButton>
      )}
      {onRetry && (
        <IconButton label={`Retry ${of}`} title="Retry" disabled={busy} onClick={onRetry}>
          <RetryIcon />
        </IconButton>
      )}
      {onFork && (
        <IconButton label={`Fork from ${of}`} title="Fork" disabled={busy} onClick={onFork}>
          <ForkIcon />
        </IconButton>
      )}
      {onUndo && (
        <IconButton label={`Undo the turn that ended with ${of}`} title="Undo this turn" disabled={busy} onClick={onUndo}>
          <UndoIcon />
        </IconButton>
      )}
      {at ? <MessageTime at={at} /> : null}
    </div>
  );
}

/** The most lines the editor grows to before it scrolls. */
const EDIT_ROWS = 12;

/** The inline editor a message turns into while being changed. */
export function MessageEditor({
  initial,
  onText,
  onCancel,
  onSubmit,
}: {
  initial: string;
  /** Told each change: what is typed outlives this editor. */
  onText: (text: string) => void;
  onCancel: () => void;
  onSubmit: (text: string) => void;
}): ReactElement {
  const [text, setText] = useState(initial);
  // As tall as its words, wrapped lines too, up to twelve lines: on a phone a long message was one line in a box of two.
  const area = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(area, text, EDIT_ROWS);
  return (
    <div className="edit">
      <textarea
        ref={area}
        className="edit-area"
        value={text}
        autoFocus
        rows={2}
        onChange={(e) => {
          setText(e.target.value);
          onText(e.target.value);
        }}
      />
      <div className="edit-bar">
        <button
          type="button"
          className="btn btn--primary"
          disabled={text.trim() === ""}
          onClick={() => onSubmit(text)}
        >
          Send
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <span className="hint">Replaces this message and everything after it.</span>
      </div>
    </div>
  );
}
