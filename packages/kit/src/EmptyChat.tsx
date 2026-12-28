import type { ReactElement, Ref } from "react";
import { AnimatePresence, m, useIsPresent } from "motion/react";

import { CHAT_EMPTY_LOOK, chatEmpty, KOS_SEED, type ChatLink } from "@kos/shared";

import { Face, type FaceProps } from "./Face.js";
import { ease } from "./motion.js";

export interface EmptyChatProps {
  link: ChatLink;
  /** A header or a bar on the same screen says why KOS cannot be asked: it is not said again here. */
  said?: boolean;
  /** What may be asked here (`CHAT_ASKS`), each sent as it reads; none where the chat is not KOS's to be asked anything in. */
  asks: readonly string[];
  onAsk: (words: string) => void;
  /** Whose face it is, when it is not KOS's (a blob's chat). */
  seed?: string | undefined;
  face?: Pick<FaceProps, "look" | "drawing">;
  /** The face where KOS can be asked and is at something. */
  mood?: FaceProps["mood"] | undefined;
  /** For an `AnimatePresence` it leaves by. */
  ref?: Ref<HTMLDivElement>;
}

/**
 * A chat with nothing in it, the same on every surface: the face and the
 * things to ask, no sentence. Where KOS cannot be asked the face sleeps, and
 * the reason stands where they were if nothing else says it. What it shows on each link is
 * `chatEmpty`'s, held to packages/shared/fixtures/chatpieces.json.
 */
export function EmptyChat({ link, said = false, asks, onAsk, seed, face, mood, ref }: EmptyChatProps): ReactElement {
  const row = chatEmpty(link, said);
  // Left behind by a chat with words in it, it fades, and takes no press.
  const here = useIsPresent();
  const offered = row.asks && asks.length > 0;
  return (
    <m.div ref={ref} className="chat-empty" inert={!here} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={ease}>
      <Face seed={seed ?? KOS_SEED} size={CHAT_EMPTY_LOOK.face} mood={row.asks ? (mood ?? row.face) : row.face} {...face} label="" />
      <AnimatePresence initial={false} mode="popLayout">
        {row.line !== null && (
          <m.p key={row.line} className="chat-empty-line" data-tone={row.tone} role="status" {...swap}>
            {row.line}
          </m.p>
        )}
        {offered && <Asks key="asks" asks={asks} onAsk={onAsk} />}
      </AnimatePresence>
    </m.div>
  );
}

const swap = { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: ease };

function Asks({ asks, onAsk, ref }: Pick<EmptyChatProps, "asks" | "onAsk"> & { ref?: Ref<HTMLDivElement> }): ReactElement {
  // On its way out it takes no press: the chat it was offered in has what it asked, or cannot be asked.
  const here = useIsPresent();
  return (
    <m.div ref={ref} className="chat-empty-asks" inert={!here} {...swap}>
      {asks.map((words) => (
        <button key={words} type="button" className="chat-empty-ask" onClick={() => onAsk(words)}>
          {words}
        </button>
      ))}
    </m.div>
  );
}
