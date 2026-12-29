import { Row, type RowTone, StatusChip, When } from "@kos/kit";
import type { ReactElement, ReactNode } from "react";

import type { Conversation } from "./api.js";
import { threadChip } from "./projectstate.js";

/**
 * A chat in a phone's list: the kit's one row, as a project's page draws its
 * chats, one line each whatever it has to say: the name, its state, when. What
 * waits behind its turn is said as the state, and one not read yet has the
 * heavier name. A project's own row is one too: the state said is its busiest
 * thread's.
 */
export function ChatRow({ id, name, href, lead, tone, chat, waiting = false, working = false, here, held, onHold, onOpen }: {
  id: string;
  name: string;
  href: string;
  lead: ReactNode;
  /** The kind's tone behind an icon; a face or a project's mark, which draws its own ground, has none. */
  tone?: RowTone;
  chat?: Pick<Conversation, "activity" | "unread" | "queued" | "updatedAt">;
  /** An approval in it waits on the owner. */
  waiting?: boolean;
  /** Its turn runs, as this page sees it: ahead of the list's poll. */
  working?: boolean;
  here: boolean;
  held?: boolean;
  onHold?: (id: string, at: { x: number; y: number }) => void;
  onOpen: () => void;
}): ReactElement {
  const chip = threadChip({ activity: waiting ? "needs-you" : working ? "working" : (chat?.activity ?? "idle") });
  return (
    <Row
      id={id}
      href={href}
      size="one"
      title={name}
      label={chat?.queued ? `${name}, ${chat.queued} queued` : name}
      unread={chat?.unread ?? false}
      lead={lead}
      {...(tone ? { tone } : { bareLead: true })}
      status={chip && <StatusChip tone={chip.tone} word={chip.tone === "working" && chat?.queued ? `${chat.queued} queued` : chip.word} quiet />}
      time={chat ? <When at={chat.updatedAt} say="age" /> : ""}
      open={here}
      {...(held ? { held } : {})}
      {...(onHold ? { onHold } : {})}
      onOpen={onOpen}
    />
  );
}
