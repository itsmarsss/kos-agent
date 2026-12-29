import { BOX_SETTLE_MS } from "@kos/shared";
import { useEffect, useMemo, useReducer, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";

import { CloseIcon, IconButton } from "@kos/kit";

import { secretsIn, withoutSecret, type FoundSecret } from "@kos/shared";
import { NewSecret } from "./NewSecret.js";
import { secretsApi } from "./secrets.js";
import type { SecretSeed } from "./SecretSheet.js";
import { opensByPassphrase } from "./secretstate.js";

/** What was taken out of the draft, kept only until it is saved, put back or let go. */
interface Taken {
  seed: SecretSeed;
  /** The draft as it was, and as it was left, so putting it back restores it exactly when nothing was typed since. */
  before: string;
  after: string;
}

/** What one draft's offer has come to. A secret is known by where it is and its length: never by the value. */
interface Offer {
  /** Those the owner has been shown, and since when. */
  shown: Map<string, number>;
  declined: Set<string>;
  /** The one a Send was held for. */
  held?: string;
  taken?: Taken;
}

/** Each chat's offer, as its draft is each chat's: in memory, and no longer. */
export type Offers = Map<string, Offer>;

const keyOf = (f: FoundSecret): string => `${f.kind}:${f.start}:${f.end - f.start}`;

export interface SecretGate {
  offer: Offer;
  change: (next: Partial<Offer>) => void;
  /** The one check before a draft is sent: a secret in it that the owner has not been shown holds it, once. */
  holds: (draft: string) => boolean;
  /** A secret in the draft that the owner has not said may go. */
  asks: (draft: string) => boolean;
}

/** The offer over one chat's draft, and whether that draft may go. */
export function useSecretGate(chat: string, offers: Offers): SecretGate {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const now = (): Offer => offers.get(chat) ?? { shown: new Map(), declined: new Set() };
  const change = (next: Partial<Offer>): void => {
    offers.set(chat, { ...now(), ...next });
    draw();
  };
  return {
    offer: now(),
    change,
    asks: (draft) => secretsIn(draft).some((f) => !now().declined.has(keyOf(f))),
    holds: (draft) => {
      const { shown } = now();
      const at = performance.now();
      const unseen = secretsIn(draft).find((f) => !(at - (shown.get(keyOf(f)) ?? Infinity) >= BOX_SETTLE_MS));
      if (!unseen) return false;
      const key = keyOf(unseen);
      change({ held: key, shown: new Map(shown).set(key, shown.get(key) ?? at) });
      return true;
    },
  };
}

/**
 * Over the composer, when the draft holds what looks like a secret and the
 * vault is open or can be opened here: an offer to keep it as one instead of sending it. Taken,
 * the value leaves the draft and goes, in memory, into a new secret's
 * sheet; it is in no address and no state but the field it is typed into.
 * Closed without saving, the sheet leaves an offer to put it back. A Send
 * that was held says so here, the vault open or not.
 */
export function SecretOffer({ gate, draft, onDraft }: { gate: SecretGate; draft: string; onDraft: (next: string) => void }): ReactElement {
  const { offer, change } = gate;
  const all = useMemo(() => secretsIn(draft), [draft]);
  const found = all.find((f) => keyOf(f) === offer.held) ?? all.find((f) => !offer.declined.has(keyOf(f)));
  const key = found && keyOf(found);
  const held = found !== undefined && key === offer.held;
  const [ready, setReady] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  const putBack = offer.taken !== undefined && !open;
  const offered = !open && found !== undefined && (ready === true || held);

  // Asked when there is something to offer, so a vault that is absent or will not open offers nothing it could not keep.
  useEffect(() => {
    if (!key) return;
    let live = true;
    secretsApi
      .status()
      .then((s) => live && setReady(s.state === "ready" || opensByPassphrase(s)))
      .catch(() => live && setReady(false));
    return () => {
      live = false;
    };
  }, [key]);
  useEffect(() => {
    if (offered && key && !offer.shown.has(key)) change({ shown: new Map(offer.shown).set(key, performance.now()) });
  }, [offered, key]);
  // With none left in it, the next one there is another.
  useEffect(() => {
    if (!all.length && (offer.shown.size || offer.declined.size || offer.held)) change({ shown: new Map(), declined: new Set(), held: undefined });
  }, [all]);

  const saved = (): void => {
    setOpen(false);
    change({ taken: undefined });
  };
  const restore = (): void => {
    const { taken } = offer;
    change({ taken: undefined });
    if (taken) onDraft(draft === taken.after ? taken.before : `${draft.replace(/\s+$/, "")} ${taken.seed.value}`.trim());
  };

  return (
    <>
      {putBack && (
        <div className="secret-offer" role="status">
          <span className="secret-offer-text">Not saved as a secret.</span>
          <div className="secret-offer-acts">
            <button type="button" className="btn btn--sm" onClick={restore}>
              Put it back in the draft
            </button>
            <IconButton tone="bare" label="Leave it out" onClick={() => change({ taken: undefined })}>
              <CloseIcon size={12} title="" />
            </IconButton>
          </div>
        </div>
      )}
      {offered && (
        <div className="secret-offer" role="status">
          <span className="secret-offer-text">{held && "Not sent. "}This looks like {found.what}.</span>
          <div className="secret-offer-acts">
            {ready && !offer.taken && (
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  const after = withoutSecret(draft, found);
                  change({ taken: { seed: { kind: found.kind, field: found.field, value: found.value }, before: draft, after }, held: undefined });
                  onDraft(after);
                  setOpen(true);
                }}
              >
                Save as a secret instead
              </button>
            )}
            <IconButton tone="bare" label="Send it as it is" onClick={() => change({ declined: new Set(offer.declined).add(key!), held: undefined })}>
              <CloseIcon size={12} title="" />
            </IconButton>
          </div>
        </div>
      )}
      {/* At the body: a composer can be a form itself (the landing's), and a form holds no form. */}
      {createPortal(<NewSecret open={open} takeSeed={() => offer.taken?.seed ?? null} onClose={() => setOpen(false)} onSaved={saved} />, document.body)}
    </>
  );
}
