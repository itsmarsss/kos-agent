import { createContext, useContext, useMemo, useState, type ReactElement, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";

import { SECRET_KINDS, type AskCardWire, type AskView, type SecretKind } from "@kos/shared";
import { AskCard, type AskPress } from "@kos/kit";

import type { PendingAction } from "./api.js";
import { NewSecret } from "./NewSecret.js";

/**
 * A waiting ask as its card draws it: the host's own card, as it sent it.
 * Nothing in it is worked out again here, so the page cannot say less of an
 * ask, or another thing, than the host did.
 */
export function pendingView(a: PendingAction): AskView & AskCardWire {
  return { ...a, title: a.title ?? a.summary ?? a.tool };
}

/** Why the last yes to an ask was not taken, by its number, for whichever of its cards is on screen. */
export const RefusedAsks = createContext<ReadonlyMap<number, string>>(new Map());

/** What a secrets.request asks the owner to add: its kind and label, from the ask's arguments. */
function askedSecret(args: string): { kind: SecretKind; label?: string } {
  try {
    const a = JSON.parse(args) as { kind?: unknown; label?: unknown };
    const kind = (SECRET_KINDS as readonly unknown[]).includes(a.kind) ? (a.kind as SecretKind) : "login";
    return typeof a.label === "string" && a.label.trim() ? { kind, label: a.label.trim() } : { kind };
  } catch {
    return { kind: "login" };
  }
}

/**
 * The dashboard's approval card for one waiting ask, wherever it waits: the
 * Inbox, Needs you on Home, a chat, a build's terminal. A handoff is done
 * or can't be, never kept. A request for a secret opens the new secret's
 * sheet (the vault opened first where it is locked), and is answered once it is saved: the value goes into the vault
 * from the sheet, never into the chat.
 */
export function PendingAsk({
  ask,
  deciding,
  onDecide,
  bare,
  meta,
  extra,
  children,
  headless,
  under,
  onPresses,
  pressRef,
}: {
  ask: PendingAction;
  deciding: ReadonlySet<number>;
  onDecide: (id: number, approved: boolean, remember?: boolean, code?: string, keyed?: boolean) => void;
  bare?: boolean;
  meta?: ReactNode;
  extra?: ReactNode;
  children?: ReactNode;
  /** The surface's head says who asks and when it lapses (the Inbox's pane). */
  headless?: boolean;
  /** What the surface's head is titled by: the card's own title is drawn unless it is the same words. */
  under?: string;
  /** Told what that press does now: a yes, a no. */
  onPresses?: (yes: boolean, no: boolean) => void;
  /** The card's own press, for the surface's keys. */
  pressRef?: Ref<AskPress | null>;
}): ReactElement {
  const view = useMemo(() => pendingView(ask), [ask]);
  const refused = useContext(RefusedAsks).get(ask.id);
  const request = ask.answer?.kind === "add-secret";
  const [adding, setAdding] = useState(false);
  // A sheet closed without saving leaves the card to be pressed again: a new card, with nothing pressed.
  const [round, setRound] = useState(0);
  return (
    <>
      {request &&
        createPortal(
          <NewSecret
            open={adding}
            asked={askedSecret(ask.args)}
            onClose={() => {
              setAdding(false);
              setRound((n) => n + 1);
            }}
            onSaved={() => {
              setAdding(false);
              onDecide(ask.id, true);
            }}
          />,
          document.body,
        )}
      <AskCard
        key={round}
        view={view}
        tool={ask.tool}
        args={ask.args}
        why={ask.why}
        asker={ask.asker}
        expiresAt={ask.expiresAt}
        busy={deciding.has(ask.id)}
        onDecide={(approved, ...how) => (request && approved ? setAdding(true) : onDecide(ask.id, approved, ...how))}
        {...(bare ? { bare } : {})}
        {...(headless ? { headless } : {})}
        {...(under !== undefined ? { under } : {})}
        refused={refused}
        onPresses={onPresses}
        {...(pressRef ? { pressRef } : {})}
        meta={meta}
        extra={extra}
      >
        {children}
      </AskCard>
    </>
  );
}
