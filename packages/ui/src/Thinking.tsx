import { useState, type ReactElement } from "react";

import { ChevronDown, ChevronRight } from "@kos/kit";

const linesOf = (text: string): string[] => text.trim().split("\n").filter((l) => l.trim() !== "").map((l) => l.replace(/\*\*/g, ""));

/** A thought's first line, for the row it is opened from. */
export const thoughtPeek = (text: string): string => linesOf(text)[0]?.trim() ?? "";

/** The whole of a thought. */
export function ThoughtLines({ text }: { text: string }): ReactElement {
  return (
    <div className="thinking-body">
      {linesOf(text).map((line, i) => (
        <p key={i}>{line}</p>
      ))}
    </div>
  );
}

/**
 * What the model worked out before answering, kept in the transcript.
 *
 * Collapsed by default, because the answer is what you came for, and readable
 * afterwards, because when an agent does something surprising the reasoning is
 * the only place the why is written down. Live streaming shows the current
 * line; this is the whole of it, kept.
 */
export function Thinking({ text }: { text: string }): ReactElement {
  const [open, setOpen] = useState(false);

  return (
    <div className={`thinking ${open ? "is-open" : ""}`}>
      <button
        type="button"
        className="thinking-head"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="thinking-caret">{open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}</span>
        <span className="thinking-label">Thought</span>
        {!open && <span className="thinking-peek">{thoughtPeek(text)}</span>}
      </button>
      {open && <ThoughtLines text={text} />}
    </div>
  );
}
