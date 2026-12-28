import { useRef, useState, type ReactElement, type ReactNode, type Ref } from "react";
import { AnimatePresence, m } from "motion/react";

import { CHAT_HEAD_LOOK, CHAT_HEAD_WORDS, chatHead, KOS_SEED, type ChatHeadState } from "@kos/shared";

import { Face, type FaceProps } from "./Face.js";
import { HoldMore, type HeldMenu } from "./HeldMenu.js";
import { ChevronDown, GlobeIcon, HandIcon } from "./icons.js";
import { IconButton, type IconButtonProps } from "./kit.js";
import { ease, spring } from "./motion.js";
import { Menu } from "./Menu.js";

export interface ChatHeadProps {
  state: ChatHeadState;
  /** The chat's name, whole, on a line of its own. */
  name: string;
  /** Whose face leads it, when it is not KOS's (a blob's chat). */
  seed?: string | undefined;
  face?: Pick<FaceProps, "look" | "drawing">;
  /** Before the face: a phone's menu, or a back. */
  lead?: ReactNode;
  /** In place of "KOS" on line one: which KOS, where there are several. It is given what line one says, and its tone. */
  who?: (line: string, tone: string) => ReactNode;
  /** The chats, opened from the name; left out, the name opens nothing. */
  chats?: { open: boolean; toggle: () => void; ref?: Ref<HTMLButtonElement> };
  /** Brings what waits on the owner into sight. */
  onWaiting?: () => void;
  /** Trusts the chat again. */
  onTrust?: () => void;
  /** The chat's own verbs: a long press on the name. */
  held?: { id: string; menu: HeldMenu };
  /** The buttons at its end (`ChatHeadButton`). */
  children?: ReactNode;
}

/** The header's first line, for what it says to describe: the message box, while KOS cannot be reached. */
export const CHAT_LINE_ID = "kos-chat-line";

/** A button at the header's end: a finger's box round a small mark. */
export const ChatHeadButton = ({ className, ...rest }: IconButtonProps): ReactElement => <IconButton {...rest} className={["chat-head-btn", className].filter(Boolean).join(" ")} />;

/** Brings the first card waiting on the owner in a thread to its middle, the focus with it; with none here (it waits somewhere else), the thread's end, where what it waits for is said. */
export function showWaiting(thread: ParentNode | null): void {
  const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const card = thread?.querySelector<HTMLElement>(".kos-ask, .ask-card");
  (card ?? thread?.lastElementChild)?.scrollIntoView({ block: card ? "center" : "end", behavior: calm ? "auto" : "smooth" });
  if (!card) return;
  card.tabIndex = -1;
  card.focus({ preventScroll: true });
}

/** What a line changes to fades in where it stood. */
const swap = { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: ease };
const mark = { initial: { opacity: 0, scale: 0.6 }, animate: { opacity: 1, scale: 1 }, exit: { opacity: 0, scale: 0.6 }, transition: spring };

/**
 * A chat's header, one bar for the dashboard on a phone and KOS for Chrome,
 * as `ChatHeadBar` draws it in KOS for Mac and KOS for iPhone: KOS's face;
 * who is on the other end, or why they are not, with what waits on the owner
 * and whether the chat read outside text as amber marks beside it; and the
 * chat's name under that, which opens the chats. What it says in each state
 * is `chatHead`'s, held to packages/shared/fixtures/chatpieces.json.
 */
export function ChatHead({ state, name, seed, face, lead, who, chats, onWaiting, onTrust, held, children }: ChatHeadProps): ReactElement {
  const row = chatHead(state);
  const marks = useRef<HTMLButtonElement>(null);
  /** The marks' menu stands under all of it, the chat's name still in sight. */
  const whole = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [menu, setMenu] = useState(false);
  const waiting = row.hand > 0 ? `${row.hand} ${CHAT_HEAD_WORDS.waiting}` : "";
  const under = row.under ?? name;
  const opens = chats && row.under === null;
  const trust = (): void => {
    onTrust?.();
    // The mark it was pressed from goes with what it marked.
    title.current?.focus({ preventScroll: true });
  };
  return (
    <header className="chat-head" data-heads="">
      {lead}
      <div ref={whole} className="chat-head-who" {...(held ? { ...held.menu.area, "data-hold-id": held.id, "data-hold-under": "" } : {})}>
        {opens && <button ref={chats.ref} type="button" className="chat-head-open" aria-label={`Chats, ${under}`} aria-expanded={chats.open} onClick={chats.toggle} />}
        <Face seed={seed ?? KOS_SEED} size={CHAT_HEAD_LOOK.face} mood={row.face} {...face} label="" bang={row.hand === 0} />
        <div className="chat-head-words">
          <div id={CHAT_LINE_ID} className="chat-head-line">
            {who ? (
              who(row.line, row.tone)
            ) : (
              <AnimatePresence initial={false} mode="popLayout">
                <m.span key={row.line} className="chat-head-kos" data-tone={row.tone} {...swap}>
                  {row.line}
                </m.span>
              </AnimatePresence>
            )}
            <AnimatePresence initial={false}>
              {(waiting || row.globe) && (
                <m.button
                  key="marks"
                  ref={marks}
                  type="button"
                  className="chat-head-marks"
                  aria-label={[waiting, row.globe && CHAT_HEAD_WORDS.outside].filter(Boolean).join(", ")}
                  aria-haspopup={row.globe ? "menu" : undefined}
                  aria-expanded={row.globe ? menu : undefined}
                  {...mark}
                  // What waits alone is gone to at once; what was read has a choice to make.
                  onClick={() => (row.globe ? setMenu((v) => !v) : onWaiting?.())}
                >
                  {waiting && (
                    <span className="chat-head-hand">
                      <HandIcon size={CHAT_HEAD_LOOK.mark} />
                      {row.hand}
                    </span>
                  )}
                  {row.globe && <GlobeIcon size={CHAT_HEAD_LOOK.mark} />}
                </m.button>
              )}
            </AnimatePresence>
          </div>
          <h1 ref={title} className="chat-head-name" tabIndex={-1} title={under}>
            <span dir="auto">{under}</span>
            {opens && (
              <m.span className="chat-head-chevron" animate={{ rotate: chats.open ? 180 : 0 }} transition={spring}>
                <ChevronDown size={CHAT_HEAD_LOOK.chevron} title="" />
              </m.span>
            )}
          </h1>
        </div>
        {held && <HoldMore id={held.id} name={name} menu={held.menu} />}
        {held?.menu.menu}
      </div>
      {children && <div className="chat-head-acts">{children}</div>}
      <Menu
        open={menu && row.globe}
        onClose={() => setMenu(false)}
        label={CHAT_HEAD_WORDS.outside}
        head={CHAT_HEAD_WORDS.outside}
        anchor={marks}
        clear={whole}
        align="start"
        className="kos-menu--snug"
        items={[...(onTrust ? [{ label: CHAT_HEAD_WORDS.trust, act: trust }] : []), ...(waiting && onWaiting ? [{ label: waiting, act: onWaiting }] : [])]}
      />
    </header>
  );
}
