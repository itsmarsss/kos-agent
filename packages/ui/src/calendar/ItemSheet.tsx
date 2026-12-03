import type { ReactElement } from "react";
import { SheetFoot, StatusPill } from "@kos/kit";

import type { CalendarItem } from "../api.js";
import { Drawer } from "../Drawer.js";
import { CommandLine } from "../kit.js";
import { fixedWords, itemFacts, RecentRuns, useItemMore } from "./facts.js";
import { googleLink, itemHref, kindWords, runState, SOURCES } from "./items.js";

/**
 * Something on the calendar KOS does not keep, to read: a Google event, a
 * schedule's run or a busy day of one, a task. What it is and everything
 * KOS knows of it (a run's schedule, what it does, how its last runs went,
 * when it runs next; a task's list), every word drawn as plain text, never
 * as markup or a link: an invite's title, place, notes and meeting address
 * are whatever its author wrote. The one link made is Google's own to the
 * event, checked to be that; the meeting address is shown to copy.
 */
export function ItemSheet({ item, zone, onClose, onOpenRun }: { item: CalendarItem | null; zone: string; onClose: () => void; onOpenRun: (runId: number) => void }): ReactElement {
  const more = useItemMore(item);
  const source = SOURCES.find((s) => s.id === item?.source)?.label ?? "";
  const link = item ? googleLink(item) : undefined;
  const href = item ? itemHref(item) : undefined;
  const state = item ? runState(item) : undefined;
  const facts = item ? itemFacts(item, zone, more, Date.now()) : [];
  const runId = item?.runId ?? more.detail?.run?.runId;
  const error = more.detail?.run?.error ?? item?.error;
  const recent = more.detail?.schedule?.recent ?? [];
  const fixed = item ? fixedWords(item) : undefined;
  return (
    <Drawer
      open={item !== null}
      title={item?.title ?? ""}
      subtitle={item ? `${kindWords(item)} · ${source}${item.cancelled ? " · cancelled" : ""}${item.done ? " · done" : ""}` : undefined}
      onClose={onClose}
      footer={
        <SheetFoot
          onCancel={onClose}
          cancelLabel="Close"
          primary={
            item && (
              <span className="cal-sheet-acts">
                {runId !== undefined && (
                  <button type="button" className="btn" onClick={() => onOpenRun(runId)}>
                    Open run
                  </button>
                )}
                {href && (
                  <a className="btn btn--primary" href={href} onClick={onClose}>
                    {item.source === "task" ? "Open list" : "Open schedule"}
                  </a>
                )}
                {link && (
                  <a className="btn btn--primary" href={link} target="_blank" rel="noopener noreferrer">
                    Open in Google
                  </a>
                )}
              </span>
            )
          }
        />
      }
    >
      {item && (
        <div className="cal-sheet">
          {state && (
            <p className="cal-sheet-state">
              <StatusPill state={state} />
            </p>
          )}
          <dl className="insp-facts">
            {facts.map((f) => (
              <div key={f.label}>
                <dt>{f.label}</dt>
                <dd className={f.tone ? `is-${f.tone}` : undefined}>{f.value}</dd>
              </div>
            ))}
            {recent.length > 0 && (
              <div>
                <dt>Lately</dt>
                <dd>
                  <RecentRuns recent={recent} zone={zone} />
                </dd>
              </div>
            )}
          </dl>
          {/* A run's error, its first lines as KOS keeps them, masked: plain text in a block of its own. */}
          {error && <pre className="cal-sheet-error-block">{error}</pre>}
          {item.notes && <p className="cal-notes">{item.notes}</p>}
          {item.meeting && (
            // The invite author's choice of where to send the owner: text to copy, never a link.
            <div className="cal-meeting">
              <span className="label">Meeting</span>
              <CommandLine command={item.meeting} what="the meeting address" />
            </div>
          )}
          {item.trust === "external" && <p className="hint">Someone else wrote this: an invite says whatever its author put in it.</p>}
          {fixed && <p className="hint">{fixed}</p>}
        </div>
      )}
    </Drawer>
  );
}
