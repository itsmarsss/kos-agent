import { useEffect, useState, type ReactElement } from "react";

import type { UndoItem, UndoSheet as Sheet } from "@kos/shared";
import { EmptyState, GroupHead, Pill, SheetFoot, Tag, toast } from "@kos/kit";

import { api } from "./api.js";
import { Modal } from "./Modal.js";

/**
 * Undo a turn: every change it made to the owner's things, each checked
 * against what is there now, and what it did beyond KOS, which is listed
 * and never attempted. A change made since by someone else is left unless
 * the owner ticks it. Also offers to take the chat back to before the turn.
 */

const STATE: Record<UndoItem["state"], { word: string; tone: "ok" | "warn" | "muted" | "danger" }> = {
  ready: { word: "Can undo", tone: "ok" },
  conflict: { word: "Changed since", tone: "warn" },
  kept: { word: "Stays", tone: "muted" },
  outside: { word: "Can't undo", tone: "muted" },
  undone: { word: "Put back", tone: "ok" },
};

/** A reason as a sentence: its first letter up. */
const sentence = (why: string): string => why.charAt(0).toUpperCase() + why.slice(1);

/** What the owner ticks at first: everything that can go back cleanly, nothing changed since. */
export function firstChoice(items: readonly UndoItem[]): Set<number> {
  return new Set(items.filter((i) => i.state === "ready").map((i) => i.id));
}

function Row({ item, ticked, onTick, busy }: { item: UndoItem; ticked: boolean; onTick: (on: boolean) => void; busy: boolean }): ReactElement {
  const tickable = item.state === "ready" || item.state === "conflict";
  const state = STATE[item.state];
  const mono = item.kind === "file" || item.kind === "folder" || item.kind === "row";
  const label = <span className={mono ? "undo-label undo-label--mono" : "undo-label"}>{item.label}</span>;
  return (
    <li className={`undo-row undo-row--${item.state}`}>
      {tickable ? (
        <input
          type="checkbox"
          className="kos-check"
          checked={ticked}
          disabled={busy}
          aria-label={`${item.state === "conflict" ? "Put back anyway" : "Put back"}: ${item.label}`}
          onChange={(e) => onTick(e.target.checked)}
        />
      ) : (
        <span className="undo-tick-space" aria-hidden="true" />
      )}
      <div className="undo-what">
        <div className="undo-line">
          {label}
          {item.kind !== "outside" && <Tag>{item.change}</Tag>}
          <Pill tone={state.tone}>{state.word}</Pill>
        </div>
        {item.detail?.map((d) => (
          <div key={d} className="undo-detail">
            {d}
          </div>
        ))}
        {item.why && item.state !== "outside" && <div className={`undo-why undo-why--${item.state}`}>{sentence(item.why)}{item.state === "conflict" ? ". Tick to put it back anyway." : "."}</div>}
        {item.later && <div className="undo-why undo-why--conflict">Changed again by a later turn in this chat: undo that one first.</div>}
        {item.link && (
          <a className="undo-link" href={item.link}>
            See its versions
          </a>
        )}
      </div>
    </li>
  );
}

