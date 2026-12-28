import { memo, useEffect, useState, useSyncExternalStore, type ReactElement } from "react";

import { clockWords, type MessageMenuState } from "@kos/shared";
import { type BlockActions, Fold, type FoldRule, holdWords, MessageMark, type MessageMenuWays, MessageTime, QuoteLine, Timed, turnWords } from "@kos/kit";

import type { ChatEvent } from "./api.js";
import { AttachmentStrip } from "./AttachmentStrip.js";
import { ChatWords } from "./ChatWords.js";
import { MentionedFiles } from "./MentionedFiles.js";
import { OriginLine } from "./OriginLine.js";

/** A message sent before ones above it, answered after them: its turn waited (on an approval, say) while they went through. */
export function answeredLate(at: number | undefined, before: number | undefined): boolean {
  return at !== undefined && before !== undefined && at < before;
}

/**
 * When the owner's own message folds (kit `Fold`). At a desk a bubble line
 * holds about 90 characters, so 800 characters is some nine lines and the
 * fold shows eight; a phone's line holds about 35, so its line count comes
 * first. KOS's replies never fold.
 */
export const OWNER_FOLD: Readonly<Record<"desk" | "phone", FoldRule>> = {
  desk: { lines: 8, pastLines: 12, pastChars: 800 },
  phone: { lines: 6, pastLines: 9, pastChars: 600 },
};
const PHONE = "(max-width: 640px)";

function phoneWidth(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(PHONE).matches;
}
function onWidth(change: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => undefined;
  const mq = window.matchMedia(PHONE);
  mq.addEventListener("change", change);
  return () => mq.removeEventListener("change", change);
}

/** The owner's long messages opened in this page, kept while it is open so a message drawn again stays open. */
const opened = new Set<string>();

/** The owner's words, folded when long; opened by a search that found them, or by the owner, and kept open. */
function OwnerWords({ text, at, found, children }: { text: string; at?: number; found: boolean; children: ReactElement }): ReactElement {
  const rule = OWNER_FOLD[useSyncExternalStore(onWidth, phoneWidth, () => false) ? "phone" : "desk"];
  const key = `${at ?? ""}:${text}`;
  const [open, setOpen] = useState(() => found || opened.has(key));
  // A search opens it where it found it, as the owner's own press would, and it can be folded again.
  useEffect(() => {
    if (found) setOpen(true);
  }, [found]);
  return (
    <Fold
      rule={rule}
      chars={text.length}
      what="your message"
      open={open}
      onOpen={(next) => {
        if (next) opened.add(key);
        else opened.delete(key);
        setOpen(next);
      }}
    >
      {children}
    </Fold>
  );
}

/**
 * One message in the thread: the owner's bubble, KOS's words or a note,
 * where it came from, and what came with it. Nothing stands under it at
 * rest: a finger's hold on its words opens its menu, and under a pointer or
 * the keyboard its mark and its time show in room there is already, the
 * owner's left of their bubble, KOS's under its words, a note's time after it
 * (kit `MessageMenu`).
 */
export const MessageTurn = memo(function MessageTurn({
  event: e,
  id,
  state,
  own = false,
  changed = false,
  replaced = false,
  held = false,
  opened = false,
  ways,
  actions,
  linkFor,
  found = false,
  lateAfter,
  word,
}: {
  event: Extract<ChatEvent, { kind: "message" }>;
  /** What the thread's menus know it by. */
  id: string;
  /** What its menu holds, as `messageMenu` takes it. */
  state: MessageMenuState;
  own?: boolean;
  changed?: boolean;
  /** An edit in the box stands to replace it. */
  replaced?: boolean;
  /** A finger holds its menu open; its mark's is open. */
  held?: boolean;
  opened?: boolean;
  ways: MessageMenuWays;
  /** What a typed block in KOS's words may do here. */
  actions: BlockActions;
  linkFor: Parameters<typeof OriginLine>[0]["linkFor"];
  /** The message a search opened the chat at: lit where it sits. */
  found?: boolean;
  /** When the message above it was said, to tell one sent earlier and answered late. */
  lateAfter?: number;
  /** What became of it (kit `MessageWord`), under it. */
  word?: ReactElement;
}): ReactElement {
  const words = turnWords(e.role, e.at, e.text, e.attachments);
  const bubble = e.text && (
    <div className={`bubble bubble--${e.role}${found ? " is-found" : ""}`} {...(e.role === "system" ? {} : holdWords(id, e.role === "you" ? "owner" : "kos", held))}>
      {e.quote && <QuoteLine text={e.quote.text} from={e.quote.from} />}
      {e.role === "you" ? (
        <OwnerWords text={e.text} {...(e.at ? { at: e.at } : {})} found={found}>
          <ChatWords role={e.role} text={e.text} actions={actions} />
        </OwnerWords>
      ) : (
        <ChatWords role={e.role} text={e.text} actions={actions} />
      )}
    </div>
  );
  const time = e.at ? <MessageTime at={e.at} /> : null;
  const files = e.attachments?.length ? <AttachmentStrip items={e.attachments} /> : null;
  // Files alone are held, and have their mark, as words do.
  const alone = !e.text && e.role === "you" && files !== null;
  const mark = (e.text || alone) && e.role !== "system" ? <MessageMark id={id} message={{ state, own, changed, replaced, wordless: alone, of: words.of }} opened={opened} ways={ways} /> : null;
  return (
    <Timed className={`turn turn--${e.role}`} label={words.label}>
      {(bubble || alone) && e.role !== "kos" ? (
        <div className="turn-said">
          {bubble || (
            <div className="turn-files" {...holdWords(id, "owner", held, true)}>
              {files}
            </div>
          )}
          {e.role === "you" ? (
            <div className="turn-side">
              {time}
              {mark}
            </div>
          ) : (
            time
          )}
        </div>
      ) : (
        bubble
      )}
      {e.role === "you" && answeredLate(e.at, lateAfter) && (
        <span className="turn-late">Sent {clockWords(e.at!)}, before the messages above; answered after them.</span>
      )}
      {e.origin && <OriginLine origin={e.origin} {...(linkFor ? { linkFor } : {})} />}
      {/* Outside the bubble, under it: an attachment is a thing that came
          with the message, not part of the sentence. The files the message
          mentions sit there too, for the same reason. */}
      {!alone && files}
      {e.text && e.role !== "system" && <MentionedFiles text={e.text} />}
      {word}
      {e.role === "kos" && mark && (
        <div className="turn-foot">
          {mark}
          {time}
        </div>
      )}
    </Timed>
  );
});
