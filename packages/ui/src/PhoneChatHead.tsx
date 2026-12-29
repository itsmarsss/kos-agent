import { useContext, type ReactElement } from "react";

import { BackButton, ChatHead, PageBarShell, useBarBack, type ChatHeadProps, type Crumb } from "@kos/kit";

import { useReach } from "./reach.js";

export interface PhoneChatHeadProps extends Omit<ChatHeadProps, "state" | "lead"> {
  /** What the chat is at; none, and there is no chat yet. */
  state?: Partial<Pick<ChatHeadProps["state"], "working" | "waiting" | "outside">>;
  /** Out of a project's chat to the project, where nothing sent you here. A long press on it lists the parents. */
  back?: { label: string; onBack: () => void; parents?: Crumb[] } | undefined;
}

/** The chat's header on the dashboard's phone: the kit's, with Back and the shell's menu before it and the line to KOS as this tab has it. */
export function PhoneChatHead({ state, back, ...head }: PhoneChatHeadProps): ReactElement {
  const { menu } = useContext(PageBarShell);
  const to = useBarBack(back);
  const { down } = useReach();
  return <ChatHead {...head} state={{ link: down ? "away" : "on", working: false, waiting: 0, held: false, outside: false, ...state }} lead={
        <>
          {to && <BackButton back={to} crumbs={back?.parents ?? []} />}
          {menu}
        </>
      } />;
}