export function UndoSheet({
  turn,
  conversationId,
  rewindIndex,
  onClose,
  onDone,
}: {
  /** The turn whose sheet is open, or null when it is shut. */
  turn: string | null;
  conversationId: string;
  /** The owner's message the turn answered, by position, when the chat can go back to before it. */
  rewindIndex?: number;
  onClose: () => void;
  /** Told after an undo, so the chat and its turns are read again. */
  onDone: () => void;
}): ReactElement {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [rewind, setRewind] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSheet(null);
    setFailed(null);
    setRewind(false);
    if (!turn) return;
    let live = true;
    api
      .undoSheet(turn)
      .then((s) => {
        if (!live) return;
        setSheet(s);
        setChosen(firstChoice(s.items));
      })
      .catch((err: unknown) => live && setFailed(err instanceof Error ? err.message : String(err)));
    return () => {
      live = false;
    };
  }, [turn]);

  const changes = sheet?.items.filter((i) => i.kind !== "outside") ?? [];
  /**
   * The chat goes back only when the turn's changes all can: none that
   * stays, and nothing a program may have written where KOS could not look.
   */
  const canCut = rewindIndex !== undefined && sheet !== null && !sheet.uncertain && !changes.some((i) => i.state === "kept");
  const outside = sheet?.items.filter((i) => i.kind === "outside") ?? [];
  const tick = (id: number, on: boolean): void =>
    setChosen((was) => {
      const next = new Set(was);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const apply = async (): Promise<void> => {
    if (!sheet) return;
    setBusy(true);
    try {
      const skip = sheet.items.filter((i) => (i.state === "ready" || i.state === "conflict") && !chosen.has(i.id)).map((i) => i.id);
      const forced = sheet.items.filter((i) => i.state === "conflict" && chosen.has(i.id));
      const force = forced.map((i) => i.id);
      // What the owner saw, so a change made since the sheet opened is not overwritten.
      const seen = Object.fromEntries(forced.flatMap((i) => (i.seen ? [[String(i.id), i.seen]] : [])));
      // The chat goes back only when every change did: words cut from under changes still in place would mislead.
      const cutting = rewind && canCut && changes.every((i) => i.state === "undone" || chosen.has(i.id));
      const out = chosen.size ? await api.undoTurn({ turn: sheet.turn, skip, force, seen, ...(cutting ? { cut: true } : {}) }) : { undone: [], left: [] };
      const cut = cutting && out.left.length === 0;
      const back = `Put back ${out.undone.length} change${out.undone.length === 1 ? "" : "s"}`;
      // Refused by now, the changes are back all the same.
      const kept = cut && (await api.rewind(conversationId, rewindIndex!, { cut: true }).then(() => undefined, (err: unknown) => {
        if (!chosen.size) throw err;
        return err instanceof Error ? err.message : String(err);
      }));
      if (kept) toast.warning(back, { description: `The chat was not taken back. ${kept}` });
      else if (out.left.length) toast.warning(back, { description: `${out.left.length} left as ${out.left.length === 1 ? "it is" : "they are"}: ${out.left[0]!.why}` });
      else toast.success(cut ? `${back} and took the chat back to before the turn` : back);
      onDone();
      onClose();
    } catch (err) {
      toast.error(`Could not undo the turn: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const count = chosen.size;
  const held = !sheet ? undefined : count === 0 && !rewind ? "Tick a change to put back first." : undefined;
  return (
    <Modal
      open={turn !== null}
      title="Undo this turn"
      onClose={onClose}
      footer={
        sheet && (
          <SheetFoot
            onCancel={onClose}
            {...(held ? { held } : {})}
            note={
              canCut ? (
                <label className="undo-rewind">
                  <input type="checkbox" className="kos-check" checked={rewind} disabled={busy} onChange={(e) => setRewind(e.target.checked)} />
                  Also take the chat back to before this turn
                </label>
              ) : undefined
            }
            primary={
              <button type="button" className="btn btn--primary" disabled={busy || held !== undefined} onClick={() => void apply()}>
                {count ? `Undo ${count} change${count === 1 ? "" : "s"}` : "Take the chat back"}
              </button>
            }
          />
        )
      }
    >
      <div className="undo-sheet">
        {failed && <EmptyState variant="inline">{failed}</EmptyState>}
        {!sheet && !failed && <EmptyState variant="inline">Reading what this turn changed…</EmptyState>}
        {sheet && (
          <>
            <p className="undo-intro">
              {sheet.undoneAt
                ? "This turn was undone. What is left here stayed as it was."
                : sheet.items.some((i) => i.state === "undone")
                  ? `${sheet.items.filter((i) => i.state === "undone").length} already put back.`
                  : "Anything edited since is left alone unless you tick it."}
            </p>
            {changes.length > 0 && (
              <section>
                <GroupHead as="h3" title="Changes" count={changes.length} />
                <ul className="undo-list">
                  {changes.map((i) => (
                    <Row key={i.id} item={i} ticked={chosen.has(i.id)} busy={busy} onTick={(on) => tick(i.id, on)} />
                  ))}
                </ul>
              </section>
            )}
            {outside.length > 0 && (
              <section>
                <GroupHead as="h3" title="Can't undo" count={outside.length} />
                <p className="undo-intro">Done beyond KOS: never taken back.</p>
                <ul className="undo-list">
                  {outside.map((i) => (
                    <Row key={i.id} item={i} ticked={false} busy={busy} onTick={() => undefined} />
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
