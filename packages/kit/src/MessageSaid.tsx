import type { ReactElement, ReactNode } from "react";

import { MESSAGE_WORDS, messageRow, type MessageState } from "@kos/shared";

export interface MessageWordProps {
  state: MessageState;
  /** Takes the words back into the box, out of the thread. */
  onEdit?: () => void;
  onRetry?: () => void;
  /** KOS is out of reach: Retry waits for it. */
  down?: boolean;
  /** What else stands on the word's line: a waiting message's own buttons. */
  children?: ReactNode;
}

/**
 * The one word under a message the owner sent, on the dashboard and in KOS
 * for Chrome, as `MessageWord` draws it in KOS for Mac and KOS for iPhone.
 * What it says in each state is `messageRow`'s, held to
 * packages/shared/fixtures/chatpieces.json.
 */
export function MessageWord({ state, onEdit, onRetry, down = false, children }: MessageWordProps): ReactElement | null {
  const { word, again } = messageRow(state);
  if (!word) return null;
  return (
    <div className="msg-word" data-state={state}>
      <span role={again ? "alert" : "status"}>{word}</span>
      {again && (
        <>
          <button type="button" className="msg-word-btn" onClick={onEdit}>
            {MESSAGE_WORDS.edit}
          </button>
          <button type="button" className="msg-word-btn" onClick={onRetry} disabled={down}>
            {MESSAGE_WORDS.retry}
          </button>
        </>
      )}
      {children}
    </div>
  );
}

/** One quiet line over the message box, gone as the owner types: that the words are back in it, or what KOS said of an error. `lost`, in the danger tone, only where words are gone. */
export function BoxLine({ children, lost = false }: { children: string; lost?: boolean }): ReactElement {
  return (
    <p className="box-line" role="alert" data-lost={lost || undefined}>
      {children}
    </p>
  );
}
