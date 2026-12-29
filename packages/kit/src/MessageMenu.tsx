import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";

import { clockWords, MESSAGE_MENU_WORDS, messageMenu, type MessageMenuEntry, type MessageMenuFor } from "@kos/shared";

import { useHeldMenu, type HeldMenu } from "./HeldMenu.js";
import { CheckIcon, CopyIcon, MoreIcon } from "./icons.js";
import { Menu, type MenuItem } from "./Menu.js";
import { useSheetMode } from "./sheetDrag.js";

/**
 * What can be done with a message of a chat, one rule on every surface
 * (docs/design.md, A message's menu): nothing stands under it at rest. A
 * finger's hold on the words opens the menu; a pointer finds one mark beside
 * them, the ⋯ that opens it, or Copy itself where that is all there is. What
 * the menu holds is `messageMenu`'s, held to
 * packages/shared/fixtures/chatpieces.json.
 *
 * The words carry `holdWords`, and the thread `area`; `MessageMark` stands inside the message, hidden until it is hovered
 * or the focus is on it.
 */

export interface MenuMessage extends Omit<MessageMenuFor, "finger"> {
  words: string;
  /** What it is, for a screen reader: "your message “Compare these…”, 6:52 PM". */
  of: string;
  /** When it was said, epoch ms: the head of the menu where the time has no room beside the words. */
  at?: number;
  /** KOS is out of reach: Retry waits for it, and so does what takes a message out of its queue. */
  down?: boolean;
  /** An edit in the box stands to replace it: it has no menu meanwhile. */
  replaced?: boolean;
}

/** What a mark does; one identity for the thread, so a message is drawn again only when it changes. */
export interface MessageMenuWays {
  /** The menu from the mark, its words copied told to `ticked`. */
  open: (id: string, mark: HTMLElement, ticked: () => void) => void;
  copy: (id: string, ticked: () => void) => void;
}

export interface MessageMenu {
  /** The message a finger holds. */
  held: string | null;
  /** The one whose mark's menu is open. */
  opened: string | null;
  area: HeldMenu["area"];
  /** Drawn once by the thread. */
  menu: ReactElement;
  ways: MessageMenuWays;
}

export interface MessageMenuUse {
  /** The message of an id as it stands; none, and its menu shuts. */
  of: (id: string) => MenuMessage | undefined;
  /** What its entries do, but Copy and Select text, which are done here. */
  act: (id: string, entry: Exclude<MessageMenuEntry, "copy" | "select">) => void;
  /** Its words were copied, or the browser did not allow it. */
  copied?: (done: boolean) => void;
}

/** What a message's words carry for a finger's hold: `whose` side the menu lines up with, and whether it is open. `files`: it is files alone, and a hold on one is the message's. */
export function holdWords(id: string, whose: "owner" | "kos", held: boolean, files = false): Record<string, string> {
  return { "data-hold-id": id, ...(files ? { "data-hold-whole": "" } : {}), "data-hold-hang": whose === "owner" ? "end" : "start", ...(held ? { "data-held": "" } : {}) };
}

const wordsOf = (id: string): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>("[data-hold-id]")].find((el) => el.dataset["holdId"] === id);

/** A message's words open to a finger's own selecting, all of them selected, until nothing in them is. */
function select(id: string): void {
  const words = wordsOf(id);
  const selection = window.getSelection();
  if (!words || !selection) return;
  words.dataset["selecting"] = "";
  selection.selectAllChildren(words);
  const changed = (): void => {
    if (!selection.isCollapsed && selection.anchorNode && words.contains(selection.anchorNode)) return;
    delete words.dataset["selecting"];
    document.removeEventListener("selectionchange", changed);
  };
  document.addEventListener("selectionchange", changed);
}

export function useMessageMenu(use: MessageMenuUse): MessageMenu {
  const now = useRef(use);
  now.current = use;
  const menuOf = (id: string): MenuMessage | undefined => {
    const message = use.of(id);
    return message?.replaced ? undefined : message;
  };
  const [open, setOpen] = useState<{ id: string; ticked: () => void } | null>(null);
  /** The one whose menu is open, and whether it waited then: once KOS begins on it that menu is over, and no other comes under the press. */
  const as = useRef<{ id: string; waited: boolean } | null>(null);
  const asOpened = (id: string, message: MenuMessage | undefined): MenuMessage | undefined => {
    const waited = message?.state === "queued";
    if (as.current?.id !== id) as.current = { id, waited };
    return as.current.waited === waited ? message : undefined;
  };
  const mark = useRef<HTMLElement | null>(null);
  const narrow = useSheetMode();
  const ways = useMemo((): MessageMenuWays => {
    return {
      copy: (id, ticked) => {
        const message = now.current.of(id);
        if (!message) return;
        const done = (ok: boolean): void => {
          if (ok) ticked();
          now.current.copied?.(ok);
        };
        // Asked for inside the press, as a phone's browser wants it; a page that is not secure has no clipboard at all.
        void (async () => navigator.clipboard.writeText(message.words))().then(() => done(true), () => done(false));
      },
      open: (id, el, ticked) => {
        mark.current = el;
        as.current = null;
        setOpen((was) => (was?.id === id ? null : { id, ticked }));
      },
    };
  }, []);
  const itemsOf = (id: string, message: MenuMessage, finger: boolean, ticked: () => void): MenuItem[] =>
    messageMenu({ ...message, finger }).map((entry) => ({
      id: entry,
      label: MESSAGE_MENU_WORDS[entry],
      ...(message.down && (entry === "retry" || (message.state === "queued" && entry !== "copy" && entry !== "select")) ? { disabled: true } : {}),
      ...(entry === "drop" ? { danger: true } : {}),
      act: () => (entry === "copy" ? ways.copy(id, ticked) : entry === "select" ? select(id) : now.current.act(id, entry)),
    }));
  const headOf = (message: MenuMessage): { head?: string } => (message.at ? { head: clockWords(message.at) } : {});
  const firstLine = (message: MenuMessage): string => message.words.trim().split("\n")[0] || message.of;
  const labelOf = (message: MenuMessage): string => `${MESSAGE_MENU_WORDS.more} for ${message.of}`;
  const held = useHeldMenu((id) => {
    const message = asOpened(id, menuOf(id));
    const items = message ? itemsOf(id, message, true, () => undefined) : [];
    return message && items.length ? { label: labelOf(message), name: firstLine(message), ...headOf(message), items } : undefined;
  });
  const shown = open ? asOpened(open.id, menuOf(open.id)) : undefined;
  useEffect(() => {
    if (!open && held.held === null) as.current = null;
  });
  /** Whose menu is drawn, while it fades too: the next message's is another, by its own words. */
  const whose = useRef<string | undefined>(undefined);
  if (open) whose.current = open.id;
  const gone = open !== null && !shown;
  useEffect(() => {
    if (gone) setOpen(null);
  }, [gone]);
  const kos = shown?.state === "kos";
  return {
    held: held.held,
    opened: shown && open ? open.id : null,
    area: held.area,
    ways,
    menu: (
      <>
        {held.menu}
        <Menu
          key={whose.current}
          open={shown !== undefined}
          onClose={() => setOpen(null)}
          label={shown ? labelOf(shown) : MESSAGE_MENU_WORDS.more}
          anchor={mark}
          align={kos ? "start" : "end"}
          // Beside KOS's words there is always room for the time; beside the owner's, not in a narrow thread.
          {...(shown && !kos && narrow ? headOf(shown) : {})}
          {...(shown ? { about: { name: firstLine(shown), ...(shown.at ? { note: clockWords(shown.at) } : {}) } } : {})}
          items={shown && open ? itemsOf(open.id, shown, false, open.ticked) : []}
          className="kos-menu--snug"
        />
      </>
    ),
  };
}

/** How long Copy says it did. */
const COPIED_MS = 1_200;

/** The one mark beside a message under a pointer, and what a keyboard and a screen reader find of its menu. */
export function MessageMark({ id, message, opened, ways }: { id: string; message: Omit<MenuMessage, "words">; opened: boolean; ways: MessageMenuWays }): ReactElement | null {
  const [copied, setCopied] = useState(0);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(0), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const entries = messageMenu({ ...message, finger: false });
  if (message.replaced || !entries.length) return null;
  const ticked = (): void => setCopied((n) => n + 1);
  const alone = entries.length === 1 && entries[0] === "copy";
  const word = copied ? MESSAGE_MENU_WORDS.copied : alone ? MESSAGE_MENU_WORDS.copy : MESSAGE_MENU_WORDS.more;
  return (
    <button
      type="button"
      className="msg-mark"
      title={word}
      aria-label={copied || alone ? `${word} ${message.of}` : `${word} for ${message.of}`}
      {...(alone ? {} : { "aria-haspopup": "menu" as const, "aria-expanded": opened })}
      {...(copied ? { "data-copied": "" } : {})}
      onClick={(e) => (alone ? ways.copy(id, ticked) : ways.open(id, e.currentTarget, ticked))}
    >
      {copied ? <CheckIcon size={14} title="" /> : alone ? <CopyIcon size={14} title="" /> : <MoreIcon size={15} title="" />}
    </button>
  );
}
